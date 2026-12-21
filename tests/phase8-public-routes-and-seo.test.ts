import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { inspectEnvironment } from "@/lib/env";
import { redactSensitiveData } from "@/lib/crypto";

describe("Phase 8 — Public SEO Metadata, Environment Audit & Log Redaction", () => {
  it("generates accurate robots.txt disallowing private dashboard, api, and pay routes", () => {
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rules?.allow).toEqual(
      expect.arrayContaining(["/", "/features", "/providers", "/pricing", "/security", "/privacy", "/terms"])
    );
    expect(rules?.disallow).toEqual(
      expect.arrayContaining(["/dashboard/", "/api/", "/pay/"])
    );
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/);
  });

  it("includes all public marketing, legal, and documentation URLs in sitemap.xml", () => {
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls.some((u) => u.endsWith("/features"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/providers"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/pricing"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/security"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/privacy"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/terms"))).toBe(true);
    expect(urls.some((u) => u.includes("/dashboard"))).toBe(false);
  });

  it("validates environment diagnostics and redacts sensitive secrets from logs", () => {
    const health = inspectEnvironment();
    expect(typeof health.valid).toBe("boolean");
    expect(health.capabilities).toHaveProperty("credentialEncryptionConfigured");
    expect(health.capabilities).toHaveProperty("mobileAuthConfigured");

    const sanitized = redactSensitiveData({
      rawKey: "sk_live_secret_123456",
      webhookSecret: "whsec_secret_123",
      organizationId: "org_public_1",
    });
    expect(sanitized.rawKey).toBe("[REDACTED]");
    expect(sanitized.webhookSecret).toBe("[REDACTED]");
    expect(sanitized.organizationId).toBe("org_public_1");
  });
});
