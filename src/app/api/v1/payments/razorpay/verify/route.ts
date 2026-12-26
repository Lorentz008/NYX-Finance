import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { verifyRazorpayCheckoutSignature } from "@/lib/payment-engine/razorpay-provider";
import { calculatePlatformFeeMinor, calculateTaxMinor } from "@/lib/money";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";

const verifySchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("payments_verify_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = verifySchema.parse(await req.json());

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      throw new HttpError(
        503,
        "LIVE_PROVIDER_NOT_CONFIGURED",
        "RAZORPAY_KEY_SECRET is not configured on the server."
      );
    }

    const order = await prisma.order.findFirst({
      where: {
        organizationId: ctx.organization.id,
        providerOrderId: parsed.razorpayOrderId,
      },
      include: { payments: true },
    });

    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Matching Razorpay order not found.");
    }

    const valid = verifyRazorpayCheckoutSignature({
      orderId: parsed.razorpayOrderId,
      paymentId: parsed.razorpayPaymentId,
      signature: parsed.razorpaySignature,
      keySecret,
    });

    if (!valid) {
      throw new HttpError(400, "INVALID_SIGNATURE", "Razorpay payment signature verification failed.");
    }

    const existingPayment = order.payments[0];
    const method = existingPayment?.method ?? "CARD_CREDIT";
    const feeMinor = calculatePlatformFeeMinor(order.amountMinor, method);
    const taxMinor = calculateTaxMinor(feeMinor);

    const updatedPayment = await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: { status: "PAID", amountPaidMinor: order.amountMinor },
      });

      if (existingPayment) {
        const transitioned = await tx.payment.updateMany({
          where: {
            id: existingPayment.id,
            organizationId: ctx.organization.id,
            status: { not: "CAPTURED" },
          },
          data: {
            providerPaymentId: parsed.razorpayPaymentId,
            status: "CAPTURED",
            feeMinor,
            taxMinor,
            isSimulated: false,
            capturedAt: new Date(),
          },
        });
        if (transitioned.count === 1 && existingPayment.paymentLinkId) {
          await tx.$queryRaw`
            SELECT id FROM "PaymentLink"
            WHERE id = ${existingPayment.paymentLinkId} AND "organizationId" = ${ctx.organization.id}
            FOR UPDATE
          `;
          const link = await tx.paymentLink.findUnique({
            where: { id: existingPayment.paymentLinkId },
          });
          if (link) {
            const nextPaid = Math.min(link.amountMinor, link.amountPaidMinor + order.amountMinor);
            await tx.paymentLink.update({
              where: { id: link.id },
              data: {
                amountPaidMinor: nextPaid,
                status: nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
              },
            });
          }
        }
        return tx.payment.findUniqueOrThrow({ where: { id: existingPayment.id } });
      }

      return tx.payment.create({
        data: {
          organizationId: ctx.organization.id,
          orderId: order.id,
          customerId: order.customerId,
          amountMinor: order.amountMinor,
          feeMinor,
          taxMinor,
          currency: order.currency,
          status: "CAPTURED",
          method,
          provider: "razorpay",
          providerPaymentId: parsed.razorpayPaymentId,
          isSimulated: false,
          capturedAt: new Date(),
        },
      });
    });

    await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: "payment.captured",
      externalEventId: `rzp_${parsed.razorpayPaymentId}_captured`,
      payload: {
        paymentId: updatedPayment.id,
        providerPaymentId: parsed.razorpayPaymentId,
        amountMinor: updatedPayment.amountMinor,
        currency: updatedPayment.currency,
        isSimulated: false,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "payment.razorpay_verified",
      resourceType: "Payment",
      resourceId: updatedPayment.id,
    });

    return NextResponse.json({ verified: true, payment: updatedPayment });
  } catch (err) {
    return handleApiError(err);
  }
}
