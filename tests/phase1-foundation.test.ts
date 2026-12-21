import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import {
  formatMoney,
  parseMajorToMinor,
  calculateBpsMinor,
  convertMinorAmount,
  formatDateInTimezone,
} from "@nyx/financial-core";
import {
  encryptJson,
  decryptJson,
  encryptString,
  decryptString,
  rotateEncryptedValue,
} from "@/lib/security/encryption";
import { hasPermission } from "@/lib/rbac";
import {
  issueMobileSession,
  rotateMobileSession,
  revokeMobileSession,
  verifyMobileAccessToken,
} from "@/lib/auth-mobile";
import { prisma } from "@/lib/prisma";

describe("Phase 1 — Global Financial Core (ISO-4217 & FX)", () => {
  it("handles 0-decimal, 2-decimal, and 3-decimal currencies accurately", () => {
    expect(parseMajorToMinor("1500", "JPY")).toBe(1500);
    expect(() => parseMajorToMinor("1500.5", "JPY")).toThrow();
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");

    expect(parseMajorToMinor("12.345", "KWD")).toBe(12345);
    expect(() => parseMajorToMinor("12.3456", "KWD")).toThrow();
    expect(formatMoney(12345, "KWD")).toBe("KWD 12.345");
  });

  it("computes deterministic BigInt basis points and FX conversions", () => {
    expect(calculateBpsMinor(250000, 290)).toBe(7250);
    const converted = convertMinorAmount({
      amountMinor: 10000, // $100.00 USD
      fromCurrency: "USD",
      toCurrency: "JPY",
      fxRateMicros: 150_500_000, // 1 USD = 150.50 JPY
      fxTimestamp: "2026-12-16T00:00:00.000Z",
      fxSource: "ecb_reference",
    });
    expect(converted.convertedAmountMinor).toBe(15050);
    expect(converted.originalCurrency).toBe("USD");
    expect(converted.targetCurrency).toBe("JPY");
  });

  it("formats dates cleanly with organization timezone fallback", () => {
    const formatted = formatDateInTimezone(
      "2026-12-16T12:00:00.000Z",
      "America/New_York",
      "en-US"
    );
    expect(formatted).toContain("Dec");
  });
});

describe("Phase 1 — AES-256-GCM Encryption & Expanded RBAC", () => {
  it("encrypts, decrypts, detects tampering, and rotates payloads", () => {
    const cipher = encryptJson({ apiKeyId: "rzp_test_123", apiSecret: "secret_abc" });
    expect(cipher.startsWith("enc:v1:")).toBe(true);
    expect(cipher).not.toContain("secret_abc");

    const plain = decryptJson<{ apiKeyId: string; apiSecret: string }>(cipher);
    expect(plain.apiKeyId).toBe("rzp_test_123");
    expect(plain.apiSecret).toBe("secret_abc");

    // Tampering auth tag / ciphertext must throw
    const tampered = cipher.slice(0, -4) + "AAAA";
    expect(() => decryptString(tampered)).toThrow();

    const rotated = rotateEncryptedValue(encryptString("webhook_secret_xyz"));
    expect(decryptString(rotated)).toBe("webhook_secret_xyz");
  });

  it("enforces expanded FinOps roles and custom member overrides", () => {
    expect(hasPermission("SALES", "invoices:write")).toBe(true);
    expect(hasPermission("SALES", "reconciliation:write")).toBe(false);
    expect(hasPermission("ACCOUNTANT", "expenses:write")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "integrations:write")).toBe(false);
    expect(hasPermission("FINANCE_MANAGER", "reconciliation:write")).toBe(true);
    expect(
      hasPermission("VIEWER", "expenses:write", { allow: ["expenses:write"] })
    ).toBe(true);
    expect(
      hasPermission("FINANCE_MANAGER", "refunds:write", { deny: ["refunds:write"] })
    ).toBe(false);
  });
});

describe("Phase 1 — Mobile Session Auth & Encrypted Provider Connections (PostgreSQL)", () => {
  let userId = "";
  let orgId = "";

  beforeAll(async () => {
    const email = `mobile-p1-${Date.now()}@nyx.test`;
    const passwordHash = await bcrypt.hash("MobilePass2026!", 10);
    const user = await prisma.user.create({
      data: {
        name: "Phase1 Mobile User",
        email,
        passwordHash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Global SaaS Corp",
        slug: `global-saas-${Date.now()}`,
        country: "US",
        currency: "USD",
        timezone: "America/New_York",
        members: {
          create: {
            userId: user.id,
            role: "FINANCE_MANAGER",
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
    await prisma.$disconnect();
  });

  it("issues, rotates, verifies, and revokes MobileSession tokens", async () => {
    const issued = await issueMobileSession({
      userId,
      organizationId: orgId,
      deviceName: "iPhone 16 Pro",
      platform: "ios",
    });

    const claims = verifyMobileAccessToken(issued.accessToken);
    expect(claims?.sub).toBe(userId);
    expect(claims?.orgId).toBe(orgId);

    const rotated = await rotateMobileSession(issued.refreshToken);
    expect(rotated).not.toBeNull();
    expect(rotated?.refreshToken).not.toBe(issued.refreshToken);

    // Reusing old refresh token must fail cleanly
    const replay = await rotateMobileSession(issued.refreshToken);
    expect(replay).toBeNull();

    // Revoking active refresh token ends session
    const revoked = await revokeMobileSession(rotated!.refreshToken);
    expect(revoked).toBe(true);
    const afterRevoke = await rotateMobileSession(rotated!.refreshToken);
    expect(afterRevoke).toBeNull();
  });

  it("persists ProviderConnection with encrypted credentials", async () => {
    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "Stripe US (Test)",
        mode: "TEST",
        encryptedCredentials: encryptJson({ apiSecret: "sk_test_mock_only" }),
        capabilities: { supportsHostedCheckout: true, supportsUpiQr: false },
        connectionStatus: "CONNECTED",
      },
    });
    expect(conn.encryptedCredentials).not.toContain("sk_test_mock_only");
    const decoded = decryptJson<{ apiSecret: string }>(conn.encryptedCredentials!);
    expect(decoded.apiSecret).toBe("sk_test_mock_only");
  });
});
