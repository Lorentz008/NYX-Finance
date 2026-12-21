import { describe, it, expect } from "vitest";
import {
  formatMoney,
  parseMajorToMinor,
  calculatePlatformFeeMinor,
  calculateTaxMinor,
} from "@/lib/money";
import {
  generateApiKey,
  signWebhookPayload,
  verifyWebhookSignature,
  redactSensitiveData,
} from "@/lib/crypto";
import { toCsv } from "@/lib/csv";
import { hasPermission } from "@/lib/rbac";
import { checkRateLimit } from "@/lib/rate-limit";

describe("Money minor-unit arithmetic", () => {
  it("parses major decimal strings to exact integer minor units", () => {
    expect(parseMajorToMinor("19.99")).toBe(1999);
    expect(parseMajorToMinor("1499.5")).toBe(149950);
    expect(parseMajorToMinor("100")).toBe(10000);
    expect(() => parseMajorToMinor("-5.00")).toThrow();
    expect(() => parseMajorToMinor("12.345")).toThrow();
    expect(() => parseMajorToMinor("0.00")).toThrow();
  });

  it("formats minor units cleanly without float drift", () => {
    expect(formatMoney(149950, "INR")).toBe("₹1,499.50");
    expect(formatMoney(1999, "USD")).toBe("$19.99");
  });

  it("computes platform fees and GST deterministically in minor units", () => {
    expect(calculatePlatformFeeMinor(100000, "UPI")).toBe(0);
    const cardFee = calculatePlatformFeeMinor(100000, "CARD_CREDIT");
    expect(cardFee).toBe(2000);
    expect(calculateTaxMinor(cardFee)).toBe(360);
  });
});

describe("Cryptography, Webhook Signatures & Redaction", () => {
  it("generates hashed API keys without storing raw token in prefix", () => {
    const { rawKey, keyPrefix, keyHash } = generateApiKey("TEST");
    expect(rawKey.startsWith("nyx_test_")).toBe(true);
    expect(keyPrefix).toContain("...");
    expect(keyHash).toHaveLength(64);
    expect(keyHash).not.toBe(rawKey);
  });

  it("signs and verifies HMAC-SHA256 webhook payloads", () => {
    const secret = "whsec_test_secret_123456";
    const payload = JSON.stringify({ event: "payment.captured", amountMinor: 50000 });
    const now = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload(payload, secret, now);

    expect(verifyWebhookSignature(payload, sig, secret)).toBe(true);
    expect(verifyWebhookSignature(payload + "tampered", sig, secret)).toBe(false);
    expect(verifyWebhookSignature(payload, sig, "wrong_secret")).toBe(false);

    const expiredSig = signWebhookPayload(payload, secret, now - 1000);
    expect(verifyWebhookSignature(payload, expiredSig, secret, 300)).toBe(false);
  });

  it("redacts sensitive payment credentials and secrets", () => {
    const clean = redactSensitiveData({
      cardNumber: "4111111111114242",
      cvv: "123",
      pin: "9999",
      password: "secret",
      nested: { signingSecret: "whsec_abc", okField: "safe" },
    });
    expect(clean.cardNumber).toBe("[REDACTED]");
    expect(clean.cvv).toBe("[REDACTED]");
    expect(clean.pin).toBe("[REDACTED]");
    expect(clean.password).toBe("[REDACTED]");
    expect(clean.nested.signingSecret).toBe("[REDACTED]");
    expect(clean.nested.okField).toBe("safe");
  });
});

describe("CSV Injection Protection & RBAC & Rate Limiting", () => {
  it("neutralizes spreadsheet formula injection in CSV export", () => {
    const csv = toCsv(["Name", "Notes"], [["=CMD()", "+SUM(A1:A2)"]]);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("'+SUM(A1:A2)");
  });

  it("enforces role-based permissions accurately", () => {
    expect(hasPermission("OWNER", "team:write")).toBe(true);
    expect(hasPermission("FINANCE", "refunds:write")).toBe(true);
    expect(hasPermission("FINANCE", "developers:write")).toBe(false);
    expect(hasPermission("DEVELOPER", "api_keys" as never)).toBe(false);
    expect(hasPermission("DEVELOPER", "developers:write")).toBe(true);
    expect(hasPermission("DEVELOPER", "payouts:write")).toBe(false);
    expect(hasPermission("VIEWER", "payments:read")).toBe(true);
    expect(hasPermission("VIEWER", "payments:write")).toBe(false);
  });

  it("enforces sliding window rate limiting", () => {
    const id = `test-rl-${Date.now()}`;
    expect(checkRateLimit(id, 2, 10_000).allowed).toBe(true);
    expect(checkRateLimit(id, 2, 10_000).allowed).toBe(true);
    expect(checkRateLimit(id, 2, 10_000).allowed).toBe(false);
  });
});
