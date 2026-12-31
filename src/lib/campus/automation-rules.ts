import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { sendTransactionalEmail } from "@/lib/email";
import { recordAuditLog } from "@/lib/audit";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import {
  extractWhatsAppConfigFromAddress,
  sendWhatsAppCloudMessage,
} from "@/lib/notifications/whatsapp";
import { issueCustomerPortalToken } from "@/lib/portal/portal-token";

export interface CollectionAutomationConfig {
  autoRemindEnabled: boolean;
  remindDaysBeforeDue: number;
  remindOnOverdue: boolean;
  autoLateFeeEnabled: boolean;
  lateFeeDailyMinor: number;
  lateFeeCapMinor: number;
  updatedAt: string | null;
}

export const collectionAutomationSchema = z.object({
  autoRemindEnabled: z.boolean().default(false),
  remindDaysBeforeDue: z.number().int().min(1).max(30).default(3),
  remindOnOverdue: z.boolean().default(true),
  autoLateFeeEnabled: z.boolean().default(false),
  lateFeeDailyMinor: z.number().int().min(0).max(1_000_000).default(0),
  lateFeeCapMinor: z.number().int().min(0).max(10_000_000).default(500_000),
});

export function normalizeCollectionAutomation(raw: unknown): CollectionAutomationConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const intVal = (k: string, def: number, min: number, max: number) => {
    const v = obj[k];
    return typeof v === "number" && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : def;
  };

  return {
    autoRemindEnabled: Boolean(obj.autoRemindEnabled),
    remindDaysBeforeDue: intVal("remindDaysBeforeDue", 3, 1, 30),
    remindOnOverdue: obj.remindOnOverdue !== false,
    autoLateFeeEnabled: Boolean(obj.autoLateFeeEnabled),
    lateFeeDailyMinor: intVal("lateFeeDailyMinor", 0, 0, 1_000_000),
    lateFeeCapMinor: intVal("lateFeeCapMinor", 500_000, 0, 10_000_000),
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : null,
  };
}

export function extractCollectionAutomationFromAddress(
  addressJson: unknown
): CollectionAutomationConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeCollectionAutomation({});
  }
  return normalizeCollectionAutomation(
    (addressJson as Record<string, unknown>).collectionAutomation
  );
}

export function mergeCollectionAutomationIntoAddress(
  existingAddress: unknown,
  config: CollectionAutomationConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.collectionAutomation = config;
  return base;
}

export interface FeeAutomationRunResult {
  scannedInvoices: number;
  lateFeesAppliedCount: number;
  lateFeeTotalAddedMinor: number;
  remindersSentCount: number;
  whatsappDeliveredCount: number;
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Runs scheduled due/overdue reminders and daily late-fee accrual rules deterministically
 * using integer minor units and 24-hour / per-day idempotency guards.
 */
export async function runOrganizationFeeAutomation(params: {
  organizationId: string;
  now?: Date;
  triggeredById?: string | null;
}): Promise<FeeAutomationRunResult> {
  const now = params.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);

  const org = await prisma.organization.findUnique({
    where: { id: params.organizationId },
    select: { id: true, name: true, slug: true, supportEmail: true, address: true },
  });
  if (!org) {
    return {
      scannedInvoices: 0,
      lateFeesAppliedCount: 0,
      lateFeeTotalAddedMinor: 0,
      remindersSentCount: 0,
      whatsappDeliveredCount: 0,
    };
  }

  const config = extractCollectionAutomationFromAddress(org.address);
  if (!config.autoRemindEnabled && !config.autoLateFeeEnabled) {
    return {
      scannedInvoices: 0,
      lateFeesAppliedCount: 0,
      lateFeeTotalAddedMinor: 0,
      remindersSentCount: 0,
      whatsappDeliveredCount: 0,
    };
  }

