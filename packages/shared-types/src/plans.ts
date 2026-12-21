import type { PlanTierName } from "./index";

export type SaasFeatureFlag =
  | "automatedReconciliation"
  | "discrepancyDetection"
  | "csvExports"
  | "historicalAnalytics"
  | "auditHistory"
  | "multiCurrencyFinOps";

export interface SaasPlanLimits {
  maxProviderConnections: number | null;
  maxMonthlyTransactions: number | null;
  reconciliationHistoryDays: number | null;
  maxTeamMembers: number | null;
}

export interface SaasPlanConfig {
  tier: PlanTierName;
  name: string;
  tagline: string;
  monthlyPriceUsdMinor: number;
  featured?: boolean;
  stripePriceEnvKey?: string;
  limits: SaasPlanLimits;
  features: Record<SaasFeatureFlag, boolean>;
  highlights: string[];
}

export const SAAS_PLAN_ORDER: PlanTierName[] = [
  "FREE",
  "STARTER",
  "GROWTH",
  "BUSINESS",
];

export const SAAS_PLAN_CATALOG: Record<PlanTierName, SaasPlanConfig> = {
  FREE: {
    tier: "FREE",
    name: "Free",
    tagline: "Validate payment visibility with sandbox and a single provider.",
    monthlyPriceUsdMinor: 0,
    limits: {
      maxProviderConnections: 1,
      maxMonthlyTransactions: 100,
      reconciliationHistoryDays: 30,
      maxTeamMembers: 2,
    },
    features: {
      automatedReconciliation: false,
      discrepancyDetection: false,
      csvExports: true,
      historicalAnalytics: false,
      auditHistory: false,
      multiCurrencyFinOps: false,
    },
    highlights: [
      "Up to 100 transactions / month",
      "1 payment provider connection",
      "Basic FinOps dashboard",
      "30-day reconciliation history",
      "Up to 2 team members",
    ],
  },
  STARTER: {
    tier: "STARTER",
    name: "Starter",
    tagline: "Clean payment tracking, invoicing, and export statements for growing teams.",
    monthlyPriceUsdMinor: 2900,
    stripePriceEnvKey: "STRIPE_PRICE_STARTER_MONTHLY",
    limits: {
      maxProviderConnections: 2,
      maxMonthlyTransactions: 2500,
      reconciliationHistoryDays: 90,
      maxTeamMembers: 5,
    },
    features: {
      automatedReconciliation: true,
      discrepancyDetection: false,
      csvExports: true,
      historicalAnalytics: true,
      auditHistory: false,
      multiCurrencyFinOps: true,
    },
    highlights: [
      "Up to 2,500 transactions / month",
      "2 provider connections",
      "Multiple reports & Excel CSV exports",
      "90-day reconciliation history",
      "Multi-currency dashboard",
    ],
  },
  GROWTH: {
    tier: "GROWTH",
    name: "Growth",
    tagline: "Automated multi-provider reconciliation and discrepancy alerts at scale.",
    monthlyPriceUsdMinor: 7900,
    featured: true,
    stripePriceEnvKey: "STRIPE_PRICE_GROWTH_MONTHLY",
    limits: {
      maxProviderConnections: 5,
      maxMonthlyTransactions: 25000,
      reconciliationHistoryDays: 365,
      maxTeamMembers: 15,
    },
    features: {
      automatedReconciliation: true,
      discrepancyDetection: true,
      csvExports: true,
      historicalAnalytics: true,
      auditHistory: true,
      multiCurrencyFinOps: true,
    },
    highlights: [
      "Up to 25,000 transactions / month",
      "5 simultaneous provider connections",
      "Automated reconciliation & discrepancies",
      "365-day historical analytics",
      "Up to 15 team seats",
    ],
  },
  BUSINESS: {
    tier: "BUSINESS",
    name: "Business",
    tagline: "Full financial operations governance, audit logs, and enterprise scale.",
    monthlyPriceUsdMinor: 19900,
    stripePriceEnvKey: "STRIPE_PRICE_BUSINESS_MONTHLY",
    limits: {
      maxProviderConnections: 25,
      maxMonthlyTransactions: 250000,
      reconciliationHistoryDays: null,
      maxTeamMembers: 50,
    },
    features: {
      automatedReconciliation: true,
      discrepancyDetection: true,
      csvExports: true,
      historicalAnalytics: true,
      auditHistory: true,
      multiCurrencyFinOps: true,
    },
    highlights: [
      "Up to 250,000 transactions / month",
      "25 provider connections",
      "Full team collaboration (50 seats)",
      "Unlimited reconciliation & audit history",
      "Priority financial ops support",
    ],
  },
};

export type PlanOverrideMap = Partial<
  Record<
    PlanTierName,
    {
      monthlyPriceUsdMinor?: number;
      limits?: Partial<SaasPlanLimits>;
      features?: Partial<Record<SaasFeatureFlag, boolean>>;
    }
  >
>;

/**
 * Merges optional runtime JSON overrides (e.g., from NYX_PLAN_OVERRIDES_JSON env var)
 * cleanly on top of SAAS_PLAN_CATALOG so pricing, limits, and entitlements can be tuned
 * without modifying core code.
 */
export function resolvePlanCatalog(
  overridesJson?: string | null
): Record<PlanTierName, SaasPlanConfig> {
  if (!overridesJson || !overridesJson.trim()) {
    return SAAS_PLAN_CATALOG;
  }

  try {
    const parsed = JSON.parse(overridesJson) as PlanOverrideMap;
    const merged: Record<PlanTierName, SaasPlanConfig> = { ...SAAS_PLAN_CATALOG };
    for (const tier of SAAS_PLAN_ORDER) {
      const ov = parsed[tier];
      if (!ov) continue;
      const base = SAAS_PLAN_CATALOG[tier];
      merged[tier] = {
        ...base,
        monthlyPriceUsdMinor:
          typeof ov.monthlyPriceUsdMinor === "number"
            ? ov.monthlyPriceUsdMinor
            : base.monthlyPriceUsdMinor,
        limits: { ...base.limits, ...(ov.limits ?? {}) },
        features: { ...base.features, ...(ov.features ?? {}) },
      };
    }
    return merged;
  } catch {
    return SAAS_PLAN_CATALOG;
  }
}
