import type { PlanTier, SubscriptionStatus } from "@prisma/client";
import {
  resolvePlanCatalog,
  SAAS_PLAN_ORDER,
  type PlanTierName,
  type SaasFeatureFlag,
  type SaasPlanConfig,
} from "@nyx/shared-types";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";

export function getEffectivePlanCatalog(): Record<PlanTierName, SaasPlanConfig> {
  return resolvePlanCatalog(process.env.NYX_PLAN_OVERRIDES_JSON);
}

export function getCurrentBillingPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function getOrganizationBillingSnapshot(organizationId: string) {
  const periodKey = getCurrentBillingPeriodKey();
  const monthStart = new Date(`${periodKey}-01T00:00:00.000Z`);

  const [org, existingSub, connectionsCount, teamCount, usageRows, monthlyExternalTxCount] =
    await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { id: true, name: true, planTier: true, mode: true, supportEmail: true },
      }),
      prisma.organizationSubscription.findUnique({
        where: { organizationId },
      }),
      prisma.providerConnection.count({
        where: { organizationId, connectionStatus: { not: "DISCONNECTED" } },
      }),
      prisma.organizationMember.count({
        where: { organizationId, status: { in: ["ACTIVE", "INVITED"] } },
      }),
      prisma.usageRecord.findMany({
        where: { organizationId, periodKey },
      }),
      prisma.externalTransaction.count({
        where: { organizationId, createdAt: { gte: monthStart } },
      }),
    ]);

  const subscription =
    existingSub ??
    (await prisma.organizationSubscription.create({
      data: {
        organizationId,
        planTier: org.planTier,
        status: org.planTier === "FREE" ? "ACTIVE" : "TRIALING",
      },
    }));

  const catalog = getEffectivePlanCatalog();
  const activeTier = org.planTier as PlanTierName;
  const plan = catalog[activeTier] ?? catalog.FREE;

  const usageMap: Record<string, number> = {};
  for (const row of usageRows) {
    usageMap[row.metric] = row.quantity;
  }
  const trackedMonthlyTx = Math.max(
    usageMap.transactions_ingested ?? 0,
    monthlyExternalTxCount
  );

  return {
    organizationId,
    planTier: activeTier,
    plan,
    subscription: {
      id: subscription.id,
      planTier: subscription.planTier,
      status: subscription.status,
      stripeCustomerId: subscription.stripeCustomerId,
      stripeSubscriptionId: subscription.stripeSubscriptionId,
      trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
      currentPeriodStart: subscription.currentPeriodStart.toISOString(),
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    },
    periodKey,
    usage: {
      providerConnections: connectionsCount,
      teamMembers: teamCount,
      monthlyTransactions: trackedMonthlyTx,
      reconciliationRuns: usageMap.reconciliation_runs ?? 0,
      csvExports: usageMap.csv_exports ?? 0,
    },
    catalog: SAAS_PLAN_ORDER.map((tier) => catalog[tier]),
  };
}

export async function incrementUsageMetric(
  organizationId: string,
  metric: string,
  delta: number = 1
) {
  if (delta <= 0) return;
  const periodKey = getCurrentBillingPeriodKey();
  await prisma.usageRecord.upsert({
    where: {
      organizationId_metric_periodKey: {
        organizationId,
        metric,
        periodKey,
      },
    },
    update: { quantity: { increment: delta } },
    create: { organizationId, metric, periodKey, quantity: delta },
  });
}

export type EntitlementCheck =
  | { type: "provider_connection" }
  | { type: "team_member" }
  | { type: "monthly_transaction"; incomingCount?: number }
  | { type: "feature"; feature: SaasFeatureFlag };

export interface EntitlementResult {
  allowed: boolean;
  planTier: PlanTierName;
  current?: number;
  limit?: number | null;
  requiredTier?: PlanTierName;
  reason?: string;
}

function findLowestTierForFeature(
  catalog: Record<PlanTierName, SaasPlanConfig>,
  feature: SaasFeatureFlag
): PlanTierName {
  for (const tier of SAAS_PLAN_ORDER) {
    if (catalog[tier].features[feature]) return tier;
  }
  return "BUSINESS";
}

function findNextTierAboveLimit(
  catalog: Record<PlanTierName, SaasPlanConfig>,
  limitKey: keyof SaasPlanConfig["limits"],
  needed: number
): PlanTierName {
  for (const tier of SAAS_PLAN_ORDER) {
    const val = catalog[tier].limits[limitKey];
    if (val === null || val >= needed) return tier;
  }
  return "BUSINESS";
}

