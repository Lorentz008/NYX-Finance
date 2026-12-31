import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { sendTransactionalEmail } from "@/lib/email";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import { findOrganizationByCustomDomain } from "@/lib/branding/domain-resolver";
import { issueCustomerPortalToken } from "@/lib/portal/portal-token";

const requestPortalSchema = z.object({
  organizationSlug: z.string().trim().max(80).optional().default(""),
  email: z.string().trim().toLowerCase().email(),
});

export async function POST(req: NextRequest) {
  try {
    const ipRl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);

    const parsed = requestPortalSchema.parse(await req.json());
    const emailRl = await enforceRateLimitPolicy("auth_verify_resend_email", parsed.email);
    if (!emailRl.allowed) return rateLimitExceededResponse(emailRl);

    let org: { id: string; name: string; supportEmail: string | null; address: unknown } | null = null;
    if (parsed.organizationSlug.trim().length >= 2) {
      org = await prisma.organization.findFirst({
        where: { slug: parsed.organizationSlug.trim().toLowerCase(), deletedAt: null },
        select: { id: true, name: true, supportEmail: true, address: true },
      });
    } else {
      const domainMatch = await findOrganizationByCustomDomain(
        req.headers.get("x-nyx-custom-domain") || req.headers.get("x-forwarded-host") || req.headers.get("host")
      );
      if (domainMatch) {
        org = await prisma.organization.findUnique({
          where: { id: domainMatch.id },
          select: { id: true, name: true, supportEmail: true, address: true },
        });
      }
    }

    if (org) {
      const customer = await prisma.customer.findUnique({
        where: {
          organizationId_email: {
            organizationId: org.id,
            email: parsed.email,
          },
        },
      });

      if (customer && !customer.deletedAt) {
        const branding = extractWhitelabelConfigFromAddress(org.address);
        const appOrigin =
          branding.enabled && branding.customDomain
            ? `https://${branding.customDomain}`
            : process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;
        const brandName = branding.brandDisplayName || org.name;
        const token = issueCustomerPortalToken({
          organizationId: org.id,
          customerId: customer.id,
          email: customer.email,
        });
        const portalUrl = `${appOrigin}/portal?token=${encodeURIComponent(token)}`;

        await sendTransactionalEmail({
          to: customer.email,
          subject: `Access Your Receipt & Fee Portal — ${brandName}`,
          fromOverride: branding.fromEmail,
          replyTo: branding.replyToEmail || org.supportEmail,
          previewUrl: portalUrl,
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 540px; margin: 0 auto; color: #172033;">
              <h2>${brandName} — Client &amp; Order Portal</h2>
              <p>Hello ${customer.name},</p>
              <p>Click below to securely view your order milestones, invoices, payment links, and PDF receipts:</p>
              <p><a href="${portalUrl}" style="display:inline-block;padding:12px 20px;background:${branding.primaryColorHex};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Open My Ledger &amp; Receipts</a></p>
              <p style="font-size:12px;color:#64748B;">This secure portal link expires in 7 days.</p>
            </div>
          `,
        });
      }
    }

    // Constant non-enumerating response
    return NextResponse.json({
      ok: true,
      message: "If an account exists for that email in this workspace, a secure portal link has been sent.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
