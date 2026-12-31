import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";

const verifyStripeSchema = z.object({
  paymentIntentId: z.string().trim().min(4),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = verifyStripeSchema.parse(await req.json());

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (!link.providerConnectionId) {
      throw new HttpError(
        400,
        "STRIPE_CONNECTION_REQUIRED",
        "No connected Stripe account for this payment link."
      );
    }

    const order = await prisma.order.findFirst({
      where: {
        organizationId: link.organizationId,
        providerOrderId: parsed.paymentIntentId,
      },
    });
    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Matching Stripe PaymentIntent order not found.");
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      link.organizationId,
      link.providerConnectionId
    );
    if (connection.provider !== "STRIPE") {
      throw new HttpError(400, "NOT_A_STRIPE_LINK", "Provider connection is not Stripe.");
    }

    const check = await adapter.verifyPayment(parsed.paymentIntentId);
    if (!check.verified || check.status !== "SUCCESSFUL") {
      throw new HttpError(
        400,
        "STRIPE_PAYMENT_NOT_CONFIRMED",
        `Stripe reported payment status as '${check.status}', not succeeded.`
      );
    }

    const verifiedAmountMinor = check.record?.grossAmountMinor || order.amountMinor;
    const method = check.record?.paymentMethod || "CARD";
    const feeMinor = check.record?.feeMinor ?? 0;
    const taxMinor = check.record?.taxMinor ?? 0;

    const txResult = await prisma.$transaction(async (tx) => {
      const existingExt = await tx.externalTransaction.findUnique({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: link.organizationId,
            provider: "stripe",
            externalTransactionId: parsed.paymentIntentId,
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
        throw new HttpError(404, "LINK_NOT_FOUND", "Payment link unavailable.");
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
            provider: "stripe",
            externalTransactionId: parsed.paymentIntentId,
          },
        },
        update: {
          paymentLinkId: freshLink.id,
          invoiceId: freshLink.invoiceId,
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
          provider: "stripe",
          sourceType: "WEBHOOK",
          externalTransactionId: parsed.paymentIntentId,
          externalPaymentId: parsed.paymentIntentId,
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
            paymentIntentId: parsed.paymentIntentId,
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
              note: `Stripe Checkout verified (${parsed.paymentIntentId})`,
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
          title: `Stripe Payment Verified (${freshLink.title})`,
          message: `Payment ${parsed.paymentIntentId} verified via embedded Stripe Checkout.`,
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
          provider: "stripe",
          paymentIntentId: parsed.paymentIntentId,
          amountMinor: verifiedAmountMinor,
          currency: link.currency,
          paymentLinkId: link.id,
          shortCode,
        },
      }).catch(() => {});

      await recordAuditLog({
        organizationId: link.organizationId,
        action: "payment_link.stripe_verified",
        resourceType: "PaymentLink",
        resourceId: link.id,
        metadata: {
          paymentIntentId: parsed.paymentIntentId,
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
        id: parsed.paymentIntentId,
        status: "CAPTURED",
        amountMinor: verifiedAmountMinor,
      },
      paymentLink: txResult.paymentLink,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
