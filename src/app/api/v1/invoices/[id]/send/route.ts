import { NextRequest, NextResponse } from "next/server";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { sendTransactionalEmail } from "@/lib/email";
import { recordAuditLog } from "@/lib/audit";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_send_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;

    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: { customer: true, items: true },
    });
    if (!invoice) {
      throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }
    if (!invoice.customer?.email) {
      throw new HttpError(
        400,
        "CUSTOMER_EMAIL_MISSING",
        "Customer does not have an email address."
      );
    }
    if (invoice.invoiceStatus === "CANCELLED") {
      throw new HttpError(400, "INVOICE_CANCELLED", "Cancelled invoices cannot be sent.");
    }

    const paymentLink = invoice.paymentLinkId
      ? await prisma.paymentLink.findFirst({
          where: { id: invoice.paymentLinkId, organizationId: ctx.organization.id },
        })
      : null;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const payUrl = paymentLink
      ? paymentLink.providerUrl || `${appUrl}/pay/${paymentLink.shortCode}`
      : undefined;

    const balanceDue = Math.max(0, invoice.amountMinor - invoice.amountPaidMinor);
    const amountStr = formatMoney(balanceDue, invoice.currency);
    const businessName = ctx.organization.legalName || ctx.organization.name;

    const html = `
      <div style="font-family:Inter,system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#172033;border:1px solid #E5E7EB;border-radius:12px;">
        <h2 style="margin:0 0 8px 0;">Invoice ${invoice.invoiceNumber} from ${businessName}</h2>
        <p style="color:#64748B;font-size:14px;">Amount Due: <strong>${amountStr}</strong>${
          invoice.dueAt ? ` · Due ${invoice.dueAt.toISOString().slice(0, 10)}` : ""
        }</p>
        <p style="font-size:13px;color:#475569;">${invoice.items.length} line item(s). Status: ${
          invoice.invoiceStatus === "DRAFT" ? "ISSUED" : invoice.invoiceStatus
        }.</p>
        ${
          payUrl
            ? `<p style="margin:24px 0;"><a href="${payUrl}" style="background:#635BFF;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:13px;">Pay ${amountStr} Online</a></p>`
            : ""
        }
        <p style="font-size:11px;color:#94A3B8;margin-top:24px;">Sent via NYX Finance</p>
      </div>
    `;

    const delivery = await sendTransactionalEmail({
      to: invoice.customer.email,
      subject: `Invoice ${invoice.invoiceNumber} from ${businessName} (${amountStr})`,
      html,
      previewUrl: payUrl,
    });

    if (invoice.invoiceStatus === "DRAFT") {
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { invoiceStatus: "ISSUED", status: "ISSUED" },
      });
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "invoice.sent",
      resourceType: "Invoice",
      resourceId: invoice.id,
      metadata: { to: invoice.customer.email, mode: delivery.mode, delivered: delivery.delivered },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      sent: true,
      delivery,
      invoiceStatus: invoice.invoiceStatus === "DRAFT" ? "ISSUED" : invoice.invoiceStatus,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
