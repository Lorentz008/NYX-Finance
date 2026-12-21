import crypto from "crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { generateApiKey, generateShortCode, generateWebhookSecret, sha256Hex } from "@/lib/crypto";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import {
  createOrderAndPayment,
  cancelPaymentById,
  createRefundForPayment,
  createSimulatedSettlement,
} from "@/lib/payment-engine/service";
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from "@/lib/payment-engine/razorpay-provider";
import { dispatchWebhookEvent, redeliverWebhookEvent } from "@/lib/payment-engine/webhooks";
import { inspectEnvironment } from "@/lib/env";

let orgId: string;
let userId: string;
let testEmail: string;

beforeAll(async () => {
  testEmail = `vitest-wf-${Date.now()}@nyx.test`;
  const hash = await bcrypt.hash("TestPass2026!", 10);
  const user = await prisma.user.create({
    data: {
      name: "Workflow Test User",
      email: testEmail,
      passwordHash: hash,
    },
  });
  userId = user.id;

  const org = await prisma.organization.create({
    data: {
      name: "Workflow Test Org",
      slug: `wf-org-${Date.now()}`,
      mode: "TEST",
      isDemo: true,
      members: {
        create: {
          userId: user.id,
          role: "OWNER",
          status: "ACTIVE",
        },
      },
    },
  });
  orgId = org.id;
});

afterAll(async () => {
  if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await prisma.verificationToken.deleteMany({ where: { email: testEmail } }).catch(() => {});
  await prisma.$disconnect();
});

