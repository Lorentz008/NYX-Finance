import crypto from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePlanCatalog, SAAS_PLAN_CATALOG } from "@nyx/shared-types";
import { prisma } from "@/lib/prisma";
import {
  assertEntitlementLimit,
  changeOrganizationPlan,
  evaluateEntitlement,
  getCurrentBillingPeriodKey,
  getOrganizationBillingSnapshot,
  incrementUsageMetric,
} from "@/lib/billing/entitlements";
import { verifyStripeBillingSignature } from "@/lib/billing/stripe-billing";
import { HttpError } from "@/lib/rbac";

describe("Phase 7 — Configurable Plan Catalog & Stripe Billing Signature", () => {
  it("supports runtime plan price & limit overrides via JSON without core code changes", () => {
    expect(SAAS_PLAN_CATALOG.STARTER.monthlyPriceUsdMinor).toBe(2900);
    expect(SAAS_PLAN_CATALOG.GROWTH.monthlyPriceUsdMinor).toBe(7900);
    expect(SAAS_PLAN_CATALOG.BUSINESS.monthlyPriceUsdMinor).toBe(19900);

    const customCatalog = resolvePlanCatalog(
      JSON.stringify({
        STARTER: {
          monthlyPriceUsdMinor: 3900,
          limits: { maxProviderConnections: 4 },
        },
      })
    );

    expect(customCatalog.STARTER.monthlyPriceUsdMinor).toBe(3900);
    expect(customCatalog.STARTER.limits.maxProviderConnections).toBe(4);
    expect(customCatalog.STARTER.limits.maxTeamMembers).toBe(5);
  });

  it("verifies Stripe Billing HMAC-SHA256 webhook signatures cleanly", () => {
    const payload = JSON.stringify({ id: "evt_bill_1", type: "customer.subscription.updated" });
    const secret = "whsec_billing_test_secret_123";
    const ts = "1735000000";
    const v1 = crypto
      .createHmac("sha256", secret)
      .update(`${ts}.${payload}`, "utf8")
      .digest("hex");

    expect(verifyStripeBillingSignature(payload, `t=${ts},v1=${v1}`, secret)).toBe(true);
    expect(verifyStripeBillingSignature(payload, `t=${ts},v1=bad000`, secret)).toBe(false);
    expect(verifyStripeBillingSignature(`${payload} `, `t=${ts},v1=${v1}`, secret)).toBe(false);
  });
});

describe("Phase 7 — Plan Entitlements, Usage Metering & Plan Upgrades (PostgreSQL)", () => {
  let orgId = "";

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: {
        name: "Phase 7 Billing SaaS Co",
        slug: `p7-billing-${Date.now()}`,
        country: "US",
        currency: "USD",
        planTier: "FREE",
      },
    });
    orgId = org.id;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("enforces FREE provider limits, records usage counters, and unlocks limits on GROWTH upgrade", async () => {
    const snap1 = await getOrganizationBillingSnapshot(orgId);
    expect(snap1.planTier).toBe("FREE");
    expect(snap1.plan.limits.maxProviderConnections).toBe(1);

    // First connection allowed
    await assertEntitlementLimit(orgId, { type: "provider_connection" });

    await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "Primary Stripe",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        capabilities: {},
      },
    });

    // Second connection blocked on FREE
    const evalBlocked = await evaluateEntitlement(orgId, { type: "provider_connection" });
    expect(evalBlocked.allowed).toBe(false);
    expect(evalBlocked.requiredTier).toBe("STARTER");

    await expect(
      assertEntitlementLimit(orgId, { type: "provider_connection" })
    ).rejects.toBeInstanceOf(HttpError);

    // Discrepancy detection disabled on FREE
    const featureFree = await evaluateEntitlement(orgId, {
      type: "feature",
      feature: "discrepancyDetection",
    });
    expect(featureFree.allowed).toBe(false);
    expect(featureFree.requiredTier).toBe("GROWTH");

    // Upgrade to GROWTH
    await changeOrganizationPlan({
      organizationId: orgId,
      targetTier: "GROWTH",
      status: "ACTIVE",
    });

    // Usage metering
    await incrementUsageMetric(orgId, "reconciliation_runs", 2);
    await incrementUsageMetric(orgId, "csv_exports", 1);

    // Now second connection & discrepancyDetection are allowed
    await assertEntitlementLimit(orgId, { type: "provider_connection" });
    const featureGrowth = await evaluateEntitlement(orgId, {
      type: "feature",
      feature: "discrepancyDetection",
    });
    expect(featureGrowth.allowed).toBe(true);

    const snap2 = await getOrganizationBillingSnapshot(orgId);
    expect(snap2.planTier).toBe("GROWTH");
    expect(snap2.periodKey).toBe(getCurrentBillingPeriodKey());
    expect(snap2.usage.reconciliationRuns).toBe(2);
    expect(snap2.usage.csvExports).toBe(1);
  });
});
