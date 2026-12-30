import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

const recordQrPaymentSchema = z.object({
  utrReference: z.string().trim().min(6, "Enter a valid UTR / transaction reference (6+ chars)").max(60),
  amountMinor: z.number().int().positive(),
  paymentMethod: z.enum(["UPI", "BANK_TRANSFER"]).default("UPI"),
  payerName: z.string().trim().max(100).optional(),
  payerEmail: z.string().email().optional().or(z.literal("")),
  note: z.string().trim().max(240).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "qr:write");
    const rl = await enforceRateLimitPolicy("qr_codes_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const parsed = recordQrPaymentSchema.parse(await req.json());
    const utr = parsed.utrReference.trim();

    const qr = await prisma.qRCode.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!qr) {
      throw new HttpError(404, "QR_NOT_FOUND", "QR code not found.");
    }
    if (qr.status === "CLOSED" || qr.status === "EXPIRED") {
      throw new HttpError(400, "QR_NOT_ACTIVE", `Cannot record payment on ${qr.status} QR code.`);
    }

    const providerKey = parsed.paymentMethod === "UPI" ? "direct_upi" : "bank_transfer";

    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        let customerId = qr.customerId;
        const email = parsed.payerEmail?.trim().toLowerCase();
        if (!customerId && email) {
          const existingCust = await tx.customer.findUnique({
            where: {
              organizationId_email: {
                organizationId: ctx.organization.id,
                email,
              },
            },
          });
          if (existingCust) {
            customerId = existingCust.id;
          } else {
            const createdCust = await tx.customer.create({
              data: {
                organizationId: ctx.organization.id,
                name: parsed.payerName?.trim() || email.split("@")[0] || "UPI Customer",
                email,
              },
            });
            customerId = createdCust.id;
          }
        }

        const extTx = await tx.externalTransaction.create({
          data: {
            organizationId: ctx.organization.id,
            customerId,
            qrCodeId: qr.id,
            invoiceId: qr.invoiceId,
            provider: providerKey,
            sourceType: "MANUAL_UTR",
            externalTransactionId: utr,
            externalPaymentId: utr,
            externalPayoutRef: utr,
            transactionType: "PAYMENT",
            paymentMethod: parsed.paymentMethod,
            grossAmountMinor: parsed.amountMinor,
            feeMinor: 0,
            taxMinor: 0,
            netAmountMinor: parsed.amountMinor,
            currency: qr.currency,
            currencyDecimals: getCurrencyDecimals(qr.currency),
            status: "SUCCESSFUL",
            transactionDate: new Date(),
            reconciliationStatus: "UNRECONCILED",
            isSimulated: qr.isSimulated,
            rawData: {
              utrReference: utr,
              payerName: parsed.payerName || null,
              note: parsed.note || null,
            } as Prisma.InputJsonValue,
          },
        });

        let nextQrStatus = qr.status;
        if (qr.usageMode === "SINGLE_USE") {
          nextQrStatus = "PAID";
          await tx.qRCode.update({
            where: { id: qr.id },
            data: { status: "PAID" },
          });
        }

        if (qr.invoiceId) {
          const inv = await tx.invoice.findUnique({ where: { id: qr.invoiceId } });
          if (inv) {
            const nextPaid = Math.min(inv.amountMinor, inv.amountPaidMinor + parsed.amountMinor);
            const nextInvStatus = nextPaid >= inv.amountMinor ? "PAID" : "PARTIALLY_PAID";
            await tx.invoicePayment.create({
              data: {
                organizationId: ctx.organization.id,
                invoiceId: inv.id,
                externalTransactionId: extTx.id,
                allocatedMinor: parsed.amountMinor,
                currency: qr.currency,
                note: `Direct QR UTR: ${utr}`,
              },
            });
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                amountPaidMinor: nextPaid,
                invoiceStatus: nextInvStatus,
                paidAt: nextInvStatus === "PAID" ? new Date() : inv.paidAt,
              },
            });
          }
        }

        return { transaction: extTx, qrStatus: nextQrStatus };
      });
    } catch (err) {
      if (isPrismaUniqueConstraintError(err)) {
        throw new HttpError(
          409,
          "DUPLICATE_UTR",
          `UTR / reference '${utr}' has already been recorded.`
        );
      }
      throw err;
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "qr_code.payment_recorded",
      resourceType: "ExternalTransaction",
      resourceId: result.transaction.id,
      metadata: {
        qrCodeId: qr.id,
        utrReference: utr,
        amountMinor: parsed.amountMinor,
        currency: qr.currency,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
