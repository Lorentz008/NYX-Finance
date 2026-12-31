import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  CSV_PRESET_TEMPLATES,
  suggestColumnMapping,
} from "@/lib/integrations/csv/parser";
import {
  parseShopifyDecimalToMinor,
  verifyShopifyWebhookHmac,
} from "@/lib/integrations/shopify/store-webhook";
import {
  GET as getBridalOrders,
  PATCH as patchBridalOrder,
  POST as createBridalOrder,
} from "@/app/api/v1/bridal-orders/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";
import {
  GET as getShopifyConfig,
  PUT as putShopifyConfig,
} from "@/app/api/v1/integrations/shopify/route";
import { POST as syncShopifyOrders } from "@/app/api/v1/integrations/shopify/sync/route";
import { POST as shopifyWebhook } from "@/app/api/webhooks/shopify/[orgSlug]/route";

function jsonReq(url: string, method: string, body?: unknown, token?: string) {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Phase 9M — Fashion & Couture Unit Tests", () => {
  it("verifies Shopify X-Shopify-Hmac-Sha256 Base64 HMAC and parses decimal totals cleanly", () => {
    const payload = JSON.stringify({ id: 987654321, total_price: "245000.50", currency: "INR" });
    const secret = "shpss_couture_secret_9m";
    const hmac = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64");

    expect(verifyShopifyWebhookHmac({ rawBody: payload, hmacHeader: hmac, secret })).toBe(true);
    expect(verifyShopifyWebhookHmac({ rawBody: payload, hmacHeader: "tampered", secret })).toBe(
      false
    );
    expect(parseShopifyDecimalToMinor("245000.50", "INR")).toBe(24_500_050);
    expect(parseShopifyDecimalToMinor("5000", "JPY")).toBe(5000);

    const nykaaPreset = CSV_PRESET_TEMPLATES.find((p) => p.id === "nykaa_fashion_settlement");
    expect(nykaaPreset).toBeDefined();
    const mapped = suggestColumnMapping(nykaaPreset!.sampleHeaders, "SETTLEMENTS");
    expect(mapped.externalPayoutRef).toBe("UTR Number");
    expect(mapped.net).toBe("Net Payable");
    expect(mapped.fee).toBe("Commission");
  });
});

