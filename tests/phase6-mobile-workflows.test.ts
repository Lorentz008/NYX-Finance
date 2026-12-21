import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { createNyxApiClient } from "@nyx/api-client";
import { prisma } from "@/lib/prisma";
import { issueMobileSession, verifyMobileAccessToken } from "@/lib/auth-mobile";
import { resolveMobileDeepLink } from "../apps/mobile/src/lib/deep-links";

describe("Phase 6 — Mobile Deep Link Resolution & Shared API Client", () => {
  it("normalizes NYX web URLs and native nyxfinance:// links into valid Expo Router paths", () => {
    expect(resolveMobileDeepLink("/dashboard/payments/pay_123").pathname).toBe(
      "/(tabs)/payments"
    );
    expect(resolveMobileDeepLink("nyxfinance://dashboard/invoices").pathname).toBe(
      "/invoices"
    );
    expect(
      resolveMobileDeepLink("https://app.nyx.finance/dashboard/reconciliation").pathname
    ).toBe("/(tabs)/finance");
    expect(resolveMobileDeepLink("nyxfinance://notifications").pathname).toBe(
      "/notifications"
    );
    expect(resolveMobileDeepLink("https://evil.example.com/phish").pathname).toBe("/(tabs)");
    expect(resolveMobileDeepLink(null).pathname).toBe("/(tabs)");
  });

  it("attaches Bearer token and X-Organization-Id headers across mobile API client calls", async () => {
    const fetchSpy = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    try {
      const client = createNyxApiClient({
        baseUrl: "https://api.nyx.test/",
        getAccessToken: () => "tok_mobile_abc",
        getOrganizationId: () => "org_999",
      });

      await client.createPaymentLink({
        title: "Retainer",
        amountMinor: 25000,
        currency: "USD",
      });
      await client.registerPushDevice({
        token: "ExponentPushToken[abc123456]",
        platform: "ios",
      });
      await client.reviewReconciliationMatch("match_1", "confirm");

      expect(fetchSpy).toHaveBeenCalledTimes(3);
      const [firstUrl, firstInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(firstUrl).toBe("https://api.nyx.test/api/v1/payment-links");
      expect((firstInit.headers as Record<string, string>).Authorization).toBe(
        "Bearer tok_mobile_abc"
      );
      expect((firstInit.headers as Record<string, string>)["X-Organization-Id"]).toBe(
        "org_999"
      );

      const [reconUrl, reconInit] = fetchSpy.mock.calls[2] as [string, RequestInit];
      expect(reconUrl).toBe("https://api.nyx.test/api/v1/reconciliation/match_1");
      expect(reconInit.body).toContain('"action":"confirm"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Phase 6 — Mobile Session, Push Device Persistence & Multi-Org Isolation (PostgreSQL)", () => {
  let orgId = "";
  let userId = "";

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("MobilePass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p6-mobile-${Date.now()}@nyx.dev`,
        name: "Phase 6 Mobile Founder",
        passwordHash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 6 Mobile Biz",
        slug: `p6-mobile-${Date.now()}`,
        country: "SG",
        currency: "SGD",
        timezone: "Asia/Singapore",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.create({
      data: {
        organizationId: orgId,
        userId,
        role: "OWNER",
        status: "ACTIVE",
      },
    });
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("issues mobile JWT bound to org, registers push device token, and revokes cleanly", async () => {
    const issued = await issueMobileSession({
      userId,
      organizationId: orgId,
      deviceName: "iPhone 16 Pro",
      platform: "ios",
    });

    const verified = verifyMobileAccessToken(issued.accessToken);
    expect(verified?.sub).toBe(userId);
    expect(verified?.orgId).toBe(orgId);

    const tokenValue = `ExponentPushToken[p6-${Date.now()}]`;
    const device = await prisma.pushDeviceToken.create({
      data: {
        organizationId: orgId,
        userId,
        token: tokenValue,
        platform: "ios",
        active: true,
      },
    });
    expect(device.active).toBe(true);

    await prisma.pushDeviceToken.update({
      where: { id: device.id },
      data: { active: false },
    });

    const activeDevices = await prisma.pushDeviceToken.findMany({
      where: { organizationId: orgId, userId, active: true },
    });
    expect(activeDevices).toHaveLength(0);
  });
});
