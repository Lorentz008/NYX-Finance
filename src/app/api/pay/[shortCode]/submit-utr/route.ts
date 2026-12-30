import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

const submitUtrSchema = z.object({
  utrReference: z.string().trim().min(6, "Enter a valid UTR / transaction reference").max(60),
  amountMinor: z.number().int().positive(),
  method: z.enum(["UPI", "BANK_TRANSFER"]).default("UPI"),
  payerName: z.string().trim().max(100).optional(),
  payerEmail: z.string().email().optional().or(z.literal("")),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = submitUtrSchema.parse(await req.json());

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (link.status === "PAID" || link.status === "CANCELLED" || link.status === "EXPIRED") {
      throw new HttpError(400, "LINK_NOT_PAYABLE", `Payment link is ${link.status}.`);
    }
    if (link.expiresAt && link.expiresAt < new Date()) {
      throw new HttpError(400, "LINK_EXPIRED", "Payment link has expired.");
    }

    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    if (parsed.amountMinor > remainingMinor) {
      throw new HttpError(
        400,
        "AMOUNT_EXCEEDS_BALANCE",
        "Submitted amount exceeds the remaining payable balance."
      );
    }

    const utr = parsed.utrReference.trim();
    const providerKey = parsed.method === "UPI" ? "direct_upi" : "bank_transfer";

    try {
      const tx = await prisma.externalTransaction.create({
        data: {
          organizationId: link.organizationId,
          customerId: link.customerId,
          paymentLinkId: link.id,
          invoiceId: link.invoiceId,
          provider: providerKey,
          sourceType: "CUSTOMER_UTR",
          externalTransactionId: utr,
          externalPaymentId: utr,
          externalPayoutRef: utr,
          transactionType: "PAYMENT",
          paymentMethod: parsed.method,
          grossAmountMinor: parsed.amountMinor,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: parsed.amountMinor,
          currency: link.currency,
          currencyDecimals: getCurrencyDecimals(link.currency),
          // Never mark paid without verified bank credit or merchant confirmation
          status: "PENDING",
          transactionDate: new Date(),
          reconciliationStatus: "UNRECONCILED",
          isSimulated: false,
          rawData: {
            utrReference: utr,
            payerName: parsed.payerName || null,
            payerEmail: parsed.payerEmail || null,
            shortCode,
          } as Prisma.InputJsonValue,
        },
      });

      await prisma.notification.create({
        data: {
          organizationId: link.organizationId,
          eventType: "payment.utr_submitted",
          title: `UTR Submitted for "${link.title}"`,
          message: `Payer submitted ${parsed.method} reference ${utr}. Verify credit in your bank statement or reconciliation panel.`,
          type: "INFO",
          link: "/dashboard/payments",
        },
      });

      return NextResponse.json(
        {
          submitted: true,
          transaction: {
            id: tx.id,
            status: tx.status,
            utrReference: utr,
            amountMinor: tx.grossAmountMinor,
            currency: tx.currency,
          },
          message:
            "Payment reference recorded as PENDING verification. Your receipt updates once the merchant confirms bank settlement.",
        },
        { status: 201 }
      );
    } catch (err) {
      if (isPrismaUniqueConstraintError(err)) {
        throw new HttpError(
          409,
          "DUPLICATE_UTR",
          "This UTR / transaction reference has already been submitted."
        );
      }
      throw err;
    }
  } catch (err) {
    return handleApiError(err);
  }
}
