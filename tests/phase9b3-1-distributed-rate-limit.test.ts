import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  buildRateLimitKey,
  checkDistributedRateLimit,
  checkRateLimit,
  enforceRateLimitPolicy,
  rateLimitExceededResponse,
  resetLocalRateLimitStore,
  setRateLimitStoreForTests,
  UpstashRestRateLimitStore,
  type DistributedRateLimitStore,
} from "@/lib/rate-limit";
import { inspectEnvironment } from "@/lib/env";
import { POST as mobileLoginPost } from "@/app/api/v1/auth/mobile/login/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as contactPost } from "@/app/api/contact/route";
import { POST as paymentsPost } from "@/app/api/v1/payments/route";
import { POST as razorpayWebhookPost } from "@/app/api/webhooks/razorpay/route";

/**
 * Deterministic in-process mock mimicking Upstash Redis REST `/EVAL` atomic LUA semantics.
 */
function createMockUpstashFetch(options?: {
  nowFn?: () => number;
  failWithStatus?: number;
  throwNetworkError?: boolean;
}) {
  const store = new Map<string, { count: number; expiresAt: number }>();
  const nowFn = options?.nowFn ?? (() => Date.now());
  const seenAuthHeaders: string[] = [];
  const seenBodies: unknown[] = [];

  const fetchImpl: typeof fetch = async (_url, init) => {
    if (options?.throwNetworkError) {
      throw new Error("ECONNREFUSED https://secret-redis.upstash.io?token=leak_check");
    }
    if (options?.failWithStatus) {
      return new Response("Backend outage", { status: options.failWithStatus });
    }

    const headers = init?.headers as Record<string, string> | undefined;
    if (headers?.Authorization) seenAuthHeaders.push(headers.Authorization);

    const parsed = JSON.parse(String(init?.body)) as string[];
    seenBodies.push(parsed);
    const [cmd, _lua, _numKeys, keyRaw, windowMsRaw] = parsed;
    expect(cmd).toBe("EVAL");
    const key = String(keyRaw);

    const windowMs = Number(windowMsRaw);
    const now = nowFn();
    const existing = store.get(key);
    if (!existing || existing.expiresAt <= now) {
      const next = { count: 1, expiresAt: now + windowMs };
      store.set(key, next);
      return new Response(JSON.stringify({ result: [1, windowMs] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    existing.count += 1;
    const pttl = Math.max(1, existing.expiresAt - now);
    return new Response(JSON.stringify({ result: [existing.count, pttl] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  return { fetchImpl, store, seenAuthHeaders, seenBodies };
}

describe("Phase 9B.3.1 — Distributed Rate Limiting", () => {
  afterEach(() => {
    setRateLimitStoreForTests(null);
    resetLocalRateLimitStore();
    vi.restoreAllMocks();
  });

  it("handles atomic increments, concurrent bursts, expiry resets, and 429 Retry-After via Upstash REST store", async () => {
    let fakeNow = 1_700_000_000_000;
    const mock = createMockUpstashFetch({ nowFn: () => fakeNow });

    const upstashStore = new UpstashRestRateLimitStore({
      url: "https://example-redis.upstash.io",
      token: "test_token_value",
      fetchImpl: mock.fetchImpl,
    });

    // 15 concurrent requests against limit of 10 -> exactly 10 allowed, 5 rejected
    const burstResults = await Promise.all(
      Array.from({ length: 15 }, () =>
        checkDistributedRateLimit({
          policyName: "burst_test",
          scopeType: "org",
          scopeValue: "org_alpha",
          limit: 10,
          windowMs: 60_000,
          store: upstashStore,
        })
      )
    );

    const allowedCount = burstResults.filter((r) => r.allowed).length;
    const blocked = burstResults.filter((r) => !r.allowed);
    expect(allowedCount).toBe(10);
    expect(blocked).toHaveLength(5);
    expect(mock.seenAuthHeaders[0]).toBe("Bearer test_token_value");

    // Verify 429 response + Retry-After + X-RateLimit-* headers
    const deniedRes = rateLimitExceededResponse(blocked[0]!);
    expect(deniedRes.status).toBe(429);
    const retryAfter = Number(deniedRes.headers.get("Retry-After"));
    expect(Number.isInteger(retryAfter) && retryAfter >= 1).toBe(true);
    expect(deniedRes.headers.get("X-RateLimit-Limit")).toBe("10");
    expect(deniedRes.headers.get("X-RateLimit-Remaining")).toBe("0");
    const deniedJson = (await deniedRes.json()) as { error: { code: string } };
    expect(deniedJson.error.code).toBe("RATE_LIMIT_EXCEEDED");

    // Advance virtual clock past expiry window -> counter resets atomically
    fakeNow += 60_001;
    const afterExpiry = await checkDistributedRateLimit({
      policyName: "burst_test",
      scopeType: "org",
      scopeValue: "org_alpha",
      limit: 10,
      windowMs: 60_000,
      store: upstashStore,
    });
    expect(afterExpiry.allowed).toBe(true);
    expect(afterExpiry.remaining).toBe(9);
  });

  it("hashes sensitive scopes in Redis keys and isolates tenants, users, and IPs", async () => {
    const emailKey1 = buildRateLimitKey("auth_login_email", "email", "Alice@Example.com");
    const emailKey2 = buildRateLimitKey("auth_login_email", "email", "alice@example.com");
    const ipKey = buildRateLimitKey("auth_login_ip", "ip", "203.0.113.5");

    expect(emailKey1).toBe(emailKey2);
    expect(emailKey1).not.toContain("alice");
    expect(ipKey).not.toContain("203.0.113.5");
    expect(emailKey1).not.toBe(ipKey);

    const mock = createMockUpstashFetch();
    const store = new UpstashRestRateLimitStore({
      url: "https://example-redis.upstash.io",
      token: "tok",
      fetchImpl: mock.fetchImpl,
    });
    setRateLimitStoreForTests(store);

    // Exhaust tenant A quota on refunds_write_org (60/min), tenant B remains unaffected
    for (let i = 0; i < 60; i += 1) {
      const resA = await enforceRateLimitPolicy("refunds_write_org", "org_tenant_a");
      expect(resA.allowed).toBe(true);
    }
    const blockedA = await enforceRateLimitPolicy("refunds_write_org", "org_tenant_a");
    expect(blockedA.allowed).toBe(false);

    const allowedB = await enforceRateLimitPolicy("refunds_write_org", "org_tenant_b");
    expect(allowedB.allowed).toBe(true);
    expect(allowedB.remaining).toBe(59);

    // Email scope exhaustion for user 1 does not exhaust user 2 or different IP
    for (let i = 0; i < 10; i += 1) {
      expect((await enforceRateLimitPolicy("auth_login_email", "victim@corp.test")).allowed).toBe(
        true
      );
    }
    expect((await enforceRateLimitPolicy("auth_login_email", "victim@corp.test")).allowed).toBe(
      false
    );
    expect((await enforceRateLimitPolicy("auth_login_email", "other@corp.test")).allowed).toBe(
      true
    );
  });

  it("enforces distributed rate limits on auth and public API endpoints (429 + Retry-After)", async () => {
    const mock = createMockUpstashFetch();
    setRateLimitStoreForTests(
      new UpstashRestRateLimitStore({
        url: "https://example-redis.upstash.io",
        token: "tok",
        fetchImpl: mock.fetchImpl,
      })
    );

    // Exhaust auth_forgot_password_ip (limit: 5 / 15m) before DB email lookup
    for (let i = 0; i < 5; i += 1) {
      const req = new NextRequest("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.44",
        },
        body: JSON.stringify({ email: `no-user-${i}@nyx.test` }),
      });
      // Invalid email / fast validation passes, 5 allowed
      const res = await forgotPasswordPost(req);
      expect(res.status).toBe(200);
    }

    const throttledForgot = await forgotPasswordPost(
      new NextRequest("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.44",
        },
        body: JSON.stringify({ email: "sixth@nyx.test" }),
      })
    );
    expect(throttledForgot.status).toBe(429);
    expect(throttledForgot.headers.get("Retry-After")).toBeTruthy();

    // Exhaust mobile login email limit across rotating IPs (limit: 10 / 15m)
    for (let i = 0; i < 10; i += 1) {
      const res = await mobileLoginPost(
        new NextRequest("http://localhost:3000/api/v1/auth/mobile/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": `198.51.100.${10 + i}`,
          },
          body: JSON.stringify({ email: "target-mobile@nyx.test", password: "wrong-password" }),
        })
      );
      expect(res.status).toBe(401);
    }
    const blockedMobile = await mobileLoginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/mobile/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.99",
        },
        body: JSON.stringify({ email: "target-mobile@nyx.test", password: "wrong-password" }),
      })
    );
    expect(blockedMobile.status).toBe(429);
    expect(blockedMobile.headers.get("Retry-After")).toBeTruthy();
  });

  it("fails closed (503) without leaking secrets on Redis outages for sensitive endpoints, and fails open only for inbound signed webhooks", async () => {
    const failingMock = createMockUpstashFetch({ throwNetworkError: true });
    setRateLimitStoreForTests(
      new UpstashRestRateLimitStore({
        url: "https://example-redis.upstash.io",
        token: "super_secret_upstash_token",
        fetchImpl: failingMock.fetchImpl,
      })
    );

    // Public/auth sensitive endpoint fails closed with 503 and sanitized body
    const contactRes = await contactPost(
      new NextRequest("http://localhost:3000/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.77" },
        body: JSON.stringify({
          name: "Jane Doe",
          email: "jane@acme.test",
          company: "Acme Corp",
          message: "Need enterprise payment operations rollout.",
        }),
      })
    );
    expect(contactRes.status).toBe(503);
    expect(contactRes.headers.get("Retry-After")).toBeTruthy();
    const rawBody = await contactRes.text();
    expect(rawBody).toContain("SERVICE_UNAVAILABLE");
    expect(rawBody).not.toContain("upstash");
    expect(rawBody).not.toContain("super_secret_upstash_token");
    expect(rawBody).not.toContain("ECONNREFUSED");

    // Inbound signed webhook policy fails open so signature-verified webhooks proceed past Redis outage
    const inboundRl = await enforceRateLimitPolicy("webhook_inbound_ip", "203.0.113.88");
    expect(inboundRl.allowed).toBe(true);
    expect(inboundRl.backendUnavailable).toBe(true);
    expect(inboundRl.bypassedFailOpen).toBe(true);

    // Calling Razorpay webhook route proceeds past rate-limit fail-open to standard config/sig check
    const rzpRes = await razorpayWebhookPost(
      new NextRequest("http://localhost:3000/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.88" },
        body: "{}",
      })
    );
    expect([400, 503]).toContain(rzpRes.status);
    const rzpText = await rzpRes.text();
    expect(rzpText).not.toContain("upstash");
  });

  it("refuses silent in-memory fallback in production without Redis credentials and reports env issue", async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origUrl = process.env.UPSTASH_REDIS_REST_URL;
    const origToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    const origEnc = process.env.CREDENTIAL_ENCRYPTION_KEY;
    const origAuth = process.env.NEXTAUTH_SECRET;

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      process.env.CREDENTIAL_ENCRYPTION_KEY = "a".repeat(64);
      process.env.NEXTAUTH_SECRET = "b".repeat(40);

      // Must NOT silently fall back to local_memory in production
      const authRl = await enforceRateLimitPolicy("auth_login_email", "prod-check@nyx.test");
      expect(authRl.allowed).toBe(false);
      expect(authRl.backend).toBe("unavailable");
      expect(authRl.backendUnavailable).toBe(true);

      expect(() => checkRateLimit("legacy-key", 10, 60_000)).toThrow("prohibited in production");

      const health = inspectEnvironment();
      expect(health.capabilities.distributedRateLimitConfigured).toBe(false);
      expect(health.valid).toBe(false);
      expect(
        health.issues.some((msg) => msg.includes("UPSTASH_REDIS_REST_URL"))
      ).toBe(true);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
      if (origUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = origUrl;
      else delete process.env.UPSTASH_REDIS_REST_URL;
      if (origToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = origToken;
      else delete process.env.UPSTASH_REDIS_REST_TOKEN;
      if (origEnc !== undefined) process.env.CREDENTIAL_ENCRYPTION_KEY = origEnc;
      else delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      if (origAuth !== undefined) process.env.NEXTAUTH_SECRET = origAuth;
      else delete process.env.NEXTAUTH_SECRET;
    }
  });

  it("uses local development store cleanly when non-production Redis env vars are absent and prevents cross-test contamination", async () => {
    const customFailingStore: DistributedRateLimitStore = {
      backendName: "custom_test",
      async incrementWindow() {
        throw new Error("Simulated custom store failure");
      },
    };
    const resErr = await enforceRateLimitPolicy("payments_write_org", "org_1", {
      store: customFailingStore,
    });
    expect(resErr.allowed).toBe(false);
    expect(resErr.backendUnavailable).toBe(true);

    // Default local store works cleanly when custom store is unset
    const local1 = await enforceRateLimitPolicy("public_contact_ip", "127.0.0.10");
    expect(local1.allowed).toBe(true);
    expect(local1.backend).toBe("local_memory");
  });
});