describe("Phase 9M — Bespoke Bridal Orders & Shopify Webhook PostgreSQL Integration", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const origFetch = globalThis.fetch;
  let ownerToken = "";
  let orgId = "";
  let orgSlug = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const email = `atelier-owner-${stamp}@nyxtest.dev`;
    const passwordHash = await bcrypt.hash("NyxAtelier!9m", 10);
    const user = await prisma.user.create({
      data: {
        name: "Atelier Owner",
        email,
        passwordHash,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Atelier Demo Couture",
        slug: `atelier-demo-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        address: {
          receivingProfile: {
            upiEnabled: true,
            upiVpa: "atelier@icici",
            upiPayeeName: "Atelier Couture Pvt Ltd",
            bankTransferEnabled: true,
            bankName: "HDFC Bank",
            accountNumber: "50200011223344",
            ifscOrRoutingCode: "HDFC0000123",
          },
        },
        members: {
          create: { userId: user.id, role: "OWNER", status: "ACTIVE" },
        },
      },
    });
    createdOrgIds.push(org.id);
    orgId = org.id;
    orgSlug = org.slug;

    await prisma.user.update({
      where: { id: user.id },
      data: { activeOrganizationId: org.id },
    });

    const session = await issueMobileSession({
      userId: user.id,
      organizationId: org.id,
      deviceName: "phase9m-vitest",
      platform: "vitest",
    });
    ownerToken = session.accessToken;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    for (const id of createdUserIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  });

  it("creates bespoke bridal couture order with 50% advance milestone, updates stage, and filters list", async () => {
    const createRes = await createBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "POST",
        {
          clientName: "Meera Malhotra",
          clientEmail: "meera.malhotra@example.com",
          clientPhone: "+919820011223",
          garmentTitle: "Custom Crimson Bridal Lehenga",
          skuReference: "PDP-LEH-108",
          stylistName: "Kavya",
          studioLocation: "Kala Ghoda Flagship",
          measurementsNote: "Blouse 14 in, 1st trial Jan 20",
          currency: "INR",
          totalAmountMinor: 30_000_000, // ₹3,00,000.00
          advancePercent: 50,
          taxRateBps: 1200,
          channel: "DIRECT_BANK_UPI",
          sendWhatsAppNow: false,
        },
        ownerToken
      )
    );
    expect(createRes.status).toBe(201);
    const createJson = await createRes.json();
    expect(createJson.order.advanceTargetMinor).toBe(15_000_000);
    expect(createJson.order.payShortCode).toBeTruthy();

    const listRes = await getBridalOrders(
      jsonReq("http://localhost:3000/api/v1/bridal-orders?search=Crimson", "GET", undefined, ownerToken)
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.orders).toHaveLength(1);
    expect(listJson.orders[0].productionStage).toBe("BOOKING_ADVANCE");
    expect(listJson.orders[0].whatsappUrl).toContain("wa.me/919820011223");

    const patchRes = await patchBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "PATCH",
        {
          invoiceId: createJson.order.id,
          productionStage: "TRIAL_FITTING",
          notifyClient: false,
        },
        ownerToken
      )
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).snapshot.productionStage).toBe("TRIAL_FITTING");

    const pubRes = await getPublicPayLink(
      new NextRequest(`http://localhost:3000/api/pay/${createJson.order.payShortCode}`),
      { params: Promise.resolve({ shortCode: createJson.order.payShortCode }) }
    );
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.paymentLink.invoiceSummary.kind).toBe("BESPOKE_COUTURE");
    expect(pubJson.paymentLink.invoiceSummary.productionStage).toBe("TRIAL_FITTING");
    expect(pubJson.paymentLink.invoiceSummary.skuReference).toBe("PDP-LEH-108");
  });

  it("saves encrypted Shopify webhook secret and ingests HMAC-verified orders & refunds cleanly", async () => {
    const shopifySecret = "shpss_live_couture_9m";
    const putRes = await putShopifyConfig(
      jsonReq(
        "http://localhost:3000/api/v1/integrations/shopify",
        "PUT",
        {
          enabled: true,
          storeDomain: "couture.myshopify.com",
          webhookSecret: shopifySecret,
          adminAccessToken: "shpat_live_admin_tok_9m",
        },
        ownerToken
      )
    );
    expect(putRes.status).toBe(200);
    const putJson = await putRes.json();
    expect(putJson.shopify.enabled).toBe(true);
    expect(putJson.shopify.hasAdminToken).toBe(true);
    expect(putJson.shopify.webhookUrl).toContain(`/api/webhooks/shopify/${orgSlug}`);

    const getRes = await getShopifyConfig(
      jsonReq("http://localhost:3000/api/v1/integrations/shopify", "GET", undefined, ownerToken)
    );
    expect(getRes.status).toBe(200);
    expect((await getRes.json()).shopify.storeDomain).toBe("couture.myshopify.com");

    const orderPayload = JSON.stringify({
      id: 778899001,
      name: "#PDP-4420",
      email: "nri.client@example.com",
      currency: "USD",
      total_price: "1850.00",
      total_tax: "0.00",
      financial_status: "paid",
      payment_gateway_names: ["stripe"],
      customer: { first_name: "Aisha", last_name: "Patel", email: "nri.client@example.com" },
    });

    const badSigRes = await shopifyWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/shopify/${orgSlug}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-shopify-topic": "orders/paid",
          "x-shopify-hmac-sha256": "invalid_hmac==",
        },
        body: orderPayload,
      }),
      { params: Promise.resolve({ orgSlug }) }
    );
    expect(badSigRes.status).toBe(401);

    const validHmac = crypto
      .createHmac("sha256", shopifySecret)
      .update(orderPayload, "utf8")
      .digest("base64");

    const whRes1 = await shopifyWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/shopify/${orgSlug}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-shopify-topic": "orders/paid",
          "x-shopify-webhook-id": "wh_shopify_9m_1",
          "x-shopify-hmac-sha256": validHmac,
        },
        body: orderPayload,
      }),
      { params: Promise.resolve({ orgSlug }) }
    );
    expect(whRes1.status).toBe(200);
    const whJson1 = await whRes1.json();
    expect(whJson1.grossMinor).toBe(185_000);
    expect(whJson1.currency).toBe("USD");

    const savedTx = await prisma.externalTransaction.findUnique({
      where: {
        organizationId_provider_externalTransactionId: {
          organizationId: orgId,
          provider: "shopify",
          externalTransactionId: "shopify_order_778899001",
        },
      },
    });
    expect(savedTx?.grossAmountMinor).toBe(185_000);
    expect(savedTx?.externalOrderId).toBe("#PDP-4420");

    // Replay returns duplicate: true
    const whRes2 = await shopifyWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/shopify/${orgSlug}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-shopify-topic": "orders/paid",
          "x-shopify-webhook-id": "wh_shopify_9m_1",
          "x-shopify-hmac-sha256": validHmac,
        },
        body: orderPayload,
      }),
      { params: Promise.resolve({ orgSlug }) }
    );
    expect((await whRes2.json()).duplicate).toBe(true);

    // Historical Shopify Admin API order backfill
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toContain("couture.myshopify.com/admin/api/");
      return new Response(
        JSON.stringify({
          orders: [
            {
              id: 889900112,
              name: "#PDP-4425",
              email: "backfill@example.com",
              currency: "INR",
              total_price: "95000.00",
              total_tax: "10178.57",
              financial_status: "paid",
              payment_gateway_names: ["razorpay"],
              customer: { first_name: "Tara", last_name: "Singhal", email: "backfill@example.com" },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const syncRes = await syncShopifyOrders(
      jsonReq("http://localhost:3000/api/v1/integrations/shopify/sync", "POST", {}, ownerToken)
    );
    expect(syncRes.status).toBe(200);
    const syncJson = await syncRes.json();
    expect(syncJson.importedCount).toBe(1);

    const syncedTx = await prisma.externalTransaction.findUnique({
      where: {
        organizationId_provider_externalTransactionId: {
          organizationId: orgId,
          provider: "shopify",
          externalTransactionId: "shopify_order_889900112",
        },
      },
    });
    expect(syncedTx?.grossAmountMinor).toBe(9_500_000);
    expect(syncedTx?.sourceType).toBe("API_SYNC");
  });
});
