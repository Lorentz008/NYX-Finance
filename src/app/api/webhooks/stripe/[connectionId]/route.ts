import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptString } from "@/lib/security/encryption";
import { verifyStripeWebhookSignature } from "@/lib/integrations/stripe/adapter";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { logStructured } from "@/lib/audit";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

interface StripeEventPayload {
  id: string;
  type: string;
  created?: number;
  data?: {
    object?: {
      id: string;
      amount?: number;
      amount_total?: number;
      amount_received?: number;
      currency?: string;
      payment_intent?: string;
      payment_status?: string;
      status?: string;
      created?: number;
      metadata?: Record<string, string>;
    };
  };
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);
  const connRl = await enforceRateLimitPolicy("webhook_inbound_conn", connectionId);
  if (!connRl.allowed) return rateLimitExceededResponse(connRl);

  const connection = await prisma.providerConnection.findFirst({
    where: { id: connectionId, provider: "STRIPE" },
  });

  if (!connection || connection.connectionStatus === "DISCONNECTED") {
    return NextResponse.json(
      { error: { code: "CONNECTION_NOT_ACTIVE", message: "Provider connection unavailable." } },
      { status: 404 }
    );
  }

  if (!connection.webhookSecretEncrypted) {
    return NextResponse.json(
      { error: { code: "WEBHOOK_SECRET_NOT_SET", message: "Stripe webhook secret not configured." } },
      { status: 503 }
    );
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing Stripe-Signature header." } },
      { status: 400 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const webhookSecret = decryptString(connection.webhookSecretEncrypted);
  const valid = verifyStripeWebhookSignature({
    rawBody,
    signatureHeader: signature,
    webhookSecret,
  });

  if (!valid) {
    logStructured("warn", "tenant_stripe_webhook_invalid_signature", {
      connectionId,
      organizationId: connection.organizationId,
    });
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid Stripe webhook signature." } },
      { status: 401 }
    );
  }

  let parsed: StripeEventPayload;
  try {
    parsed = JSON.parse(rawBody) as StripeEventPayload;
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid webhook payload." } },
      { status: 400 }
    );
  }

  const scopedEventId = `${connection.id}:${parsed.id}`;

  const existingEvent = await prisma.incomingProviderEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: "stripe",
        externalEventId: scopedEventId,
      },
    },
  });

  if (existingEvent) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: connection.organizationId,
        providerConnectionId: connection.id,
        provider: "stripe",
        externalEventId: scopedEventId,
        eventType: parsed.type,
        payload: parsed as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const obj = parsed.data?.object;
  if (obj?.id) {
    const amountMinor = obj.amount_total ?? obj.amount_received ?? obj.amount ?? 0;
    const currency = (obj.currency || "usd").toUpperCase();

    if (
      (parsed.type === "checkout.session.completed" ||
        parsed.type === "payment_intent.succeeded" ||
        parsed.type === "payment_intent.payment_failed" ||
        parsed.type === "charge.refunded") &&
      amountMinor > 0
    ) {
      const matchedLink = await prisma.paymentLink.findFirst({
        where: { organizationId: connection.organizationId, providerLinkId: obj.id },
      });

      const txStatus =
        parsed.type === "charge.refunded"
          ? "REFUNDED"
          : parsed.type === "payment_intent.payment_failed"
            ? "FAILED"
            : "SUCCESSFUL";

      const txId = obj.payment_intent || obj.id;
      await upsertExternalTransaction({
        organizationId: connection.organizationId,
        providerConnectionId: connection.id,
        paymentLinkId: matchedLink?.id ?? null,
        provider: "stripe",
        sourceType: "WEBHOOK",
        externalTransactionId: txId,
        externalPaymentId: txId,
        externalOrderId: obj.id,
        transactionType: parsed.type === "charge.refunded" ? "REFUND" : "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: amountMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: parsed.type === "charge.refunded" ? -amountMinor : amountMinor,
        currency,
        status: txStatus,
        transactionDate: obj.created ? new Date(obj.created * 1000) : new Date(),
        isSimulated: connection.mode === "TEST",
        rawData: parsed as unknown as Record<string, unknown>,
      });

      await prisma.paymentRequest.updateMany({
        where: { organizationId: connection.organizationId, providerSessionId: obj.id },
        data: { status: txStatus },
      });

      await prisma.notification.create({
        data: {
          organizationId: connection.organizationId,
          eventType: txStatus === "SUCCESSFUL" ? "payment.received" : "payment.failed",
          title:
            txStatus === "SUCCESSFUL"
              ? "Stripe Payment Verified"
              : txStatus === "REFUNDED"
                ? "Stripe Refund Recorded"
                : "Stripe Payment Failed",
          message: `Event ${parsed.type} (${txId}) via ${connection.displayName}.`,
          type: txStatus === "SUCCESSFUL" ? "SUCCESS" : txStatus === "FAILED" ? "DANGER" : "INFO",
          link: "/dashboard/payments",
        },
      });
    }
  }

  return NextResponse.json({ received: true, processed: true });
}
