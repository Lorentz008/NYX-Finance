import crypto from "crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getClientIpFromHeaders } from "@/lib/api-utils";
import { inspectEnvironment } from "@/lib/env";
import { encryptString } from "@/lib/security/encryption";
import { generateWebhookSecret } from "@/lib/crypto";
import { encryptWebhookSecretForStorage } from "@/lib/payment-engine/webhook-secrets";
import { runScheduledJobs } from "@/lib/jobs/scheduled-runner";
import { MockCollectionAdapter } from "@/lib/integrations/mock/adapter";
import {
  LocalStorageProvider,
  resetStorageProvider,
  setStorageProviderForTests,
} from "@/lib/storage";
import { issueMobileSession } from "@/lib/auth-mobile";
import { authOptions } from "@/lib/auth";
import { POST as razorpayConnectionWebhookPost } from "@/app/api/webhooks/razorpay/[connectionId]/route";
import { POST as stripeBillingWebhookPost } from "@/app/api/webhooks/stripe-billing/route";
import {
  setRateLimitStoreForTests,
  resetLocalRateLimitStore,
} from "@/lib/rate-limit";
import { POST as presignedAttachmentPost } from "@/app/api/v1/expenses/[id]/attachments/presigned/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { GET as cronGet } from "@/app/api/cron/process/route";

describe("Phase 9C — Trusted Proxy Client IP & Production Env Checks", () => {
  const origProxy = process.env.TRUSTED_PROXY_PROVIDER;
  const origNodeEnv = process.env.NODE_ENV;
  const origCron = process.env.CRON_SECRET;

  afterEach(() => {
    if (origProxy !== undefined) process.env.TRUSTED_PROXY_PROVIDER = origProxy;
    else delete process.env.TRUSTED_PROXY_PROVIDER;
    (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
    if (origCron !== undefined) process.env.CRON_SECRET = origCron;
    else delete process.env.CRON_SECRET;
  });

  it("extracts client IP strictly according to TRUSTED_PROXY_PROVIDER", () => {
    const spoofedHeaders = new Headers({
      "x-vercel-forwarded-for": "1.2.3.4",
      "cf-connecting-ip": "198.51.100.10",
      "x-real-ip": "203.0.113.20",
      "x-forwarded-for": "192.0.2.30, 10.0.0.1",
    });

    process.env.TRUSTED_PROXY_PROVIDER = "vercel";
    expect(getClientIpFromHeaders(spoofedHeaders)).toBe("1.2.3.4");

    process.env.TRUSTED_PROXY_PROVIDER = "cloudflare";
    expect(getClientIpFromHeaders(spoofedHeaders)).toBe("198.51.100.10");

    process.env.TRUSTED_PROXY_PROVIDER = "standard";
    expect(getClientIpFromHeaders(spoofedHeaders)).toBe("203.0.113.20");
  });

  it("requires production Redis, object storage, mobile JWT, and cron secrets cleanly in inspectEnvironment", () => {
    const snapshot = { ...process.env };
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.OBJECT_STORAGE_ENDPOINT;
      delete process.env.CRON_SECRET;
      delete process.env.MOBILE_JWT_SECRET;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      process.env.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
      process.env.NEXTAUTH_SECRET = "b".repeat(40);
      process.env.DATABASE_URL = "postgresql://postgres:pass@localhost:5432/nyx";

      const unhealthy = inspectEnvironment();
      expect(unhealthy.valid).toBe(false);
      expect(unhealthy.capabilities.cronConfigured).toBe(false);
      expect(unhealthy.capabilities.objectStorageConfigured).toBe(false);
      expect(unhealthy.issues.some((i) => i.includes("CRON_SECRET"))).toBe(true);
      expect(unhealthy.issues.some((i) => i.includes("OBJECT_STORAGE_ENDPOINT"))).toBe(true);
      expect(unhealthy.issues.some((i) => i.includes("MOBILE_JWT_SECRET"))).toBe(true);

      process.env.MOBILE_JWT_SECRET = "m".repeat(40);
      process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
      process.env.UPSTASH_REDIS_REST_TOKEN = "token_123456";
      process.env.OBJECT_STORAGE_ENDPOINT = "https://acct.r2.cloudflarestorage.com";
      process.env.OBJECT_STORAGE_BUCKET = "nyx-receipts";
      process.env.OBJECT_STORAGE_ACCESS_KEY = "ak_test";
      process.env.OBJECT_STORAGE_SECRET_KEY = "sk_test";
      process.env.CRON_SECRET = "cron_secret_16_chars";

      const healthy = inspectEnvironment();
      expect(healthy.valid).toBe(true);
      expect(healthy.capabilities.cronConfigured).toBe(true);
      expect(healthy.capabilities.objectStorageConfigured).toBe(true);
      expect(healthy.capabilities.distributedRateLimitConfigured).toBe(true);
    } finally {
      process.env = snapshot;
    }
  });
});

