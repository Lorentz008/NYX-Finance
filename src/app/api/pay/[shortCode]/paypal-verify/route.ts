import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import type { PayPalCollectionAdapter } from "@/lib/integrations/paypal/adapter";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";

const verifyPayPalSchema = z.object({
  paypalOrderId: z.string().trim().min(4),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = verifyPayPalSchema.parse(await req.json());

    const link = await prisma.paymentLink.findUnique({ where: { shortCode } });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    const order = await prisma.order.findFirst({
      where: {
        organizationId: link.organizationId,
        providerOrderId: parsed.paypalOrderId,
      },
    });
    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Matching PayPal checkout order not found.");
    }

    const orderNotes =
      order.notes && typeof order.notes === "object" && !Array.isArray(order.notes)
        ? (order.notes as Record<string, unknown>)
        : {};
    const connId =
      typeof orderNotes.providerConnectionId === "string"
        ? orderNotes.providerConnectionId
        : link.providerConnectionId;

    if (!connId) {
      throw new HttpError(400, "PAYPAL_CONNECTION_REQUIRED", "No connected PayPal integration.");
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(link.organizationId, connId);
    if (connection.provider !== "PAYPAL") {
      throw new HttpError(400, "NOT_A_PAYPAL_LINK", "Provider connection is not PayPal.");
    }

    const paypalAdapter = adapter as PayPalCollectionAdapter;
    const check =
      typeof paypalAdapter.captureOrder === "function"
        ? await paypalAdapter.captureOrder(parsed.paypalOrderId)
        : await paypalAdapter.verifyPayment(parsed.paypalOrderId);

    if (!check.verified || check.status !== "SUCCESSFUL") {
      throw new HttpError(
        400,
        "PAYPAL_PAYMENT_NOT_CONFIRMED",
        `PayPal reported order status as '${check.status}', not completed.`
      );
    }

    const captureId = check.record?.externalTransactionId || parsed.paypalOrderId;
    const verifiedAmountMinor = check.record?.grossAmountMinor || order.amountMinor;

    const txResult = await prisma.$transaction(async (tx) => {
      const existingExt = await tx.externalTransaction.findUnique({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: link.organizationId,
            provider: "paypal",
            externalTransactionId: captureId,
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
        return { alreadyProcessed: true, paymentLink: freshLink };
      }

      const appliedMinor = Math.min(
        verifiedAmountMinor,
        Math.max(0, freshLink.amountMinor - freshLink.amountPaidMinor)
      );
      const nextPaid = freshLink.amountPaidMinor + appliedMinor;
      const nextStatus = nextPaid >= freshLink.amountMinor ? "PAID" : "PARTIALLY_PAID";

      const updatedLink = await tx.paymentLink.update({
        where: { id: freshLink.id },
        data: { amountPaidMinor: nextPaid, status: nextStatus },
      });

      await tx.order.update({
        where: { id: order.id },
        data: { status: "PAID", amountPaidMinor: verifiedAmountMinor },
      });

      const extTx = await tx.externalTransaction.upsert({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: link.organizationId,
            provider: "paypal",
            externalTransactionId: captureId,
          },
        },
        update: {
          paymentLinkId: freshLink.id,
          invoiceId: freshLink.invoiceId,
          paymentMethod: "WALLET",
          grossAmountMinor: verifiedAmountMinor,
          netAmountMinor: verifiedAmountMinor,
          status: "SUCCESSFUL",
          isSimulated: connection.mode === "TEST",
        },
        create: {
          organizationId: link.organizationId,
          providerConnectionId: connection.id,
          customerId: freshLink.customerId,
          paymentLinkId: freshLink.id,
          invoiceId: freshLink.invoiceId,
          provider: "paypal",
          sourceType: "WEBHOOK",
          externalTransactionId: captureId,
          externalPaymentId: captureId,
          transactionType: "PAYMENT",
          paymentMethod: "WALLET",
          grossAmountMinor: verifiedAmountMinor,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: verifiedAmountMinor,
          currency: freshLink.currency,
          currencyDecimals: getCurrencyDecimals(freshLink.currency),
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          reconciliationStatus: "UNRECONCILED",
          isSimulated: connection.mode === "TEST",
          rawData: {
            paypalOrderId: parsed.paypalOrderId,
            captureId,
            shortCode,
          } as Prisma.InputJsonValue,
        },
      });

      const linkedInvoiceId =
        freshLink.invoiceId ||
        (
          await tx.invoice.findFirst({
            where: { organizationId: link.organizationId, paymentLinkId: freshLink.id },
            select: { id: true },
          })
        )?.id;

      if (linkedInvoiceId && appliedMinor > 0) {
        const inv = await tx.invoice.findUnique({ where: { id: linkedInvoiceId } });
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
              note: `PayPal Capture verified (${captureId})`,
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
          title: `PayPal Payment Verified (${freshLink.title})`,
          message: `PayPal capture ${captureId} settled cleanly.`,
          type: "SUCCESS",
          link: "/dashboard/payments",
        },
      });

      return { alreadyProcessed: false, paymentLink: updatedLink };
    });

    if (!txResult.alreadyProcessed) {
      await dispatchWebhookEvent({
        organizationId: link.organizationId,
        eventType: "payment.captured",
        payload: {
          provider: "paypal",
          paypalOrderId: parsed.paypalOrderId,
          captureId,
          amountMinor: verifiedAmountMinor,
          currency: link.currency,
          paymentLinkId: link.id,
          shortCode,
        },
      }).catch(() => {});

      await recordAuditLog({
        organizationId: link.organizationId,
        action: "payment_link.paypal_verified",
        resourceType: "PaymentLink",
        resourceId: link.id,
        metadata: {
          paypalOrderId: parsed.paypalOrderId,
          captureId,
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
        id: captureId,
        status: "CAPTURED",
        amountMinor: verifiedAmountMinor,
      },
      paymentLink: txResult.paymentLink,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
