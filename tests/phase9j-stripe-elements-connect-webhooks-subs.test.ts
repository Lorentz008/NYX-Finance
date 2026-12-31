import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson, encryptString } from "@/lib/security/encryption";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import { generateShortCode } from "@/lib/crypto";
import {
  computeStripeConnectFeeSplit,
  stripeConnectSplitSchema,
} from "@/lib/integrations/stripe/connect-splits";
import {
  GET as getStripeConnectSplits,
  PUT as putStripeConnectSplits,
} from "@/app/api/v1/integrations/stripe/connect-splits/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";
import { POST as createStripeIntent } from "@/app/api/pay/[shortCode]/stripe-intent/route";
import { POST as verifyStripePayment } from "@/app/api/pay/[shortCode]/stripe-verify/route";
import { POST as stripeTenantWebhook } from "@/app/api/webhooks/stripe/[connectionId]/route";
import { POST as createPlan } from "@/app/api/v1/subscriptions/plans/route";
import { POST as createSub } from "@/app/api/v1/subscriptions/route";
import { PATCH as patchSub } from "@/app/api/v1/subscriptions/[id]/route";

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

function buildStripeSigHeader(rawBody: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const v1 = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${ts},v1=${v1}`;
}

describe("Phase 9J — Stripe Connect Split Unit Precision", () => {
  it("validates Connected Account IDs and computes exact minor-unit application fees", () => {
    expect(() =>
      stripeConnectSplitSchema.parse({
        enabled: true,
        destinationAccountId: "invalid_acc",
        platformFeeBps: 100,
      })
    ).toThrow(/Connected Account ID/i);

    const cfg = stripeConnectSplitSchema.parse({
      enabled: true,
      destinationAccountId: "acct_1NyxCampus01",
      recipientLabel: "UK Partner School",
      platformFeeBps: 100,
    });

    const split = computeStripeConnectFeeSplit({
      grossAmountMinor: 25000,
      config: {
        ...cfg,
        destinationAccountId: "acct_1NyxCampus01",
        recipientLabel: "UK Partner School",
        updatedAt: null,
      },
    });
    expect(split.shouldSplit).toBe(true);
    expect(split.applicationFeeMinor).toBe(250);
    expect(split.destinationAmountMinor).toBe(24750);
  });
});

describe("Phase 9J — Embedded PaymentElement, Connect Splits, Webhook Settlement & Stripe Subscriptions (PostgreSQL)", () => {
  let orgId = "";
  let userId = "";
  let ownerToken = "";
  let stripeConnId = "";
  const stripeWebhookSecret = "whsec_phase9j_stripe_secret";
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const hash = await bcrypt.hash("Phase9JPass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p9j-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9J Global Owner",
        passwordHash: hash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9J Global Corp",
        slug: `p9j-org-${Date.now()}`,
        country: "US",
        currency: "USD",
        timezone: "America/New_York",
        mode: "LIVE",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.create({
      data: { organizationId: orgId, userId, role: "OWNER", status: "ACTIVE" },
    });

    ownerToken = (
      await issueMobileSession({
        userId,
        organizationId: orgId,
        deviceName: "Vitest9J",
        platform: "ios",
      })
    ).accessToken;

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "Stripe Global Connect",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        capabilities: getDefaultCapabilities("stripe") as unknown as object,
        encryptedCredentials: encryptJson({
          apiKeyId: "pk_test_phase9j_pub",
          apiSecret: "sk_test_phase9j_sec",
        }),
        webhookSecretEncrypted: encryptString(stripeWebhookSecret),
      },
    });
    stripeConnId = conn.id;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("configures Stripe Connect splits, creates embedded PaymentIntent with application_fee_amount, verifies status, and prevents replay double-count", async () => {
    const putSplitRes = await putStripeConnectSplits(
      jsonReq(
        "http://localhost/api/v1/integrations/stripe/connect-splits",
        "PUT",
        {
          enabled: true,
          destinationAccountId: "acct_1NyxCampus99",
          recipientLabel: "Partner Institute US",
          platformFeeBps: 100,
        },
        ownerToken
      )
    );
    expect(putSplitRes.status).toBe(200);

    const getSplitRes = await getStripeConnectSplits(
      jsonReq(
        "http://localhost/api/v1/integrations/stripe/connect-splits",
        "GET",
        undefined,
        ownerToken
      )
    );
    expect(getSplitRes.status).toBe(200);
    const getSplitJson = await getSplitRes.json();
    expect(getSplitJson.config.enabled).toBe(true);
    expect(getSplitJson.config.destinationAccountId).toBe("acct_1NyxCampus99");

    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Alex Morgan",
        email: `alex-${Date.now()}@nyx.dev`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-9J-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "USD",
        subtotalMinor: 50000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 50000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });
    const shortCode = generateShortCode("strp");
    await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        providerConnectionId: stripeConnId,
        invoiceId: inv.id,
        shortCode,
        provider: "stripe",
        mode: "TEST",
        title: "Global SaaS Tuition",
        amountMinor: 50000,
        currency: "USD",
        allowPartial: false,
        isSimulated: true,
      },
    });

    // GET /api/pay/[shortCode] signals stripeCheckout.available + hasPublishableKey without exposing secret
    const pubGet = await getPublicPayLink(
      jsonReq(`http://localhost/api/pay/${shortCode}`, "GET"),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(pubGet.status).toBe(200);
    const pubData = await pubGet.json();
    expect(pubData.paymentLink.stripeCheckout.available).toBe(true);
    expect(pubData.paymentLink.stripeCheckout.hasPublishableKey).toBe(true);

    let capturedPiForm = "";
    let intentStatusFromStripe = "processing";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/v1/payment_intents")) {
        capturedPiForm = String(init?.body || "");
        return new Response(
          JSON.stringify({
            id: "pi_9j_test_01",
            client_secret: "pi_9j_test_01_secret_abc",
            status: "requires_payment_method",
          }),
          { status: 200 }
        );
      }
      if (urlStr.endsWith("/v1/payment_intents/pi_9j_test_01")) {
        return new Response(
          JSON.stringify({
            id: "pi_9j_test_01",
            status: intentStatusFromStripe,
            amount: 50000,
            currency: "usd",
            created: Math.floor(Date.now() / 1000),
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected Stripe fetch URL: ${urlStr}`);
    }) as typeof fetch;

    const intentRes = await createStripeIntent(
      jsonReq(`http://localhost/api/pay/${shortCode}/stripe-intent`, "POST", {}),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(intentRes.status).toBe(200);
    const intentJson = await intentRes.json();
    expect(intentJson.paymentIntentId).toBe("pi_9j_test_01");
    expect(intentJson.publishableKey).toBe("pk_test_phase9j_pub");
    expect(intentJson.connectSplitApplied).toBe(true);
    expect(capturedPiForm).toContain("application_fee_amount=500");
    expect(capturedPiForm).toContain("transfer_data%5Bdestination%5D=acct_1NyxCampus99");

    // Verify rejects unconfirmed processing PaymentIntent
    const earlyVerifyRes = await verifyStripePayment(
      jsonReq(`http://localhost/api/pay/${shortCode}/stripe-verify`, "POST", {
        paymentIntentId: "pi_9j_test_01",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(earlyVerifyRes.status).toBe(400);

    // Confirm once Stripe reports succeeded
    intentStatusFromStripe = "succeeded";
    const okVerifyRes = await verifyStripePayment(
      jsonReq(`http://localhost/api/pay/${shortCode}/stripe-verify`, "POST", {
        paymentIntentId: "pi_9j_test_01",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(okVerifyRes.status).toBe(200);
    const okJson = await okVerifyRes.json();
    expect(okJson.verified).toBe(true);
    expect(okJson.paymentLink.status).toBe("PAID");
    expect(okJson.paymentLink.amountPaidMinor).toBe(50000);

    const updatedInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(updatedInv?.invoiceStatus).toBe("PAID");
    expect(updatedInv?.amountPaidMinor).toBe(50000);

    // Replay returns alreadyProcessed without double-counting
    const replayRes = await verifyStripePayment(
      jsonReq(`http://localhost/api/pay/${shortCode}/stripe-verify`, "POST", {
        paymentIntentId: "pi_9j_test_01",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).alreadyProcessed).toBe(true);
  });

  it("auto-settles PaymentLink & Invoice via signed Stripe checkout.session.completed webhook", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Maya Webhook",
        email: `maya-${Date.now()}@nyx.dev`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-STWH-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "USD",
        subtotalMinor: 30000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 30000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });
    const shortCode = generateShortCode("stwh");
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        providerConnectionId: stripeConnId,
        invoiceId: inv.id,
        shortCode,
        provider: "stripe",
        providerLinkId: `cs_test_wh_${Date.now()}`,
        mode: "TEST",
        title: "Stripe Hosted Link",
        amountMinor: 30000,
        currency: "USD",
        allowPartial: false,
        isSimulated: true,
      },
    });

    const body = JSON.stringify({
      id: `evt_cs_${Date.now()}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: link.providerLinkId,
          payment_intent: `pi_wh_${Date.now()}`,
          amount_total: 30000,
          currency: "usd",
          payment_status: "paid",
          created: Math.floor(Date.now() / 1000),
        },
      },
    });

    const whRes = await stripeTenantWebhook(
      new NextRequest(`http://localhost/api/webhooks/stripe/${stripeConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": buildStripeSigHeader(body, stripeWebhookSecret),
        },
        body,
      }),
      { params: Promise.resolve({ connectionId: stripeConnId }) }
    );
    expect(whRes.status).toBe(200);

    const freshLink = await prisma.paymentLink.findUnique({ where: { id: link.id } });
    expect(freshLink?.status).toBe("PAID");
    expect(freshLink?.amountPaidMinor).toBe(30000);

    const freshInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(freshInv?.invoiceStatus).toBe("PAID");
    expect(freshInv?.amountPaidMinor).toBe(30000);
  });

  it("creates Stripe recurring Price plan & subscription checkout, syncs sub ID via webhook, and cancels remotely", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Stripe Recurring Member",
        email: `sub9j-${Date.now()}@nyx.dev`,
      },
    });

    let remoteCancelled = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/v1/prices")) {
        return new Response(JSON.stringify({ id: "price_9j_monthly" }), { status: 200 });
      }
      if (urlStr.endsWith("/v1/checkout/sessions")) {
        return new Response(
          JSON.stringify({
            id: "cs_sub_9j_01",
            url: "https://checkout.stripe.com/c/pay/cs_sub_9j_01",
            status: "open",
          }),
          { status: 200 }
        );
      }
      if (urlStr.endsWith("/v1/subscriptions/sub_live_9j_01") && init?.method === "DELETE") {
        remoteCancelled = true;
        return new Response(JSON.stringify({ id: "sub_live_9j_01", status: "canceled" }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected Stripe subscription fetch URL: ${urlStr}`);
    }) as typeof fetch;

    const planRes = await createPlan(
      jsonReq(
        "http://localhost/api/v1/subscriptions/plans",
        "POST",
        {
          name: "Global Business Plan",
          amountMinor: 7900,
          currency: "USD",
          interval: "MONTHLY",
          providerConnectionId: stripeConnId,
        },
        ownerToken
      )
    );
    expect(planRes.status).toBe(201);
    const planJson = await planRes.json();
    expect(planJson.plan.provider).toBe("stripe");
    expect(planJson.plan.providerPlanId).toBe("price_9j_monthly");

    const subRes = await createSub(
      jsonReq(
        "http://localhost/api/v1/subscriptions",
        "POST",
        {
          planId: planJson.plan.id,
          customerId: cust.id,
        },
        ownerToken
      )
    );
    expect(subRes.status).toBe(201);
    const subJson = await subRes.json();
    expect(subJson.subscription.provider).toBe("stripe");
    expect(subJson.subscription.mandateType).toBe("STRIPE_RECURRING");
    expect(subJson.mandateUrl).toBe("https://checkout.stripe.com/c/pay/cs_sub_9j_01");

    // Simulate Stripe checkout.session.completed promoting session id -> real sub_live_9j_01
    const csBody = JSON.stringify({
      id: `evt_sub_cs_${Date.now()}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_sub_9j_01",
          subscription: "sub_live_9j_01",
        },
      },
    });
    const csWhRes = await stripeTenantWebhook(
      new NextRequest(`http://localhost/api/webhooks/stripe/${stripeConnId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": buildStripeSigHeader(csBody, stripeWebhookSecret),
        },
        body: csBody,
      }),
      { params: Promise.resolve({ connectionId: stripeConnId }) }
    );
    expect(csWhRes.status).toBe(200);

    const linkedSub = await prisma.subscription.findUnique({
      where: { id: subJson.subscription.id },
    });
    expect(linkedSub?.providerSubscriptionId).toBe("sub_live_9j_01");

    const cancelRes = await patchSub(
      jsonReq(
        `http://localhost/api/v1/subscriptions/${subJson.subscription.id}`,
        "PATCH",
        { action: "cancel" },
        ownerToken
      ),
      { params: Promise.resolve({ id: subJson.subscription.id }) }
    );
    expect(cancelRes.status).toBe(200);
    expect(remoteCancelled).toBe(true);
    const cancelledSub = await prisma.subscription.findUnique({
      where: { id: subJson.subscription.id },
    });
    expect(cancelledSub?.status).toBe("CANCELLED");
  });
});
