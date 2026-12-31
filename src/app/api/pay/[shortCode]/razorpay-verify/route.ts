import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptJson } from "@/lib/security/encryption";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import type { DecryptedProviderCredentials } from "@/lib/integrations/base/types";
import { verifyRazorpayCheckoutSignature } from "@/lib/payment-engine/razorpay-provider";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";

const verifyPayLinkSchema = z.object({
  razorpayOrderId: z.string().trim().min(4),
  razorpayPaymentId: z.string().trim().min(4),
  razorpaySignature: z.string().trim().min(10),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = verifyPayLinkSchema.parse(await req.json());

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (!link.providerConnectionId) {
      throw new HttpError(
        400,
        "RAZORPAY_CONNECTION_REQUIRED",
        "No connected Razorpay account for this payment link."
      );
    }

    const order = await prisma.order.findFirst({
      where: {
        organizationId: link.organizationId,
        providerOrderId: parsed.razorpayOrderId,
      },
    });
    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Matching Razorpay checkout order not found.");
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      link.organizationId,
      link.providerConnectionId
    );
    if (!connection.encryptedCredentials) {
      throw new HttpError(500, "CREDENTIALS_MISSING", "Provider credentials missing.");
    }
    const creds = decryptJson<DecryptedProviderCredentials>(connection.encryptedCredentials);
    const keySecret = creds.apiSecret || "";
    if (!keySecret) {
      throw new HttpError(500, "KEY_SECRET_MISSING", "Razorpay key secret unavailable.");
    }

    const sigValid = verifyRazorpayCheckoutSignature({
      orderId: parsed.razorpayOrderId,
      paymentId: parsed.razorpayPaymentId,
      signature: parsed.razorpaySignature,
      keySecret,
    });
    if (!sigValid) {
      throw new HttpError(
        400,
        "INVALID_SIGNATURE",
        "Razorpay payment signature verification failed."
      );
    }

    // Verify authoritative payment details from Razorpay API when available
    let method = "RAZORPAY";
    let feeMinor = 0;
    let taxMinor = 0;
    let verifiedAmountMinor = order.amountMinor;
    try {
      const check = await adapter.verifyPayment(parsed.razorpayPaymentId);
      if (check.record) {
        if (check.status === "FAILED") {
          throw new HttpError(400, "PAYMENT_FAILED", "Razorpay reported this payment as FAILED.");
        }
        method = check.record.paymentMethod || method;
        feeMinor = check.record.feeMinor;
        taxMinor = check.record.taxMinor;
        verifiedAmountMinor = check.record.grossAmountMinor || verifiedAmountMinor;
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
    }

    const txResult = await prisma.$transaction(async (tx) => {
      // Prevent duplicate balance mutation on repeated verify callback / webhook race
      const existingExt = await tx.externalTransaction.findUnique({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: link.organizationId,
            provider: "razorpay",
            externalTransactionId: parsed.razorpayPaymentId,
          },
        },
      });

      await tx.$queryRaw`
        SELECT id FROM "PaymentLink"
        WHERE id = ${link.id} AND "organizationId" = ${link.organizationId}
        FOR UPDATE
      `;

      const freshLink = await tx.paymentLink.findUnique({ where: { id: link.id } });
      if (!freshLink) {
        throw new HttpError(404, "LINK_NOT_FOUND", "Payment link disappeared.");
      }

      if (existingExt && existingExt.status === "SUCCESSFUL") {
        return {
          alreadyProcessed: true,
          transaction: existingExt,
          paymentLink: freshLink,
        };
      }

      const appliedMinor = Math.min(
        verifiedAmountMinor,
        Math.max(0, freshLink.amountMinor - freshLink.amountPaidMinor)
      );
      const nextPaid = freshLink.amountPaidMinor + appliedMinor;
      const nextStatus = nextPaid >= freshLink.amountMinor ? "PAID" : "PARTIALLY_PAID";

      const updatedLink = await tx.paymentLink.update({
        where: { id: freshLink.id },
        data: {
          amountPaidMinor: nextPaid,
          status: nextStatus,
        },
      });

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "PAID",
          amountPaidMinor: verifiedAmountMinor,
        },
      });

      const extTx = await tx.externalTransaction.upsert({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: link.organizationId,
            provider: "razorpay",
            externalTransactionId: parsed.razorpayPaymentId,
          },
        },
        update: {
          paymentLinkId: freshLink.id,
          invoiceId: freshLink.invoiceId,
          externalOrderId: parsed.razorpayOrderId,
          paymentMethod: method,
          grossAmountMinor: verifiedAmountMinor,
          feeMinor,
          taxMinor,
          netAmountMinor: Math.max(0, verifiedAmountMinor - feeMinor),
          status: "SUCCESSFUL",
          isSimulated: connection.mode === "TEST",
        },
        create: {
          organizationId: link.organizationId,
          providerConnectionId: connection.id,
          customerId: freshLink.customerId,
          paymentLinkId: freshLink.id,
          invoiceId: freshLink.invoiceId,
          provider: "razorpay",
          sourceType: "WEBHOOK",
          externalTransactionId: parsed.razorpayPaymentId,
          externalPaymentId: parsed.razorpayPaymentId,
          externalOrderId: parsed.razorpayOrderId,
          transactionType: "PAYMENT",
          paymentMethod: method,
          grossAmountMinor: verifiedAmountMinor,
          feeMinor,
          taxMinor,
          netAmountMinor: Math.max(0, verifiedAmountMinor - feeMinor),
          currency: freshLink.currency,
          currencyDecimals: getCurrencyDecimals(freshLink.currency),
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          reconciliationStatus: "UNRECONCILED",
          isSimulated: connection.mode === "TEST",
          rawData: {
            razorpayOrderId: parsed.razorpayOrderId,
            razorpayPaymentId: parsed.razorpayPaymentId,
            shortCode,
          } as Prisma.InputJsonValue,
        },
      });

      if (freshLink.invoiceId && appliedMinor > 0) {
        const inv = await tx.invoice.findUnique({ where: { id: freshLink.invoiceId } });
        if (inv) {
          const nextInvPaid = Math.min(inv.amountMinor, inv.amountPaidMinor + appliedMinor);
          const nextInvStatus = nextInvPaid >= inv.amountMinor ? "PAID" : "PARTIALLY_PAID";
          await tx.invoicePayment.create({
            data: {
              organizationId: link.organizationId,
              invoiceId: inv.id,
              externalTransactionId: extTx.id,
              allocatedMinor: appliedMinor,
              currency: freshLink.currency,
              note: `Razorpay Checkout verified (${parsed.razorpayPaymentId})`,
            },
          });
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              amountPaidMinor: nextInvPaid,
              invoiceStatus: nextInvStatus,
              paidAt: nextInvStatus === "PAID" ? new Date() : inv.paidAt,
            },
          });
        }
      }

      await tx.notification.create({
        data: {
          organizationId: link.organizationId,
          eventType: "payment.received",
          title: `Razorpay Payment Verified (${freshLink.title})`,
          message: `Payment ${parsed.razorpayPaymentId} verified via Razorpay Checkout.`,
          type: "SUCCESS",
          link: "/dashboard/payments",
        },
      });

      return {
        alreadyProcessed: false,
        transaction: extTx,
        paymentLink: updatedLink,
      };
    });

    if (!txResult.alreadyProcessed) {
      await dispatchWebhookEvent({
        organizationId: link.organizationId,
        eventType: "payment.captured",
        payload: {
          provider: "razorpay",
          razorpayOrderId: parsed.razorpayOrderId,
          razorpayPaymentId: parsed.razorpayPaymentId,
          amountMinor: verifiedAmountMinor,
          currency: link.currency,
          paymentLinkId: link.id,
          shortCode,
        },
      }).catch(() => {});

      await recordAuditLog({
        organizationId: link.organizationId,
        action: "payment_link.razorpay_verified",
        resourceType: "PaymentLink",
        resourceId: link.id,
        metadata: {
          razorpayOrderId: parsed.razorpayOrderId,
          razorpayPaymentId: parsed.razorpayPaymentId,
          amountMinor: verifiedAmountMinor,
          currency: link.currency,
        },
        ipAddress: getClientIp(req),
      });
    }

    return NextResponse.json({
      verified: true,
      alreadyProcessed: txResult.alreadyProcessed,
      payment: {
        id: parsed.razorpayPaymentId,
        status: "CAPTURED",
        amountMinor: verifiedAmountMinor,
      },
      paymentLink: txResult.paymentLink,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