describe("Extended Production Workflows (Auth, Payment Cancel, Razorpay HMAC, Webhooks, Idempotency)", () => {
  it("validates environment inspection without throwing", () => {
    const health = inspectEnvironment();
    expect(typeof health.valid).toBe("boolean");
    expect(health.capabilities).toHaveProperty("liveRazorpayConfigured");
  });

  it("creates and validates hashed VerificationToken for email verification & password reset", async () => {
    const raw = crypto.randomBytes(24).toString("hex");
    const tokenHash = sha256Hex(raw);
    const created = await prisma.verificationToken.create({
      data: {
        email: testEmail,
        tokenHash,
        type: "EMAIL_VERIFY",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    expect(created.tokenHash).toBe(tokenHash);
    expect(created.usedAt).toBeNull();

    const found = await prisma.verificationToken.findUnique({ where: { tokenHash } });
    expect(found?.email).toBe(testEmail);
  });

  it("enforces idempotency replay and payload conflict detection", async () => {
    const key = `idem_${Date.now()}`;
    const body = { amountMinor: 15000, currency: "INR" };

    const first = await checkIdempotency({
      organizationId: orgId,
      key,
      method: "POST",
      path: "/api/v1/orders",
      body,
    });
    expect(first).toBeNull();

    await saveIdempotency({
      organizationId: orgId,
      key,
      method: "POST",
      path: "/api/v1/orders",
      body,
      statusCode: 201,
      responseBody: { order: { id: "ord_1" } },
    });

    const replay = await checkIdempotency({
      organizationId: orgId,
      key,
      method: "POST",
      path: "/api/v1/orders",
      body,
    });
    expect(replay).not.toBeNull();
    expect(replay?.status).toBe(201);

    await expect(
      checkIdempotency({
        organizationId: orgId,
        key,
        method: "POST",
        path: "/api/v1/orders",
        body: { amountMinor: 99999, currency: "INR" },
      })
    ).rejects.toThrow("Idempotency-Key was already used");
  });

  it("supports cancelling authorized payments and blocks cancelling captured payments", async () => {
    const { payment: authPay } = await createOrderAndPayment({
      organizationId: orgId,
      mode: "TEST",
      amountMinor: 40000,
      currency: "INR",
      method: "CARD_CREDIT",
      simulateOutcome: "authorized",
    });

    const cancelled = await cancelPaymentById({
      organizationId: orgId,
      paymentId: authPay.id,
      mode: "TEST",
      reason: "Customer aborted order",
    });
    expect(cancelled.status).toBe("CANCELLED");

    const { payment: capPay } = await createOrderAndPayment({
      organizationId: orgId,
      mode: "TEST",
      amountMinor: 60000,
      currency: "INR",
      method: "UPI",
      simulateOutcome: "captured",
    });

    await expect(
      cancelPaymentById({
        organizationId: orgId,
        paymentId: capPay.id,
        mode: "TEST",
      })
    ).rejects.toThrow("Only CREATED, PENDING, or AUTHORIZED payments can be cancelled");
  });

  it("deducts partial refunds accurately from settlement net amount", async () => {
    const { payment } = await createOrderAndPayment({
      organizationId: orgId,
      mode: "TEST",
      amountMinor: 100000,
      currency: "INR",
      method: "CARD_DEBIT",
      simulateOutcome: "captured",
    });

    await createRefundForPayment({
      organizationId: orgId,
      paymentId: payment.id,
      mode: "TEST",
      amountMinor: 25000,
      reason: "Partial refund before settlement",
    });

    const settlement = await createSimulatedSettlement({ organizationId: orgId });
    expect(settlement.refundDeductionsMinor).toBeGreaterThanOrEqual(25000);
    expect(settlement.netMinor).toBe(
      settlement.grossMinor -
        settlement.feeMinor -
        settlement.taxMinor -
        settlement.refundDeductionsMinor
    );
  });

  it("verifies Razorpay checkout and webhook HMAC-SHA256 signatures accurately", () => {
    const secret = "rzp_test_secret_123456";
    const orderId = "order_Rzp123";
    const paymentId = "pay_Rzp456";
    const checkoutSig = crypto
      .createHmac("sha256", secret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    expect(
      verifyRazorpayCheckoutSignature({
        orderId,
        paymentId,
        signature: checkoutSig,
        keySecret: secret,
      })
    ).toBe(true);
    expect(
      verifyRazorpayCheckoutSignature({
        orderId,
        paymentId,
        signature: "bad_sig_0000000000000000000000000000000000000000000000000000000000",
        keySecret: secret,
      })
    ).toBe(false);

    const webhookBody = JSON.stringify({ event: "payment.captured" });
    const whSecret = "rzp_wh_secret_789";
    const whSig = crypto.createHmac("sha256", whSecret).update(webhookBody).digest("hex");
    expect(
      verifyRazorpayWebhookSignature({
        rawBody: webhookBody,
        signatureHeader: whSig,
        webhookSecret: whSecret,
      })
    ).toBe(true);
  });

  it("supports webhook deduplication, redelivery, and API key lookup by hash", async () => {
    const whSec = generateWebhookSecret();
    const webhook = await prisma.webhook.create({
      data: {
        organizationId: orgId,
        url: "https://example.com/nyx-webhook-test",
        events: ["payment.captured"],
        secretPreview: whSec.secretPreview,
        signingSecret: whSec.rawSecret,
        active: true,
        maxRetries: 3,
      },
    });

    const extId = `ext_${Date.now()}`;
    const first = await dispatchWebhookEvent({
      organizationId: orgId,
      eventType: "payment.captured",
      externalEventId: extId,
      payload: { test: true },
    });
    expect(first.length).toBe(1);

    // Duplicate dispatch with same externalEventId returns existing record instead of creating a duplicate
    const second = await dispatchWebhookEvent({
      organizationId: orgId,
      eventType: "payment.captured",
      externalEventId: extId,
      payload: { test: true },
    });
    expect(second[0]?.id).toBe(first[0]?.id);

    // Redelivery increments attempts
    const redelivered = await redeliverWebhookEvent({
      organizationId: orgId,
      eventId: first[0]!.id,
    });
    expect(redelivered.attempts).toBe(2);

    // API key hash authentication check
    const keyGen = generateApiKey("TEST");
    const apiKey = await prisma.apiKey.create({
      data: {
        organizationId: orgId,
        createdById: userId,
        name: "Vitest Key",
        keyPrefix: keyGen.keyPrefix,
        keyHash: keyGen.keyHash,
        mode: "TEST",
        scopes: ["payments:read"],
      },
    });
    const foundKey = await prisma.apiKey.findUnique({
      where: { keyHash: sha256Hex(keyGen.rawKey) },
    });
    expect(foundKey?.id).toBe(apiKey.id);

    // Payment link lookup check
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        shortCode: generateShortCode("test"),
        title: "Vitest Link",
        amountMinor: 50000,
      },
    });
    expect(link.status).toBe("ACTIVE");
    void webhook;
  });
});