describe("Phase 9B.3.1 — Tenant Rate-Limit Spoofing Defense (PostgreSQL)", () => {
  let orgAId = "";
  let orgBId = "";
  let userBId = "";
  let tokenB = "";

  beforeAll(async () => {
    const [orgA, orgB, userB] = await Promise.all([
      prisma.organization.create({
        data: {
          name: "Phase 9B31 Victim Org A",
          slug: `p9b31-a-${Date.now()}`,
          country: "US",
          currency: "USD",
        },
      }),
      prisma.organization.create({
        data: {
          name: "Phase 9B31 Actor Org B",
          slug: `p9b31-b-${Date.now()}`,
          country: "US",
          currency: "USD",
        },
      }),
      prisma.user.create({
        data: {
          name: "RateLimit Tenant B User",
          email: `p9b31-b-${Date.now()}@nyx.test`,
        },
      }),
    ]);

    orgAId = orgA.id;
    orgBId = orgB.id;
    userBId = userB.id;

    await prisma.organizationMember.create({
      data: {
        organizationId: orgBId,
        userId: userBId,
        role: "OWNER",
        status: "ACTIVE",
      },
    });

    const session = await issueMobileSession({
      userId: userBId,
      organizationId: orgBId,
      deviceName: "Vitest Device",
      platform: "ios",
    });
    tokenB = session.accessToken;
  });

  afterAll(async () => {
    setRateLimitStoreForTests(null);
    resetLocalRateLimitStore();
    if (orgAId) await prisma.organization.delete({ where: { id: orgAId } }).catch(() => {});
    if (orgBId) await prisma.organization.delete({ where: { id: orgBId } }).catch(() => {});
    if (userBId) await prisma.user.delete({ where: { id: userBId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("blocks spoofed X-Organization-Id before incrementing another tenant's rate-limit quota", async () => {
    const mock = createMockUpstashFetch();
    setRateLimitStoreForTests(
      new UpstashRestRateLimitStore({
        url: "https://example-redis.upstash.io",
        token: "tok",
        fetchImpl: mock.fetchImpl,
      })
    );

    const expectedOrgAKey = buildRateLimitKey("payments_write_org", "org", orgAId);

    // User B tries to spoof Org A via X-Organization-Id header across multiple calls
    for (let i = 0; i < 3; i += 1) {
      const res = await paymentsPost(
        new NextRequest("http://localhost:3000/api/v1/payments", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${tokenB}`,
            "x-organization-id": orgAId,
          },
          body: JSON.stringify({ amountMinor: 1000, method: "UPI" }),
        })
      );
      expect(res.status).toBe(403);
    }

    // Org A's rate-limit bucket must remain completely untouched
    expect(mock.store.has(expectedOrgAKey)).toBe(false);
  });
});
