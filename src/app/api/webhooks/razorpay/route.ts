import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyRazorpayWebhookSignature } from "@/lib/payment-engine/razorpay-provider";
import { logStructured } from "@/lib/audit";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

interface RazorpayWebhookPayload {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id: string;
        order_id?: string;
        // qr_code.credited / virtual_account.credited carry the payment entity too
        amount?: number;
        currency?: string;
        status?: string;
        error_code?: string;
        error_description?: string;
      };
    };
    qr_code?: { entity?: { id: string; status?: string } };
    virtual_account?: { entity?: { id: string; status?: string } };
    refund?: {
      entity?: {
        id: string;
        payment_id?: string;
        amount?: number;
        status?: string;
      };
    };
  };
}

export async function POST(req: NextRequest) {
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);

  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: { code: "WEBHOOK_NOT_CONFIGURED", message: "Razorpay webhook secret not set." } },
      { status: 503 }
    );
  }

  const signature = req.headers.get("x-razorpay-signature");
  if (!signature) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing X-Razorpay-Signature header." } },
      { status: 400 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const valid = verifyRazorpayWebhookSignature({
    rawBody,
    signatureHeader: signature,
    webhookSecret,
  });

  if (!valid) {
    logStructured("warn", "razorpay_webhook_invalid_signature");
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid Razorpay webhook signature." } },
      { status: 401 }
    );
  }

  let parsed: RazorpayWebhookPayload;
  try {
    parsed = JSON.parse(rawBody) as RazorpayWebhookPayload;
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid webhook payload." } },
      { status: 400 }
    );
  }

  const fallbackDigest = crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24);
  const externalEventId =
    req.headers.get("x-razorpay-event-id") ||
    `${parsed.event}:${parsed.payload?.payment?.entity?.id || parsed.payload?.refund?.entity?.id || fallbackDigest}`;

  // Duplicate event detection
  const alreadyProcessed = await prisma.incomingProviderEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: "razorpay",
        externalEventId,
      },
    },
  });

  if (alreadyProcessed) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        provider: "razorpay",
        externalEventId,
        eventType: parsed.event,
        payload: parsed as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const payEntity = parsed.payload?.payment?.entity;
  if (payEntity?.order_id) {
    const order = await prisma.order.findFirst({
      where: { providerOrderId: payEntity.order_id },
      include: { payments: true },
    });

    if (order) {
      const targetPayment = order.payments[0];
      if ((parsed.event === "payment.captured" || parsed.event === "qr_code.credited" || parsed.event === "virtual_account.credited") && targetPayment) {
        await prisma.$transaction([
          prisma.payment.update({
            where: { id: targetPayment.id },
            data: {
              status: "CAPTURED",
              providerPaymentId: payEntity.id,
              capturedAt: new Date(),
              isSimulated: false,
            },
          }),
          prisma.order.update({
            where: { id: order.id },
            data: { status: "PAID", amountPaidMinor: order.amountMinor },
          }),
        ]);
        await dispatchWebhookEvent({
          organizationId: order.organizationId,
          eventType: "payment.captured",
          externalEventId,
          payload: {
            paymentId: targetPayment.id,
            providerPaymentId: payEntity.id,
            isSimulated: false,
          },
        });
      } else if (parsed.event === "payment.failed" && targetPayment) {
        await prisma.payment.update({
          where: { id: targetPayment.id },
          data: {
            status: "FAILED",
            providerPaymentId: payEntity.id,
            failureCode: payEntity.error_code ?? "PROVIDER_FAILED",
            failureReason: payEntity.error_description ?? "Payment failed at provider",
            isSimulated: false,
          },
        });
      }
    }
  }

  const refundEntity = parsed.payload?.refund?.entity;
  if (refundEntity?.id && parsed.event === "refund.processed") {
    await prisma.refund.updateMany({
      where: { providerRefundId: refundEntity.id },
      data: { status: "PROCESSED", processedAt: new Date() },
    });
  }

  return NextResponse.json({ received: true, processed: true });
}