  const branding = extractWhitelabelConfigFromAddress(org.address);
  const waConfig = extractWhatsAppConfigFromAddress(org.address);
  const appOrigin =
    branding.customDomain && branding.enabled
      ? `https://${branding.customDomain}`
      : process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://nyx-finance-eight.vercel.app";

  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId: org.id,
      invoiceStatus: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] },
      dueAt: { not: null },
    },
    include: {
      customer: { select: { id: true, name: true, email: true, phone: true } },
    },
    take: 500,
  });

  const linkIds = invoices
    .map((i) => i.paymentLinkId)
    .filter((id): id is string => Boolean(id));
  const links = linkIds.length
    ? await prisma.paymentLink.findMany({
        where: { organizationId: org.id, id: { in: linkIds } },
        select: { id: true, shortCode: true, amountMinor: true, amountPaidMinor: true, status: true },
      })
    : [];
  const linkMap = new Map(links.map((l) => [l.id, l]));

  let lateFeesAppliedCount = 0;
  let lateFeeTotalAddedMinor = 0;
  let remindersSentCount = 0;
  let whatsappDeliveredCount = 0;

  for (const inv of invoices) {
    const pendingMinor = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
    if (pendingMinor <= 0 || !inv.dueAt) continue;

    const snap =
      inv.billingSnapshot && typeof inv.billingSnapshot === "object" && !Array.isArray(inv.billingSnapshot)
        ? { ...(inv.billingSnapshot as Record<string, unknown>) }
        : {};

    const msPerDay = 86_400_000;
    const dueMs = inv.dueAt.getTime();
    const diffDays = Math.floor((now.getTime() - dueMs) / msPerDay);
    const isOverdue = now.getTime() > dueMs;

    let effectiveAmountMinor = inv.amountMinor;
    let effectivePendingMinor = pendingMinor;

    // 1. Idempotent Late Fee Accrual
    if (config.autoLateFeeEnabled && config.lateFeeDailyMinor > 0 && diffDays >= 1) {
      const priorDaysApplied =
        typeof snap.lateFeeDaysApplied === "number" ? snap.lateFeeDaysApplied : 0;
      const priorFineMinor =
        typeof snap.lateFeeAccruedMinor === "number" ? snap.lateFeeAccruedMinor : 0;
      const lastAppliedDate =
        typeof snap.lastLateFeeDate === "string" ? snap.lastLateFeeDate : "";

      if (lastAppliedDate !== todayIso && diffDays > priorDaysApplied) {
        const deltaDays = diffDays - priorDaysApplied;
        const proposedAdd = deltaDays * config.lateFeeDailyMinor;
        const remainingRoom =
          config.lateFeeCapMinor > 0
            ? Math.max(0, config.lateFeeCapMinor - priorFineMinor)
            : proposedAdd;
        const addMinor = Math.min(proposedAdd, remainingRoom);

        if (addMinor > 0) {
          const nextFineTotal = priorFineMinor + addMinor;
          const nextSnap = {
            ...snap,
            lateFeeDaysApplied: diffDays,
            lateFeeAccruedMinor: nextFineTotal,
            lastLateFeeDate: todayIso,
          };

          await prisma.$transaction(async (tx) => {
            await tx.invoiceItem.create({
              data: {
                organizationId: org.id,
                invoiceId: inv.id,
                description: `Late Payment Fine (${deltaDays} day${deltaDays > 1 ? "s" : ""} overdue)`,
                quantityMilli: 1000,
                unitPriceMinor: addMinor,
                discountMinor: 0,
                taxRateBps: 0,
                taxMinor: 0,
                lineTotalMinor: addMinor,
              },
            });
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                subtotalMinor: inv.subtotalMinor + addMinor,
                amountMinor: inv.amountMinor + addMinor,
                invoiceStatus: "OVERDUE",
                billingSnapshot: nextSnap as Prisma.InputJsonValue,
              },
            });
            if (inv.paymentLinkId) {
              const linked = linkMap.get(inv.paymentLinkId);
              if (linked && linked.status !== "CANCELLED" && linked.status !== "EXPIRED") {
                await tx.paymentLink.update({
                  where: { id: linked.id },
                  data: { amountMinor: inv.amountMinor + addMinor },
                });
              }
            }
          });

          Object.assign(snap, nextSnap);
          effectiveAmountMinor += addMinor;
          effectivePendingMinor += addMinor;
          lateFeesAppliedCount += 1;
          lateFeeTotalAddedMinor += addMinor;
        }
      }
    }

    // 2. Automated T-N or Overdue Reminder (max once per 24h)
    const daysUntilDue = Math.ceil((dueMs - now.getTime()) / msPerDay);
    const shouldRemindBeforeDue =
      daysUntilDue >= 0 && daysUntilDue <= config.remindDaysBeforeDue;
    const shouldRemindOverdue = isOverdue && config.remindOnOverdue;
    const lastRemindedDate =
      typeof snap.lastAutoRemindedDate === "string" ? snap.lastAutoRemindedDate : "";

    if (
      config.autoRemindEnabled &&
      (shouldRemindBeforeDue || shouldRemindOverdue) &&
      lastRemindedDate !== todayIso &&
      inv.customer?.email
    ) {
      const link = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) : null;
      const payUrl = link ? `${appOrigin}/pay/${link.shortCode}` : null;
      const portalToken = issueCustomerPortalToken({
        organizationId: org.id,
        customerId: inv.customer.id,
        email: inv.customer.email,
      });
      const portalUrl = `${appOrigin}/portal?token=${encodeURIComponent(portalToken)}`;
      const displayOrg = branding.brandDisplayName || org.name;
      const dueStr = inv.dueAt.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });

      const emailRes = await sendTransactionalEmail({
        to: inv.customer.email,
        subject: isOverdue
          ? `Overdue Notice: ${inv.invoiceNumber} — ${displayOrg}`
          : `Payment Due Soon: ${inv.invoiceNumber} — ${displayOrg}`,
        fromOverride: branding.fromEmail,
        replyTo: branding.replyToEmail || org.supportEmail,
        previewUrl: payUrl || portalUrl,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; color: #172033;">
            <h2 style="margin-bottom: 8px;">${escapeHtml(displayOrg)}</h2>
            <p>Hello ${escapeHtml(inv.customer.name)},</p>
            <p>${isOverdue ? "Your invoice payment is currently <strong>overdue</strong>." : "This is a friendly reminder for your upcoming payment due date."}</p>
            <p><strong>Invoice:</strong> ${escapeHtml(inv.invoiceNumber)}<br/>
            <strong>Balance Due:</strong> ${escapeHtml(formatMoney(effectivePendingMinor, inv.currency))}<br/>
            <strong>Due Date:</strong> ${escapeHtml(dueStr)}</p>
            ${
              payUrl
                ? `<p><a href="${escapeHtml(payUrl)}" style="display:inline-block;padding:10px 18px;background:${escapeHtml(branding.primaryColorHex)};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Pay Now</a></p>`
                : ""
            }
            <p style="font-size:12px;color:#64748B;">View all your receipts &amp; invoices: <a href="${escapeHtml(portalUrl)}">Open Customer Portal</a></p>
          </div>
        `,
      });
      if (emailRes.delivered || emailRes.mode === "sandbox_log") {
        remindersSentCount += 1;
      }

      if (waConfig.enabled && inv.customer.phone) {
        const waMsg =
          `${displayOrg}: Invoice ${inv.invoiceNumber} ${isOverdue ? "is overdue" : `due on ${dueStr}`}. ` +
          `Balance: ${formatMoney(effectivePendingMinor, inv.currency)}.` +
          (payUrl ? ` Pay securely: ${payUrl}` : ` Portal: ${portalUrl}`);
        const waRes = await sendWhatsAppCloudMessage({
          config: waConfig,
          toPhone: inv.customer.phone,
          bodyText: waMsg,
        });
        if (waRes.delivered) {
          whatsappDeliveredCount += 1;
        }
      }

      const nextSnap = {
        ...snap,
        lastAutoRemindedDate: todayIso,
      };
      await prisma.invoice.update({
        where: { id: inv.id },
        data: {
          amountMinor: effectiveAmountMinor,
          billingSnapshot: nextSnap as Prisma.InputJsonValue,
        },
      });
    }
  }

  if (lateFeesAppliedCount > 0 || remindersSentCount > 0 || whatsappDeliveredCount > 0) {
    await recordAuditLog({
      organizationId: org.id,
      actorId: params.triggeredById || undefined,
      action: "campus_fee.automation_executed",
      resourceType: "Organization",
      resourceId: org.id,
      metadata: {
        scannedInvoices: invoices.length,
        lateFeesAppliedCount,
        lateFeeTotalAddedMinor,
        remindersSentCount,
        whatsappDeliveredCount,
      },
    });
  }

  return {
    scannedInvoices: invoices.length,
    lateFeesAppliedCount,
    lateFeeTotalAddedMinor,
    remindersSentCount,
    whatsappDeliveredCount,
  };
}
