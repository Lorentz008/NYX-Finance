import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { verifyCustomerPortalToken } from "@/lib/portal/portal-token";
import { generateInvoicePdfBuffer } from "@/lib/invoices/pdf";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const token = new URL(req.url).searchParams.get("token") || "";
    const claims = verifyCustomerPortalToken(token);
    if (!claims) {
      throw new HttpError(401, "INVALID_PORTAL_TOKEN", "Invalid or expired portal token.");
    }

    const [org, invoice] = await Promise.all([
      prisma.organization.findFirst({
        where: { id: claims.oid, deletedAt: null },
        select: {
          name: true,
          legalName: true,
          supportEmail: true,
          taxIdLabel: true,
          taxIdValue: true,
          gstin: true,
          address: true,
        },
      }),
      prisma.invoice.findFirst({
        where: {
          id,
          organizationId: claims.oid,
          customerId: claims.cid,
        },
        include: {
          customer: true,
          items: { orderBy: { createdAt: "asc" } },
        },
      }),
    ]);

    if (!org || !invoice) {
      throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found for your account.");
    }

    const branding = extractWhitelabelConfigFromAddress(org.address);
    const paymentLink = invoice.paymentLinkId
      ? await prisma.paymentLink.findFirst({
          where: { id: invoice.paymentLinkId, organizationId: claims.oid },
        })
      : null;

    const appOrigin =
      branding.enabled && branding.customDomain
        ? `https://${branding.customDomain}`
        : process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

    const paymentUrl = paymentLink
      ? paymentLink.providerUrl || `${appOrigin}/pay/${paymentLink.shortCode}`
      : null;

    const pdf = generateInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.invoiceStatus,
      issueDate: invoice.issueDate,
      dueAt: invoice.dueAt,
      currency: invoice.currency,
      businessName: branding.brandDisplayName || org.name,
      businessLegalName: org.legalName,
      businessEmail: branding.replyToEmail || org.supportEmail,
      businessTaxLabel: org.taxIdLabel || (org.gstin ? "GSTIN" : null),
      businessTaxValue: org.taxIdValue || org.gstin,
      customerName: invoice.customer?.name || "Customer",
      customerEmail: invoice.customer?.email,
      customerTaxId: invoice.customer?.taxId,
      subtotalMinor: invoice.subtotalMinor || invoice.amountMinor - invoice.taxMinor,
      discountMinor: invoice.discountMinor,
      taxMinor: invoice.taxMinor,
      totalMinor: invoice.amountMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      paymentTerms: invoice.paymentTerms,
      notes: branding.receiptFooterNote
        ? `${invoice.notes ? `${invoice.notes} · ` : ""}${branding.receiptFooterNote}`
        : invoice.notes,
      paymentUrl,
      isSimulated: invoice.isSimulated,
      items: invoice.items.map((item) => ({
        description: item.description,
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
        taxMinor: item.taxMinor,
        lineTotalMinor: item.lineTotalMinor,
      })),
    });

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${invoice.invoiceNumber}.pdf"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
