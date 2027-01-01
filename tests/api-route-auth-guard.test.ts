import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

const API_ROOT = path.join(process.cwd(), "src/app/api");

// Routes that are intentionally not behind requireTenantContext:
// public/pre-auth flows, token-based portal & mobile-auth endpoints,
// signature-verified webhooks, the cron bearer endpoint, and public health/contact.
const PUBLIC_ALLOWLIST = new Set([
  "health/route.ts",
  "contact/route.ts",
  "branding/resolve/route.ts",
  "cron/process/route.ts",
  "auth/forgot-password/route.ts",
  "auth/register/route.ts",
  "auth/resend-verification/route.ts",
  "auth/reset-password/route.ts",
  "auth/verification-status/route.ts",
  "auth/verify-email/route.ts",
  "auth/[...nextauth]/route.ts",
  "v1/auth/mobile/login/route.ts",
  "v1/auth/mobile/logout/route.ts",
  "v1/auth/mobile/refresh/route.ts",
  "portal/request-link/route.ts",
  "portal/ledger/route.ts",
  "portal/invoices/[id]/pdf/route.ts",
]);

function listRouteFiles(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) out.push(...listRouteFiles(full, rel));
    else if (entry === "route.ts" || entry === "route.tsx") out.push(rel);
  }
  return out;
}

describe("API route authorization invariant", () => {
  const routes = listRouteFiles(API_ROOT);

  it("covers a non-trivial number of routes", () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it("every non-allowlisted route uses requireTenantContext or its own verified auth", () => {
    const offenders: string[] = [];
    for (const rel of routes) {
      if (PUBLIC_ALLOWLIST.has(rel)) continue;
      const src = readFileSync(path.join(API_ROOT, rel), "utf8");
      const isPublicPrefix =
        rel.startsWith("webhooks/") || rel.startsWith("pay/[shortCode]/");
      if (isPublicPrefix) continue; // verified by signature / short-code possession
      if (!src.includes("requireTenantContext")) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("webhook routes verify a signature", () => {
    const webhooks = routes.filter((r) => r.startsWith("webhooks/"));
    expect(webhooks.length).toBeGreaterThan(0);
    for (const rel of webhooks) {
      const src = readFileSync(path.join(API_ROOT, rel), "utf8");
      expect(src).toMatch(/signature|verify|hmac|secret/i);
    }
  });
});
