import { NextRequest, NextResponse } from "next/server";
import type { InvoiceStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

const recordPaymentSchema = z.object({
  allocatedMinor: z.number().int().positive().max(1_000_000_000),
  externalTransactionId: z.string().optional(),
  note: z.string().trim().max(240).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const parsed = recordPaymentSchema.parse(await req.json());

    const result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id, organizationId: ctx.organization.id },
      });
      if (!invoice) {
        throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
      }
      if (invoice.invoiceStatus === "CANCELLED") {
        throw new HttpError(400, "INVOICE_CANCELLED", "Cannot record payment on a cancelled invoice.");
      }

      const remaining = invoice.amountMinor - invoice.amountPaidMinor;
      if (remaining <= 0) {
        throw new HttpError(400, "INVOICE_PAID", "Invoice is already paid in full.");
      }
      if (parsed.allocatedMinor > remaining) {
        throw new HttpError(
          400,
          "EXCEEDS_BALANCE_DUE",
          `Payment allocation (${parsed.allocatedMinor}) exceeds remaining balance (${remaining}).`
        );
      }

      if (parsed.externalTransactionId) {
        const ext = await tx.externalTransaction.findFirst({
          where: {
            id: parsed.externalTransactionId,
            organizationId: ctx.organization.id,
          },
        });
        if (!ext) {
          throw new HttpError(
            404,
            "TRANSACTION_NOT_FOUND",
            "Referenced payment transaction was not found."
          );
        }
        if (ext.status !== "SUCCESSFUL") {
          throw new HttpError(
            400,
            "PAYMENT_NOT_VERIFIED",
            "Only verified SUCCESSFUL transactions can settle an invoice."
          );
        }
        await tx.externalTransaction.update({
          where: { id: ext.id },
          data: { invoiceId: invoice.id },
        });
      }

      const allocation = await tx.invoicePayment.create({
        data: {
          organizationId: ctx.organization.id,
          invoiceId: invoice.id,
          externalTransactionId: parsed.externalTransactionId || null,
          allocatedMinor: parsed.allocatedMinor,
          currency: invoice.currency,
          note:
            parsed.note ||
            (parsed.externalTransactionId
              ? "Linked verified provider transaction"
              : "Manual payment record (not bank-feed verified)"),
        },
      });

      const nextPaid = invoice.amountPaidMinor + parsed.allocatedMinor;
      const nextStatus: InvoiceStatus =
        nextPaid >= invoice.amountMinor ? "PAID" : "PARTIALLY_PAID";

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          amountPaidMinor: nextPaid,
          invoiceStatus: nextStatus,
          status: nextStatus,
          paidAt: nextStatus === "PAID" ? new Date() : invoice.paidAt,
        },
      });

      return { allocation, invoice: updatedInvoice };
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "invoice.payment_recorded",
      resourceType: "Invoice",
      resourceId: id,
      metadata: {
        allocatedMinor: parsed.allocatedMinor,
        externalTransactionId: parsed.externalTransactionId || null,
        newStatus: result.invoice.invoiceStatus,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
