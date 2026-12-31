import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { sendTransactionalEmail } from "@/lib/email";
import { recordAuditLog } from "@/lib/audit";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import {
  extractWhatsAppConfigFromAddress,
  sendWhatsAppCloudMessage,
} from "@/lib/notifications/whatsapp";
import { issueCustomerPortalToken } from "@/lib/portal/portal-token";

const remindSchema = z
  .object({
    invoiceId: z.string().optional(),
    campaignId: z.string().optional(),
  })
  .refine((v) => Boolean(v.invoiceId || v.campaignId), {
    message: "Provide either invoiceId or campaignId.",
  });

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_send_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = remindSchema.parse(await req.json());
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    const where: Prisma.InvoiceWhereInput = {
      organizationId: ctx.organization.id,
      invoiceStatus: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] },
      ...(parsed.invoiceId
        ? { id: parsed.invoiceId }
        : {
            billingSnapshot: {
              path: ["campaignId"],
              equals: parsed.campaignId,
            } as Prisma.JsonFilter,
          }),
    };

    const invoices = await prisma.invoice.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
      },
      take: 100,
    });

    if (invoices.length === 0) {
      throw new HttpError(
        404,
        "NO_PENDING_FEE_INVOICES",
        "No unpaid or partially paid student fee invoices matched."
      );
    }

    const branding = extractWhitelabelConfigFromAddress(ctx.organization.address);
    const waConfig = extractWhatsAppConfigFromAddress(ctx.organization.address);
    const effectiveOrigin =
      branding.enabled && branding.customDomain
        ? `https://${branding.customDomain}`
        : appOrigin;
    const brandName = branding.brandDisplayName || ctx.organization.name;

    const linkIds = invoices
      .map((i) => i.paymentLinkId)
      .filter((id): id is string => Boolean(id));
    const links = linkIds.length
      ? await prisma.paymentLink.findMany({
          where: { organizationId: ctx.organization.id, id: { in: linkIds } },
          select: { id: true, shortCode: true },
        })
      : [];
    const linkMap = new Map(links.map((l) => [l.id, l.shortCode]));

    let sentCount = 0;
    let deliveredCount = 0;
    let whatsappDeliveredCount = 0;

    for (const inv of invoices) {
      if (!inv.customer?.email) continue;
      const pendingMinor = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
      if (pendingMinor <= 0) continue;

      const snap = (inv.billingSnapshot || {}) as {
        rollNumber?: string;
        campaignTitle?: string;
      };
      const roll = snap.rollNumber || inv.invoiceNumber;
      const campaignTitle = snap.campaignTitle || "Campus Fee";
      const shortCode = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) : null;
      const payUrl = shortCode ? `${effectiveOrigin}/pay/${shortCode}` : null;
      const portalToken = issueCustomerPortalToken({
        organizationId: ctx.organization.id,
        customerId: inv.customer.id,
        email: inv.customer.email,
      });
      const portalUrl = `${effectiveOrigin}/portal?token=${encodeURIComponent(portalToken)}`;
      const dueStr = inv.dueAt
        ? inv.dueAt.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })
        : "Immediate";

      const res = await sendTransactionalEmail({
        to: inv.customer.email,
        subject: `Fee Reminder: ${campaignTitle} (Roll No: ${roll}) — ${brandName}`,
        fromOverride: branding.fromEmail,
        replyTo: branding.replyToEmail || ctx.organization.supportEmail,
        previewUrl: payUrl || portalUrl,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; color: #172033;">
            <h2 style="margin-bottom: 8px;">${escapeHtml(brandName)} — Fee Payment Reminder</h2>
            <p>Hello ${escapeHtml(inv.customer.name || "Student")},</p>
            <p>This is a reminder for your pending fee under <strong>${escapeHtml(campaignTitle)}</strong>.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
              <tr><td style="padding: 6px 0; color: #64748B;">Roll / Application ID</td><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(roll)}</td></tr>
              <tr><td style="padding: 6px 0; color: #64748B;">Invoice Number</td><td style="padding: 6px 0;">${escapeHtml(inv.invoiceNumber)}</td></tr>
              <tr><td style="padding: 6px 0; color: #64748B;">Balance Payable</td><td style="padding: 6px 0; font-weight: 700;">${escapeHtml(formatMoney(pendingMinor, inv.currency))}</td></tr>
              <tr><td style="padding: 6px 0; color: #64748B;">Due Date</td><td style="padding: 6px 0;">${escapeHtml(dueStr)}</td></tr>
            </table>
            ${
              payUrl
                ? `<p><a href="${escapeHtml(payUrl)}" style="display:inline-block;padding:12px 20px;background:${escapeHtml(branding.primaryColorHex)};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Pay Now via UPI QR / Bank Transfer</a></p>`
                : ""
            }
            <p style="font-size:12px;color:#64748B;">View all your invoices &amp; downloadable PDF receipts: <a href="${escapeHtml(portalUrl)}">Open Student Portal</a></p>
          </div>
        `,
      });
      sentCount += 1;
      if (res.delivered) deliveredCount += 1;

      if (waConfig.enabled && inv.customer.phone) {
        const waRes = await sendWhatsAppCloudMessage({
          config: waConfig,
          toPhone: inv.customer.phone,
          bodyText:
            `${brandName}: Fee Reminder for "${campaignTitle}" (Roll No: ${roll}). Balance due: ${formatMoney(
              pendingMinor,
              inv.currency
            )}. Due: ${dueStr}.` + (payUrl ? ` Pay online: ${payUrl}` : ""),
        });
        if (waRes.delivered) whatsappDeliveredCount += 1;
      }
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "campus_fee.reminders_sent",
      resourceType: "Invoice",
      resourceId: parsed.invoiceId || parsed.campaignId || "batch",
      metadata: {
        sentCount,
        deliveredCount,
        whatsappDeliveredCount,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      sentCount,
      deliveredCount,
      whatsappDeliveredCount,
      sandboxLoggedCount: sentCount - deliveredCount,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
