import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { StripeCollectionAdapter } from "@/lib/integrations/stripe/adapter";
import { RazorpayCollectionAdapter } from "@/lib/integrations/razorpay/adapter";
import { encryptJson } from "@/lib/security/encryption";
import { POST as integrationsPost } from "@/app/api/v1/integrations/route";
import { POST as verifyIntegrationPost } from "@/app/api/v1/integrations/[id]/verify/route";
import { GET as stripeOauthStartGet } from "@/app/api/v1/integrations/stripe/oauth/start/route";
import {
  PATCH as orgPatch,
  DELETE as orgDelete,
} from "@/app/api/organizations/route";
import { GET as orgExportGet } from "@/app/api/organizations/export/route";
import { POST as contactPost } from "@/app/api/contact/route";

describe("Phase 9E — Provider Credential Verification & Prefix Hygiene", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("verifies Stripe standard and restricted keys cleanly", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            id: "acct_12345",
            country: "us",
            default_currency: "usd",
            business_profile: { name: "Acme SaaS" },
          }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: { message: "No account permission" } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ object: "balance", available: [] }),
      });

    vi.stubGlobal("fetch", fetchMock);

    const std = new StripeCollectionAdapter({ secretKey: "sk_test_std" });
    const res1 = await std.verifyCredentials();
    expect(res1.valid).toBe(true);
    expect(res1.accountId).toBe("acct_12345");
    expect(res1.country).toBe("US");
    expect(res1.defaultCurrency).toBe("USD");

    const rk = new StripeCollectionAdapter({ secretKey: "rk_test_restricted" });
    const res2 = await rk.verifyCredentials();
    expect(res2.valid).toBe(true);
  });

  it("verifies Razorpay keys and rejects invalid credentials", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ entity: "collection", count: 0 }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: async () =>
          JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const rzpOk = new RazorpayCollectionAdapter({ keyId: "rzp_test_ok", keySecret: "sec" });
    expect((await rzpOk.verifyCredentials()).valid).toBe(true);

    const rzpBad = new RazorpayCollectionAdapter({ keyId: "rzp_test_bad", keySecret: "wrong" });
    const failRes = await rzpBad.verifyCredentials();
    expect(failRes.valid).toBe(false);
    expect(failRes.error).toContain("Authentication failed");
  });
});