export async function evaluateEntitlement(
  organizationId: string,
  check: EntitlementCheck
): Promise<EntitlementResult> {
  const snapshot = await getOrganizationBillingSnapshot(organizationId);
  const catalog = getEffectivePlanCatalog();
  const plan = snapshot.plan;

  if (check.type === "provider_connection") {
    const limit = plan.limits.maxProviderConnections;
    const current = snapshot.usage.providerConnections;
    if (limit !== null && current >= limit) {
      return {
        allowed: false,
        planTier: snapshot.planTier,
        current,
        limit,
        requiredTier: findNextTierAboveLimit(catalog, "maxProviderConnections", current + 1),
        reason: `${plan.name} plan allows up to ${limit} active provider connection(s). Upgrade your plan to connect more providers.`,
      };
    }
    return { allowed: true, planTier: snapshot.planTier, current, limit };
  }

  if (check.type === "team_member") {
    const limit = plan.limits.maxTeamMembers;
    const current = snapshot.usage.teamMembers;
    if (limit !== null && current >= limit) {
      return {
        allowed: false,
        planTier: snapshot.planTier,
        current,
        limit,
        requiredTier: findNextTierAboveLimit(catalog, "maxTeamMembers", current + 1),
        reason: `${plan.name} plan allows up to ${limit} team seat(s). Upgrade your plan to invite additional members.`,
      };
    }
    return { allowed: true, planTier: snapshot.planTier, current, limit };
  }

  if (check.type === "monthly_transaction") {
    const limit = plan.limits.maxMonthlyTransactions;
    const current = snapshot.usage.monthlyTransactions;
    const delta = check.incomingCount ?? 1;
    if (limit !== null && current + delta > limit) {
      return {
        allowed: false,
        planTier: snapshot.planTier,
        current,
        limit,
        requiredTier: findNextTierAboveLimit(catalog, "maxMonthlyTransactions", current + delta),
        reason: `${plan.name} plan includes up to ${limit.toLocaleString()} transactions per month.`,
      };
    }
    return { allowed: true, planTier: snapshot.planTier, current, limit };
  }

  const enabled = plan.features[check.feature];
  if (!enabled) {
    const reqTier = findLowestTierForFeature(catalog, check.feature);
    return {
      allowed: false,
      planTier: snapshot.planTier,
      requiredTier: reqTier,
      reason: `Feature "${check.feature}" requires the ${catalog[reqTier].name} plan or higher.`,
    };
  }
  return { allowed: true, planTier: snapshot.planTier };
}

export async function assertEntitlementLimit(
  organizationId: string,
  check: EntitlementCheck
) {
  const res = await evaluateEntitlement(organizationId, check);
  if (!res.allowed) {
    throw new HttpError(402, "PLAN_LIMIT_REACHED", res.reason || "Upgrade plan to continue.");
  }
  return res;
}

export async function changeOrganizationPlan(params: {
  organizationId: string;
  targetTier: PlanTier;
  status?: SubscriptionStatus;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd?: boolean;
}) {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 86_400_000);

  return prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: params.organizationId },
      data: { planTier: params.targetTier },
    });

    const sub = await tx.organizationSubscription.upsert({
      where: { organizationId: params.organizationId },
      update: {
        planTier: params.targetTier,
        status: params.status ?? "ACTIVE",
        ...(params.stripeCustomerId !== undefined
          ? { stripeCustomerId: params.stripeCustomerId }
          : {}),
        ...(params.stripeSubscriptionId !== undefined
          ? { stripeSubscriptionId: params.stripeSubscriptionId }
          : {}),
        ...(params.cancelAtPeriodEnd !== undefined
          ? { cancelAtPeriodEnd: params.cancelAtPeriodEnd }
          : {}),
        currentPeriodStart: now,
        currentPeriodEnd:
          params.currentPeriodEnd ?? (params.targetTier === "FREE" ? null : nextMonth),
      },
      create: {
        organizationId: params.organizationId,
        planTier: params.targetTier,
        status: params.status ?? "ACTIVE",
        stripeCustomerId: params.stripeCustomerId ?? null,
        stripeSubscriptionId: params.stripeSubscriptionId ?? null,
        cancelAtPeriodEnd: params.cancelAtPeriodEnd ?? false,
        currentPeriodStart: now,
        currentPeriodEnd:
          params.currentPeriodEnd ?? (params.targetTier === "FREE" ? null : nextMonth),
      },
    });

    return sub;
  });
}
