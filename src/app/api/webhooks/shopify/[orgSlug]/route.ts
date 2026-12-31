import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptString } from "@/lib/security/encryption";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { logStructured } from "@/lib/audit";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  extractShopifyConfigFromAddress,
  parseShopifyDecimalToMinor,
  verifyShopifyWebhookHmac,
} from "@/lib/integrations/shopify/store-webhook";

interface ShopifyWebhookOrderPayload {
  id: number | string;
  order_id?: number | string;
  name?: string;
  email?: string;
  currency?: string;
  total_price?: string;
  total_tax?: string;
  financial_status?: string;
  created_at?: string;
  processed_at?: string;
  payment_gateway_names?: string[];
  customer?: {
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
  };
  transactions?: Array<{ amount?: string }>;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orgSlug: string }> }
) {
  const { orgSlug } = await context.params;
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);

  const org = await prisma.organization.findFirst({
    where: { slug: orgSlug.toLowerCase(), deletedAt: null },
    select: { id: true, currency: true, address: true },
  });

  if (!org) {
    return NextResponse.json(
      { error: { code: "ORG_NOT_FOUND", message: "Workspace not found." } },
      { status: 404 }
    );
  }

  const cfg = extractShopifyConfigFromAddress(org.address);
  if (!cfg.enabled || !cfg.webhookSecretEncrypted) {
    return NextResponse.json(
      { error: { code: "SHOPIFY_NOT_CONFIGURED", message: "Shopify store sync is not enabled." } },
      { status: 503 }
    );
  }

  const hmacHeader = req.headers.get("x-shopify-hmac-sha256");
  if (!hmacHeader) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing X-Shopify-Hmac-Sha256 header." } },
      { status: 400 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const secret = decryptString(cfg.webhookSecretEncrypted);
  const valid = verifyShopifyWebhookHmac({ rawBody, hmacHeader, secret });
  if (!valid) {
    logStructured("warn", "shopify_webhook_invalid_signature", {
      organizationId: org.id,
      orgSlug,
    });
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid Shopify HMAC signature." } },
      { status: 401 }
    );
  }

  let parsed: ShopifyWebhookOrderPayload;
  try {
    parsed = JSON.parse(rawBody) as ShopifyWebhookOrderPayload;
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Malformed Shopify JSON payload." } },
      { status: 400 }
    );
  }

  const topic = (req.headers.get("x-shopify-topic") || "orders/paid").toLowerCase();
  const webhookEventId =
    req.headers.get("x-shopify-webhook-id") || `${topic}:${String(parsed.id)}`;
  const scopedEventId = `shopify:${org.id}:${webhookEventId}`;

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: org.id,
        provider: "shopify",
        externalEventId: scopedEventId,
        eventType: topic,
        payload: parsed as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const currency = (parsed.currency || org.currency || "INR").toUpperCase();
  const isRefund = topic.startsWith("refunds/");
  const refundSumStr = parsed.transactions?.[0]?.amount;
  const grossMinor = parseShopifyDecimalToMinor(
    isRefund ? refundSumStr || parsed.total_price : parsed.total_price,
    currency
  );
  const taxMinor = parseShopifyDecimalToMinor(parsed.total_tax, currency);

  let customerId: string | null = null;
  const email = (parsed.customer?.email || parsed.email || "").trim().toLowerCase();
  if (email) {
    const fullName =
      [parsed.customer?.first_name, parsed.customer?.last_name].filter(Boolean).join(" ").trim() ||
      email.split("@")[0] ||
      "Shopify Client";
    const cust = await prisma.customer.upsert({
      where: { organizationId_email: { organizationId: org.id, email } },
      update: { name: fullName, deletedAt: null },
      create: {
        organizationId: org.id,
        name: fullName,
        email,
        phone: parsed.customer?.phone || null,
        segment: "Online D2C",
      },
    });
    customerId = cust.id;
  }

  const externalId = isRefund
    ? `shopify_refund_${String(parsed.id)}`
    : `shopify_order_${String(parsed.id)}`;

  if (grossMinor > 0) {
    await upsertExternalTransaction({
      organizationId: org.id,
      customerId,
      provider: "shopify",
      sourceType: "WEBHOOK",
      isSimulated: false,
      externalTransactionId: externalId,
      externalOrderId: parsed.name || String(parsed.order_id || parsed.id),
      transactionType: isRefund ? "REFUND" : "PAYMENT",
      paymentMethod: parsed.payment_gateway_names?.[0] || "CARD",
      grossAmountMinor: grossMinor,
      feeMinor: 0,
      taxMinor,
      netAmountMinor: grossMinor,
      currency,
      status: isRefund
        ? "REFUNDED"
        : parsed.financial_status === "partially_paid"
          ? "PARTIALLY_PAID"
          : "SUCCESSFUL",
      transactionDate: parsed.processed_at
        ? new Date(parsed.processed_at)
        : parsed.created_at
          ? new Date(parsed.created_at)
          : new Date(),
      rawData: parsed as unknown as Record<string, unknown>,
    });
  }

  return NextResponse.json({
    received: true,
    topic,
    externalTransactionId: externalId,
    grossMinor,
    currency,
  });
}
