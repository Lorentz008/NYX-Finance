import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { generateInvoicePdfBuffer } from "@/lib/invoices/pdf";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const { id } = await context.params;

    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: {
        customer: true,
        items: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!invoice) {
      throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }

    const paymentLink = invoice.paymentLinkId
      ? await prisma.paymentLink.findFirst({
          where: { id: invoice.paymentLinkId, organizationId: ctx.organization.id },
        })
      : null;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const paymentUrl = paymentLink
      ? paymentLink.providerUrl || `${appUrl}/pay/${paymentLink.shortCode}`
      : null;

    const pdf = generateInvoicePdfBuffer({
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.invoiceStatus,
      issueDate: invoice.issueDate,
      dueAt: invoice.dueAt,
      currency: invoice.currency,
      businessName: ctx.organization.name,
      businessLegalName: ctx.organization.legalName,
      businessEmail: ctx.organization.supportEmail,
      businessTaxLabel: ctx.organization.taxIdLabel || (ctx.organization.gstin ? "GSTIN" : null),
      businessTaxValue: ctx.organization.taxIdValue || ctx.organization.gstin,
      customerName: invoice.customer?.name || "Customer",
      customerEmail: invoice.customer?.email,
      customerTaxId: invoice.customer?.taxId,
      subtotalMinor: invoice.subtotalMinor || invoice.amountMinor - invoice.taxMinor,
      discountMinor: invoice.discountMinor,
      taxMinor: invoice.taxMinor,
      totalMinor: invoice.amountMinor,
      amountPaidMinor: invoice.amountPaidMinor,
      paymentTerms: invoice.paymentTerms,
      notes: invoice.notes,
      paymentUrl,
      isSimulated: invoice.isSimulated,
      items:
        invoice.items.length > 0
          ? invoice.items
          : [
              {
                description: `Invoice ${invoice.invoiceNumber}`,
                quantityMilli: 1000,
                unitPriceMinor: invoice.amountMinor - invoice.taxMinor,
                taxMinor: invoice.taxMinor,
                lineTotalMinor: invoice.amountMinor,
              },
            ],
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