describe("Phase 9E — Tenant Integration Verification, Stripe OAuth, GDPR Export & Workspace Deletion (PostgreSQL)", () => {
  let orgId = "";
  let userId = "";
  let viewerId = "";
  let ownerToken = "";
  let viewerToken = "";
  let stripeConnId = "";
  const orgSlug = `p9e-org-${Date.now()}`;

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Phase9EPass123!", 4);
    const owner = await prisma.user.create({
      data: {
        email: `p9e-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9E Owner",
        passwordHash,
      },
    });
    const viewer = await prisma.user.create({
      data: {
        email: `p9e-viewer-${Date.now()}@nyx.dev`,
        name: "Phase 9E Viewer",
        passwordHash,
      },
    });
    userId = owner.id;
    viewerId = viewer.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9E Governance Corp",
        slug: orgSlug,
        country: "US",
        currency: "USD",
        timezone: "America/New_York",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.createMany({
      data: [
        { organizationId: orgId, userId, role: "OWNER", status: "ACTIVE" },
        { organizationId: orgId, userId: viewerId, role: "VIEWER", status: "ACTIVE" },
      ],
    });

    ownerToken = (
      await issueMobileSession({
        userId,
        organizationId: orgId,
        deviceName: "VitestOwner",
        platform: "ios",
      })
    ).accessToken;

    viewerToken = (
      await issueMobileSession({
        userId: viewerId,
        organizationId: orgId,
        deviceName: "VitestViewer",
        platform: "ios",
      })
    ).accessToken;

    await prisma.apiKey.create({
      data: {
        organizationId: orgId,
        name: "Test Key",
        keyPrefix: "nyx_test_p9e",
        keyHash: crypto.createHash("sha256").update(`nyx_test_p9e_${Date.now()}`).digest("hex"),
        mode: "TEST",
      },
    });

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "P9E Stripe",
        mode: "TEST",
        connectionStatus: "PENDING",
        encryptedCredentials: encryptJson({ apiSecret: "sk_test_fake_123" }),
        capabilities: { supportsPaymentsSync: true, supportsPayoutFetch: true },
      },
    });
    stripeConnId = conn.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    if (viewerId) await prisma.user.delete({ where: { id: viewerId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("blocks TEST keys in LIVE mode and updates connection state via /verify endpoint", async () => {
    const mismatchReq = new NextRequest("http://localhost:3000/api/v1/integrations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        provider: "STRIPE",
        displayName: "Bad Mode Stripe",
        mode: "LIVE",
        credentials: { apiSecret: "sk_test_wrong_mode" },
      }),
    });
    const mismatchRes = await integrationsPost(mismatchReq);
    expect(mismatchRes.status).toBe(400);
    const mismatchJson = (await mismatchRes.json()) as { error: { code: string } };
    expect(mismatchJson.error.code).toBe("KEY_MODE_MISMATCH");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            id: "acct_verified_9e",
            country: "us",
            default_currency: "usd",
          }),
      })
    );

    const verifyReq = new NextRequest(
      `http://localhost:3000/api/v1/integrations/${stripeConnId}/verify`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${ownerToken}` },
      }
    );
    const verifyRes = await verifyIntegrationPost(verifyReq, {
      params: Promise.resolve({ id: stripeConnId }),
    });
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      verified: boolean;
      accountId: string;
      connectionStatus: string;
    };
    expect(verifyJson.verified).toBe(true);
    expect(verifyJson.accountId).toBe("acct_verified_9e");
    expect(verifyJson.connectionStatus).toBe("CONNECTED");
  });

  it("handles Stripe OAuth Connect start safely whether configured or unconfigured", async () => {
    const origClientId = process.env.STRIPE_CLIENT_ID;
    const origSecret = process.env.NEXTAUTH_SECRET;
    try {
      delete process.env.STRIPE_CLIENT_ID;
      const missingRes = await stripeOauthStartGet(
        new NextRequest("http://localhost:3000/api/v1/integrations/stripe/oauth/start", {
          headers: { authorization: `Bearer ${ownerToken}` },
        })
      );
      expect(missingRes.status).toBe(501);

      process.env.STRIPE_CLIENT_ID = "ca_test_nyx_client";
      process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "super-secret-nextauth-signing-key-123";
      const okRes = await stripeOauthStartGet(
        new NextRequest("http://localhost:3000/api/v1/integrations/stripe/oauth/start", {
          headers: { authorization: `Bearer ${ownerToken}` },
        })
      );
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { authorizeUrl: string };
      expect(okJson.authorizeUrl).toContain("https://connect.stripe.com/oauth/authorize");
      expect(okJson.authorizeUrl).toContain("ca_test_nyx_client");
    } finally {
      if (origClientId !== undefined) process.env.STRIPE_CLIENT_ID = origClientId;
      else delete process.env.STRIPE_CLIENT_ID;
      if (origSecret !== undefined) process.env.NEXTAUTH_SECRET = origSecret;
      else delete process.env.NEXTAUTH_SECRET;
    }
  });

  it("accepts global currencies in PATCH /api/organizations and blocks non-owner JSON export", async () => {
    const patchReq = new NextRequest("http://localhost:3000/api/organizations", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ currency: "JPY", country: "JP", timezone: "Asia/Tokyo" }),
    });
    const patchRes = await orgPatch(patchReq);
    expect(patchRes.status).toBe(200);

    const viewerExportRes = await orgExportGet(
      new NextRequest("http://localhost:3000/api/organizations/export", {
        headers: { authorization: `Bearer ${viewerToken}` },
      })
    );
    expect(viewerExportRes.status).toBe(403);

    const ownerExportRes = await orgExportGet(
      new NextRequest("http://localhost:3000/api/organizations/export", {
        headers: { authorization: `Bearer ${ownerToken}` },
      })
    );
    expect(ownerExportRes.status).toBe(200);
    const exportedText = await ownerExportRes.text();
    expect(exportedText).not.toContain("sk_test_fake_123");
    const parsed = JSON.parse(exportedText) as {
      organization: { currency: string; slug: string };
      providerConnections: Array<{ id: string }>;
    };
    expect(parsed.organization.currency).toBe("JPY");
    expect(parsed.providerConnections.length).toBeGreaterThanOrEqual(1);
  });

  it("accepts public contact submissions cleanly", async () => {
    const res = await contactPost(
      new NextRequest("http://localhost:3000/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Jordan Taylor",
          email: "jordan@acme.example",
          company: "Acme Corp",
          monthlyVolume: "$100k – $1M / mo",
          message: "Looking to reconcile Stripe and Razorpay payouts globally.",
        }),
      })
    );
    expect(res.status).toBe(201);
  });

  it("requires exact slug & Owner role to delete workspace, scrubbing secrets and revoking keys", async () => {
    // Viewer cannot delete
    const viewerDel = await orgDelete(
      new NextRequest("http://localhost:3000/api/organizations", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({ confirmSlug: orgSlug }),
      })
    );
    expect(viewerDel.status).toBe(403);

    // Wrong slug rejected
    const badSlugDel = await orgDelete(
      new NextRequest("http://localhost:3000/api/organizations", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ confirmSlug: "wrong-slug" }),
      })
    );
    expect(badSlugDel.status).toBe(400);

    // Valid Owner delete wipes credentials, revokes API keys, sets deletedAt
    const okDel = await orgDelete(
      new NextRequest("http://localhost:3000/api/organizations", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ confirmSlug: orgSlug }),
      })
    );
    expect(okDel.status).toBe(200);

    const deletedOrg = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(deletedOrg.deletedAt).not.toBeNull();

    const wipedConn = await prisma.providerConnection.findUniqueOrThrow({
      where: { id: stripeConnId },
    });
    expect(wipedConn.connectionStatus).toBe("DISCONNECTED");
    expect(wipedConn.encryptedCredentials).toBeNull();

    const activeKeys = await prisma.apiKey.count({
      where: { organizationId: orgId, revokedAt: null },
    });
    expect(activeKeys).toBe(0);

    // Token access is immediately denied after deletion
    const afterExport = await orgExportGet(
      new NextRequest("http://localhost:3000/api/organizations/export", {
        headers: { authorization: `Bearer ${ownerToken}` },
      })
    );
    expect(afterExport.status).toBe(401);
  });
});
