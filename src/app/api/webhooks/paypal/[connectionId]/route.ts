import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { decryptString } from "@/lib/security/encryption";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import type { PayPalCollectionAdapter } from "@/lib/integrations/paypal/adapter";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { logStructured } from "@/lib/audit";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

interface PayPalWebhookEvent {
  id: string;
  event_type: string;
  create_time?: string;
  resource?: {
    id?: string;
    status?: string;
    dispute_id?: string;
    reason?: string;
    amount?: { currency_code?: string; value?: string };
    disputed_transactions?: Array<{ seller_transaction_id?: string }>;
    purchase_units?: Array<{ amount?: { currency_code?: string; value?: string } }>;
  };
}

function parseMajorDecimalToMinor(valueStr: string | undefined, currency: string): number {
  if (!valueStr) return 0;
  const decimals = getCurrencyDecimals(currency);
  const [w = "0", f = ""] = valueStr.trim().split(".");
  const factor = 10 ** decimals;
  return Number(w) * factor + Number(f.padEnd(decimals, "0").slice(0, decimals));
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
    where: { id: connectionId, provider: "PAYPAL" },
  });
  if (!connection || connection.connectionStatus === "DISCONNECTED") {
    return NextResponse.json(
      { error: { code: "CONNECTION_NOT_ACTIVE", message: "Provider connection unavailable." } },
      { status: 404 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  let parsed: PayPalWebhookEvent;
  try {
    parsed = JSON.parse(rawBody) as PayPalWebhookEvent;
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid webhook payload." } },
      { status: 400 }
    );
  }

  const webhookSecret = connection.webhookSecretEncrypted
    ? decryptString(connection.webhookSecretEncrypted)
    : null;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: { code: "WEBHOOK_SECRET_NOT_SET", message: "PayPal Webhook ID or Secret not configured." } },
      { status: 503 }
    );
  }

  const transmissionSig = req.headers.get("paypal-transmission-sig") || "";
  const transmissionId = req.headers.get("paypal-transmission-id") || "";
  const transmissionTime = req.headers.get("paypal-transmission-time") || "";
  const certUrl = req.headers.get("paypal-cert-url") || "";
  const authAlgo = req.headers.get("paypal-auth-algo") || "SHA256withRSA";
  const hmacSig = req.headers.get("x-nyx-paypal-signature") || req.headers.get("x-paypal-hmac") || "";

  let signatureValid = false;
  if (hmacSig) {
    const { adapter } = await loadTenantConnectionAdapter(connection.organizationId, connection.id);
    signatureValid = adapter.verifyWebhookSignature(rawBody, hmacSig);
  } else if (transmissionSig && transmissionId && transmissionTime && certUrl) {
    const { adapter } = await loadTenantConnectionAdapter(connection.organizationId, connection.id);
    const paypalAdapter = adapter as PayPalCollectionAdapter;
    signatureValid = await paypalAdapter.verifyWebhookViaPayPalApi({
      webhookId: webhookSecret,
      transmissionId,
      transmissionTime,
      transmissionSig,
      certUrl,
      authAlgo,
      webhookEvent: parsed as unknown as Record<string, unknown>,
    });
  } else {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing PayPal webhook signature headers." } },
      { status: 400 }
    );
  }

  if (!signatureValid) {
    logStructured("warn", "tenant_paypal_webhook_invalid_signature", {
      connectionId,
      organizationId: connection.organizationId,
    });
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid PayPal webhook signature." } },
      { status: 401 }
    );
  }

  const scopedEventId = `${connection.id}:${parsed.id}`;
  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: connection.organizationId,
        providerConnectionId: connection.id,
        provider: "paypal",
        externalEventId: scopedEventId,
        eventType: parsed.event_type,
        payload: parsed as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const resObj = parsed.resource;
  if (resObj) {
    const amtObj = resObj.amount || resObj.purchase_units?.[0]?.amount;
    const currency = (amtObj?.currency_code || "USD").toUpperCase();
    const amountMinor = parseMajorDecimalToMinor(amtObj?.value, currency);
    const extId = resObj.id || resObj.dispute_id || parsed.id;

    if (
      (parsed.event_type === "PAYMENT.CAPTURE.COMPLETED" ||
        parsed.event_type === "CHECKOUT.ORDER.COMPLETED" ||
        parsed.event_type === "PAYMENT.CAPTURE.REFUNDED") &&
      amountMinor > 0
    ) {
      const isRefund = parsed.event_type === "PAYMENT.CAPTURE.REFUNDED";
      await upsertExternalTransaction({
        organizationId: connection.organizationId,
        providerConnectionId: connection.id,
        provider: "paypal",
        sourceType: "WEBHOOK",
        isSimulated: connection.mode === "TEST",
        externalTransactionId: extId,
        externalPaymentId: extId,
        transactionType: isRefund ? "REFUND" : "PAYMENT",
        paymentMethod: "WALLET",
        grossAmountMinor: amountMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: amountMinor,
        currency,
        status: isRefund ? "REFUNDED" : "SUCCESSFUL",
        transactionDate: parsed.create_time ? new Date(parsed.create_time) : new Date(),
        rawData: parsed as unknown as Record<string, unknown>,
      });
    } else if (parsed.event_type === "CUSTOMER.DISPUTE.CREATED" && resObj.dispute_id) {
      await prisma.notification
        .create({
          data: {
            organizationId: connection.organizationId,
            eventType: "dispute.opened",
            title: `PayPal Dispute Opened (${resObj.dispute_id})`,
            message: resObj.reason || `PayPal opened a dispute for ${currency} ${(amountMinor / 100).toFixed(2)}.`,
            type: "WARNING",
            link: "/dashboard/disputes",
          },
        })
        .catch(() => {});
    }
  }

  return NextResponse.json({ received: true, eventType: parsed.event_type });
}