describe("Phase 9C — Inbound Webhook Hardening, Scheduled Cron & Storage Safety (PostgreSQL)", () => {
  let orgId = "";
  let connectionId = "";
  let rzpWebhookSecret = "";

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: {
        name: "Phase 9C Launch Org",
        slug: `p9c-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    orgId = org.id;

    rzpWebhookSecret = "whsec_p9c_rzp_secret";
    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "RAZORPAY",
        displayName: "P9C Razorpay Live-Style",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        encryptedCredentials: encryptString(JSON.stringify({ apiKeyId: "rzp_t", apiKeySecret: "sec" })),
        webhookSecretEncrypted: encryptString(rzpWebhookSecret),
        capabilities: { supportsPaymentsSync: true, supportsPayoutFetch: true },
      },
    });
    connectionId = conn.id;
  });

  afterEach(() => {
    resetStorageProvider();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("rejects oversized inbound webhooks with HTTP 413 before hashing/parsing", async () => {
    const hugeBody = "x".repeat(1024 * 1024 + 64);
    const req = new NextRequest(`http://localhost:3000/api/webhooks/razorpay/${connectionId}`, {
      method: "POST",
      headers: {
        "x-razorpay-signature": "dummy_sig",
        "content-type": "application/json",
      },
      body: hugeBody,
    });

    const res = await razorpayConnectionWebhookPost(req, {
      params: Promise.resolve({ connectionId }),
    });
    expect(res.status).toBe(413);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe("PAYLOAD_TOO_LARGE");

    const billingReq = new NextRequest("http://localhost:3000/api/webhooks/stripe-billing", {
      method: "POST",
      headers: {
        "content-length": String(2 * 1024 * 1024),
        "stripe-signature": "t=1,v1=abc",
      },
      body: "{}",
    });
    const origBillingSecret = process.env.STRIPE_BILLING_WEBHOOK_SECRET;
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = "whsec_billing_test";
    try {
      const billingRes = await stripeBillingWebhookPost(billingReq);
      expect(billingRes.status).toBe(413);
    } finally {
      if (origBillingSecret !== undefined) {
        process.env.STRIPE_BILLING_WEBHOOK_SECRET = origBillingSecret;
      } else {
        delete process.env.STRIPE_BILLING_WEBHOOK_SECRET;
      }
    }
  });

  it("handles concurrent duplicate inbound webhook deliveries cleanly without returning HTTP 500", async () => {
    const payload = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: `pay_p9c_${Date.now()}`,
            order_id: `ord_p9c_${Date.now()}`,
            amount: 4200,
            fee: 100,
            tax: 18,
            currency: "INR",
            status: "captured",
            method: "upi",
          },
        },
      },
    });
    const signature = crypto
      .createHmac("sha256", rzpWebhookSecret)
      .update(payload, "utf8")
      .digest("hex");
    const eventIdHeader = `evt_race_${Date.now()}`;

    const makeReq = () =>
      razorpayConnectionWebhookPost(
        new NextRequest(`http://localhost:3000/api/webhooks/razorpay/${connectionId}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-razorpay-signature": signature,
            "x-razorpay-event-id": eventIdHeader,
          },
          body: payload,
        }),
        { params: Promise.resolve({ connectionId }) }
      );

    const [res1, res2] = await Promise.all([makeReq(), makeReq()]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const events = await prisma.incomingProviderEvent.findMany({
      where: {
        organizationId: orgId,
        externalEventId: `${connectionId}:${eventIdHeader}`,
      },
    });
    expect(events).toHaveLength(1);
  });

  it("executes scheduled webhook retries, incremental provider syncs, auto-reconciliation, and cron auth securely", async () => {
    // 1. Cron endpoint requires configured CRON_SECRET and valid Bearer token
    const origCron = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      const unconfigured = await cronGet(new NextRequest("http://localhost:3000/api/cron/process"));
      expect(unconfigured.status).toBe(503);

      process.env.CRON_SECRET = "cron_secret_launch_verified";
      const unauthorized = await cronGet(
        new NextRequest("http://localhost:3000/api/cron/process", {
          headers: { authorization: "Bearer wrong_token" },
        })
      );
      expect(unauthorized.status).toBe(401);
    } finally {
      if (origCron !== undefined) process.env.CRON_SECRET = origCron;
      else delete process.env.CRON_SECRET;
    }

    // 2. Create due failed WebhookEvent ready for retry
    const whSec = generateWebhookSecret();
    const whEnc = encryptWebhookSecretForStorage(whSec.rawSecret);
    const wh = await prisma.webhook.create({
      data: {
        organizationId: orgId,
        url: "https://hooks.cron-test.example/events",
        events: ["payment.captured"],
        secretPreview: whSec.secretPreview,
        signingSecret: whEnc.signingSecret,
        signingSecretEncrypted: whEnc.signingSecretEncrypted,
        active: true,
        maxRetries: 3,
      },
    });
    const failedEvent = await prisma.webhookEvent.create({
      data: {
        organizationId: orgId,
        webhookId: wh.id,
        eventType: "payment.captured",
        payload: { id: "evt_retry_1", data: { amountMinor: 2500 } },
        signature: "t=1,v1=stale",
        deliveryStatus: "FAILED",
        httpStatus: 500,
        attempts: 1,
        nextRetryAt: new Date(Date.now() - 60_000),
      },
    });

    // Reset lastSyncAttemptAt so stale connection is eligible
    await prisma.providerConnection.update({
      where: { id: connectionId },
      data: { lastSyncAttemptAt: null },
    });

    class CronTestAdapter extends MockCollectionAdapter {
      override readonly capabilities = {
        ...new MockCollectionAdapter().capabilities,
        supportsPayoutFetch: true,
      };
    }
    const mockSyncAdapter = new CronTestAdapter();
    const payoutRef = `po_cron_${Date.now()}`;
    mockSyncAdapter.fetchPayments = async () => ({
      items: [
        {
          externalTransactionId: `tx_cron_${Date.now()}`,
          externalPaymentId: `pay_cron_${Date.now()}`,
          externalPayoutRef: payoutRef,
          paymentMethod: "CARD",
          grossAmountMinor: 10000,
          feeMinor: 200,
          taxMinor: 0,
          netAmountMinor: 9800,
          currency: "USD",
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          isSimulated: true,
          rawData: { source: "cron_test" },
        },
      ],
      nextCursor: null,
    });
    mockSyncAdapter.fetchPayouts = async () => ({
      items: [
        {
          externalPayoutId: payoutRef,
          grossAmountMinor: 10000,
          feeMinor: 200,
          taxMinor: 0,
          refundDeductionMinor: 0,
          adjustmentMinor: 0,
          netAmountMinor: 9800,
          currency: "USD",
          payoutStatus: "PROCESSED",
          settlementStage: "SETTLEMENT_COMPLETED",
          initiatedAt: new Date(),
          isSimulated: true,
          rawData: { source: "cron_test" },
        },
      ],
      nextCursor: null,
    });

    const summary = await runScheduledJobs({
      organizationId: orgId,
      deliverWebhook: async () => ({
        deliveryStatus: "DELIVERED",
        httpStatus: 200,
        responseBody: '{"ok":true}',
      }),
      adapterFactory: () => mockSyncAdapter,
    });

    expect(summary.webhookRetries.claimed).toBe(1);
    expect(summary.webhookRetries.delivered).toBe(1);
    expect(summary.providerSyncs.claimed).toBe(1);
    expect(summary.providerSyncs.succeeded).toBe(1);
    expect(summary.providerSyncs.recordsSynced).toBe(2);
    expect(summary.reconciliationRuns.organizationsProcessed).toBe(1);

    const refreshedEvent = await prisma.webhookEvent.findUniqueOrThrow({
      where: { id: failedEvent.id },
    });
    expect(refreshedEvent.deliveryStatus).toBe("DELIVERED");
    expect(refreshedEvent.attempts).toBe(2);
    expect(refreshedEvent.nextRetryAt).toBeNull();

    // Immediate rerun is prevented by cooldown lease (duplicate job prevention)
    const secondRun = await runScheduledJobs({
      organizationId: orgId,
      deliverWebhook: async () => ({
        deliveryStatus: "DELIVERED",
        httpStatus: 200,
        responseBody: '{"ok":true}',
      }),
      adapterFactory: () => new MockCollectionAdapter(),
    });
    expect(secondRun.webhookRetries.claimed).toBe(0);
    expect(secondRun.providerSyncs.claimed).toBe(0);
  });

  it("does not leave orphan attachment records when storage provider lacks presigned upload support", async () => {
    const baseLocal = new LocalStorageProvider();
    setStorageProviderForTests({
      name: baseLocal.name,
      upload: baseLocal.upload.bind(baseLocal),
      download: baseLocal.download.bind(baseLocal),
      delete: baseLocal.delete.bind(baseLocal),
      healthCheck: baseLocal.healthCheck.bind(baseLocal),
    });

    const owner = await prisma.user.create({
      data: { name: "P9C Presign Owner", email: `p9c-owner-${Date.now()}@nyx.test` },
    });
    await prisma.organizationMember.create({
      data: { organizationId: orgId, userId: owner.id, role: "OWNER", status: "ACTIVE" },
    });
    const session = await issueMobileSession({
      userId: owner.id,
      organizationId: orgId,
      deviceName: "Vitest",
      platform: "ios",
    });

    const expense = await prisma.expense.create({
      data: {
        organizationId: orgId,
        vendor: "Cloud Provider",
        category: "SOFTWARE",
        amountMinor: 1500,
        currency: "USD",
        expenseDate: new Date(),
        paymentMethod: "CARD",
      },
    });

    try {
      const req = new NextRequest(
        `http://localhost:3000/api/v1/expenses/${expense.id}/attachments/presigned`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${session.accessToken}`,
          },
          body: JSON.stringify({
            mimeType: "application/pdf",
            fileSize: 1024,
            fileName: "invoice.pdf",
          }),
        }
      );

      const res = await presignedAttachmentPost(req, {
        params: Promise.resolve({ id: expense.id }),
      });
      expect(res.status).toBe(501);

      const attachmentCount = await prisma.expenseAttachment.count({
        where: { expenseId: expense.id },
      });
      expect(attachmentCount).toBe(0);
    } finally {
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => {});
    }
  });

  it("provisions non-demo brand workspaces by default in production when NEXT_PUBLIC_DEMO_MODE is false", async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origDemo = process.env.NEXT_PUBLIC_DEMO_MODE;
    const testEmail = `brand-${Date.now()}@acme.test`;
    let createdOrgId = "";
    let createdUserId = "";

    const prodEmail = `prod-brand-${Date.now()}@acme.test`;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      process.env.NEXT_PUBLIC_DEMO_MODE = "false";
      setRateLimitStoreForTests({
        backendName: "custom_test",
        async incrementWindow() {
          return { count: 1, ttlMs: 60_000 };
        },
      });

      const res = await registerPost(
        new NextRequest("http://localhost:3000/api/auth/register", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": "198.51.100.201",
          },
          body: JSON.stringify({
            name: "Real Brand Owner",
            email: prodEmail,
            password: "StrongPassword123!",
            organizationName: "Acme Global Ltd",
            provisionDemo: true,
          }),
        })
      );

      expect(res.status).toBe(201);
      const prodJson = (await res.json()) as {
        user: { id: string };
        organization: { id: string; isDemo: boolean };
      };
      expect(prodJson.organization.isDemo).toBe(false);
      await prisma.organization.delete({ where: { id: prodJson.organization.id } }).catch(() => {});
      await prisma.user.delete({ where: { id: prodJson.user.id } }).catch(() => {});
    } finally {
      setRateLimitStoreForTests(null);
      resetLocalRateLimitStore();
      (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
      if (origDemo !== undefined) process.env.NEXT_PUBLIC_DEMO_MODE = origDemo;
      else delete process.env.NEXT_PUBLIC_DEMO_MODE;
    }

    // Non-production with NEXT_PUBLIC_DEMO_MODE=false defaults provisionDemo to false
    const origDemo2 = process.env.NEXT_PUBLIC_DEMO_MODE;
    try {
      process.env.NEXT_PUBLIC_DEMO_MODE = "false";
      const res2 = await registerPost(
        new NextRequest("http://localhost:3000/api/auth/register", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": "198.51.100.202",
          },
          body: JSON.stringify({
            name: "Real Brand Owner",
            email: testEmail,
            password: "StrongPassword123!",
            organizationName: "Acme Global Ltd",
          }),
        })
      );
      expect(res2.status).toBe(201);
      const json = (await res2.json()) as {
        user: { id: string };
        organization: { id: string; isDemo: boolean };
      };
      createdUserId = json.user.id;
      createdOrgId = json.organization.id;
      expect(json.organization.isDemo).toBe(false);
    } finally {
      if (origDemo2 !== undefined) process.env.NEXT_PUBLIC_DEMO_MODE = origDemo2;
      else delete process.env.NEXT_PUBLIC_DEMO_MODE;
      if (createdOrgId) {
        await prisma.organization.delete({ where: { id: createdOrgId } }).catch(() => {});
      }
      if (createdUserId) {
        await prisma.user.delete({ where: { id: createdUserId } }).catch(() => {});
      }
    }
  });

  it("provisions a clean non-demo workspace on first Google sign-in and rejects unverified Google emails", async () => {
    const signInCallback = authOptions.callbacks?.signIn;
    expect(signInCallback).toBeDefined();

    const unverifiedRes = await signInCallback!({
      user: { id: "g1", email: "unverified@google.test", name: "Unverified" },
      account: { provider: "google", type: "oauth", providerAccountId: "g1" },
      profile: { email_verified: false } as never,
    });
    expect(unverifiedRes).toBe(false);

    const gEmail = `google-brand-${Date.now()}@acme.test`;
    let gUserId = "";
    let gOrgId = "";

    try {
      const ok1 = await signInCallback!({
        user: { id: "g2", email: gEmail, name: "Maya Patel" },
        account: { provider: "google", type: "oauth", providerAccountId: "g2" },
        profile: { email_verified: true } as never,
      });
      expect(ok1).toBe(true);

      const createdUser = await prisma.user.findUniqueOrThrow({
        where: { email: gEmail },
        include: { memberships: { include: { organization: true } } },
      });
      gUserId = createdUser.id;
      expect(createdUser.emailVerified).not.toBeNull();
      expect(createdUser.memberships).toHaveLength(1);
      gOrgId = createdUser.memberships[0]!.organizationId;
      expect(createdUser.activeOrganizationId).toBe(gOrgId);
      expect(createdUser.memberships[0]!.role).toBe("OWNER");
      expect(createdUser.memberships[0]!.organization.isDemo).toBe(false);

      // Repeat sign-in does not create a duplicate workspace
      const ok2 = await signInCallback!({
        user: { id: "g2", email: gEmail, name: "Maya Patel" },
        account: { provider: "google", type: "oauth", providerAccountId: "g2" },
        profile: { email_verified: true } as never,
      });
      expect(ok2).toBe(true);

      const membershipsAfter = await prisma.organizationMember.count({
        where: { userId: gUserId },
      });
      expect(membershipsAfter).toBe(1);
    } finally {
      if (gOrgId) await prisma.organization.delete({ where: { id: gOrgId } }).catch(() => {});
      if (gUserId) await prisma.user.delete({ where: { id: gUserId } }).catch(() => {});
    }
  });
});
