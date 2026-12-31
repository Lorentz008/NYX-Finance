import { prisma } from "@/lib/prisma";

export type CoutureSalesChannel =
  | "DIRECT_STUDIO"
  | "WHATSAPP_CONCIERGE"
  | "TRUNK_SHOW"
  | "SHOPIFY_D2C"
  | "MULTI_DESIGNER_RESELLER";

export interface CoutureUnitEconomics {
  preTaxRevenueMinor: number;
  cogsMinor: number;
  cogsPercent: number;
  exceedsCogsCeiling: boolean; // > 30% MRP threshold
  resellerCommissionBps: number;
  resellerCommissionMinor: number;
  resellerSavingsMinor: number; // vs 35% standard multi-designer cut
  estimatedNetProfitMinor: number;
}

export const STANDARD_RESELLER_BENCHMARK_BPS = 3500; // 35% typical luxury reseller commission

export function computeCoutureUnitEconomics(params: {
  totalMinor: number;
  taxMinor: number;
  cogsMinor?: number | null;
  salesChannel?: CoutureSalesChannel | string | null;
  resellerCommissionBps?: number | null;
}): CoutureUnitEconomics {
  const preTaxRevenueMinor = Math.max(0, params.totalMinor - Math.max(0, params.taxMinor));
  const cogsMinor = Math.max(0, Math.trunc(params.cogsMinor ?? 0));
  const cogsPercent =
    preTaxRevenueMinor > 0 && cogsMinor > 0
      ? Math.round((cogsMinor / preTaxRevenueMinor) * 1000) / 10
      : 0;
  const exceedsCogsCeiling = cogsPercent > 30;

  const isReseller = params.salesChannel === "MULTI_DESIGNER_RESELLER";
  const commissionBps = isReseller
    ? Math.max(0, Math.min(6000, params.resellerCommissionBps ?? STANDARD_RESELLER_BENCHMARK_BPS))
    : 0;

  const resellerCommissionMinor = Math.round((preTaxRevenueMinor * commissionBps) / 10_000);
  const benchmarkResellerCostMinor = Math.round(
    (preTaxRevenueMinor * STANDARD_RESELLER_BENCHMARK_BPS) / 10_000
  );
  const resellerSavingsMinor = isReseller
    ? Math.max(0, benchmarkResellerCostMinor - resellerCommissionMinor)
    : benchmarkResellerCostMinor;

  const estimatedNetProfitMinor = preTaxRevenueMinor - cogsMinor - resellerCommissionMinor;

  return {
    preTaxRevenueMinor,
    cogsMinor,
    cogsPercent,
    exceedsCogsCeiling,
    resellerCommissionBps: commissionBps,
    resellerCommissionMinor,
    resellerSavingsMinor,
    estimatedNetProfitMinor,
  };
}

export interface CoutureRunwayReport {
  currency: string;
  coutureOrderCount: number;
  totalBookedMinor: number;
  upfrontCollectedMinor: number;
  pendingReceivablesMinor: number;
  totalStoreCreditMinor: number;
  trackedCogsCount: number;
  totalCogsMinor: number;
  averageCogsPercent: number;
  cogsAlertCount: number;
  totalResellerSavingsMinor: number;
  totalResellerCommissionPaidMinor: number;
  monthlyFixedBurnMinor: number;
  runwayMonthsConservative: number | null; // collected - expenses vs monthly fixed burn
  runwayMonthsWithReceivables: number | null; // (collected + receivables - expenses) vs monthly fixed burn
  outputGstMinor: number;
  inputGstCreditMinor: number;
  netGstPayableMinor: number;
  channelBreakdown: Array<{
    channel: string;
    orderCount: number;
    bookedMinor: number;
    collectedMinor: number;
    cogsMinor: number;
    commissionMinor: number;
    savingsMinor: number;
  }>;
  trunkShowBreakdown: Array<{
    eventTag: string;
    orderCount: number;
    bookedMinor: number;
    collectedMinor: number;
    cogsMinor: number;
    netMarginMinor: number;
  }>;
}

const FIXED_OVERHEAD_CATEGORIES = new Set([
  "SALARIES",
  "RENT",
  "UTILITIES",
  "SOFTWARE",
  "OPERATIONS",
]);

export async function computeCoutureRunwayReport(params: {
  organizationId: string;
  currency: string;
}): Promise<CoutureRunwayReport> {
  const since90d = new Date(Date.now() - 90 * 86_400_000);

  const [invoices, recentExpenses, allExpenses] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        organizationId: params.organizationId,
        invoiceStatus: { not: "CANCELLED" },
      },
      select: {
        id: true,
        amountMinor: true,
        amountPaidMinor: true,
        subtotalMinor: true,
        taxMinor: true,
        currency: true,
        billingSnapshot: true,
      },
    }),
    prisma.expense.findMany({
      where: {
        organizationId: params.organizationId,
        expenseDate: { gte: since90d },
      },
      select: {
        category: true,
        amountMinor: true,
        taxMinor: true,
      },
    }),
    prisma.expense.findMany({
      where: {
        organizationId: params.organizationId,
      },
      select: {
        amountMinor: true,
        taxMinor: true,
      },
    }),
  ]);

  let fixedBurn90dMinor = 0;
  for (const exp of recentExpenses) {
    if (FIXED_OVERHEAD_CATEGORIES.has(exp.category)) {
      fixedBurn90dMinor += exp.amountMinor;
    }
  }
  const monthlyFixedBurnMinor = Math.round(fixedBurn90dMinor / 3);
  const inputGstCreditMinor = allExpenses.reduce((sum, e) => sum + e.taxMinor, 0);

  let coutureOrderCount = 0;
  let totalBookedMinor = 0;
  let upfrontCollectedMinor = 0;
  let pendingReceivablesMinor = 0;
  let totalStoreCreditMinor = 0;
  let trackedCogsCount = 0;
  let totalCogsMinor = 0;
  let totalCogsPreTaxRevenueMinor = 0;
  let cogsAlertCount = 0;
  let totalResellerSavingsMinor = 0;
  let totalResellerCommissionPaidMinor = 0;
  let outputGstMinor = 0;

  const channelMap = new Map<
    string,
    {
      channel: string;
      orderCount: number;
      bookedMinor: number;
      collectedMinor: number;
      cogsMinor: number;
      commissionMinor: number;
      savingsMinor: number;
    }
  >();

  const trunkMap = new Map<
    string,
    {
      eventTag: string;
      orderCount: number;
      bookedMinor: number;
      collectedMinor: number;
      cogsMinor: number;
      netMarginMinor: number;
    }
  >();

  for (const inv of invoices) {
    outputGstMinor += inv.taxMinor;
    const snap =
      inv.billingSnapshot &&
      typeof inv.billingSnapshot === "object" &&
      !Array.isArray(inv.billingSnapshot)
        ? (inv.billingSnapshot as Record<string, unknown>)
        : {};

    if (snap.kind !== "BESPOKE_COUTURE") {
      // Non-couture open invoices still contribute to upcoming cash receivables
      pendingReceivablesMinor += Math.max(0, inv.amountMinor - inv.amountPaidMinor);
      continue;
    }

    coutureOrderCount += 1;
    totalBookedMinor += inv.amountMinor;
    upfrontCollectedMinor += inv.amountPaidMinor;
    pendingReceivablesMinor += Math.max(0, inv.amountMinor - inv.amountPaidMinor);

    if (typeof snap.storeCreditMinor === "number" && snap.storeCreditMinor > 0) {
      totalStoreCreditMinor += snap.storeCreditMinor;
    }

    const salesChannel =
      typeof snap.salesChannel === "string" ? snap.salesChannel : "DIRECT_STUDIO";
    const cogsMinorInput = typeof snap.cogsMinor === "number" ? snap.cogsMinor : 0;
    const commissionBpsInput =
      typeof snap.resellerCommissionBps === "number" ? snap.resellerCommissionBps : null;

    const econ = computeCoutureUnitEconomics({
      totalMinor: inv.amountMinor,
      taxMinor: inv.taxMinor,
      cogsMinor: cogsMinorInput,
      salesChannel,
      resellerCommissionBps: commissionBpsInput,
    });

    if (cogsMinorInput > 0) {
      trackedCogsCount += 1;
      totalCogsMinor += econ.cogsMinor;
      totalCogsPreTaxRevenueMinor += econ.preTaxRevenueMinor;
      if (econ.exceedsCogsCeiling) cogsAlertCount += 1;
    }

    totalResellerSavingsMinor += econ.resellerSavingsMinor;
    totalResellerCommissionPaidMinor += econ.resellerCommissionMinor;

    const ch = channelMap.get(salesChannel) || {
      channel: salesChannel,
      orderCount: 0,
      bookedMinor: 0,
      collectedMinor: 0,
      cogsMinor: 0,
      commissionMinor: 0,
      savingsMinor: 0,
    };
    ch.orderCount += 1;
    ch.bookedMinor += inv.amountMinor;
    ch.collectedMinor += inv.amountPaidMinor;
    ch.cogsMinor += econ.cogsMinor;
    ch.commissionMinor += econ.resellerCommissionMinor;
    ch.savingsMinor += econ.resellerSavingsMinor;
    channelMap.set(salesChannel, ch);

    const tag =
      typeof snap.trunkShowTag === "string" && snap.trunkShowTag.trim()
        ? snap.trunkShowTag.trim()
        : typeof snap.studioLocation === "string" && snap.studioLocation.trim()
          ? snap.studioLocation.trim()
          : "Primary Flagship";
    const tr = trunkMap.get(tag) || {
      eventTag: tag,
      orderCount: 0,
      bookedMinor: 0,
      collectedMinor: 0,
      cogsMinor: 0,
      netMarginMinor: 0,
    };
    tr.orderCount += 1;
    tr.bookedMinor += inv.amountMinor;
    tr.collectedMinor += inv.amountPaidMinor;
    tr.cogsMinor += econ.cogsMinor;
    tr.netMarginMinor += econ.estimatedNetProfitMinor;
    trunkMap.set(tag, tr);
  }

  const averageCogsPercent =
    totalCogsPreTaxRevenueMinor > 0
      ? Math.round((totalCogsMinor / totalCogsPreTaxRevenueMinor) * 1000) / 10
      : 0;

  const netGstPayableMinor = Math.max(0, outputGstMinor - inputGstCreditMinor);

  const runwayMonthsConservative =
    monthlyFixedBurnMinor > 0
      ? Math.round((upfrontCollectedMinor / monthlyFixedBurnMinor) * 10) / 10
      : null;

  const runwayMonthsWithReceivables =
    monthlyFixedBurnMinor > 0
      ? Math.round(
          ((upfrontCollectedMinor + pendingReceivablesMinor) / monthlyFixedBurnMinor) * 10
        ) / 10
      : null;

  return {
    currency: params.currency,
    coutureOrderCount,
    totalBookedMinor,
    upfrontCollectedMinor,
    pendingReceivablesMinor,
    totalStoreCreditMinor,
    trackedCogsCount,
    totalCogsMinor,
    averageCogsPercent,
    cogsAlertCount,
    totalResellerSavingsMinor,
    totalResellerCommissionPaidMinor,
    monthlyFixedBurnMinor,
    runwayMonthsConservative,
    runwayMonthsWithReceivables,
    outputGstMinor,
    inputGstCreditMinor,
    netGstPayableMinor,
    channelBreakdown: Array.from(channelMap.values()).sort(
      (a, b) => b.bookedMinor - a.bookedMinor
    ),
    trunkShowBreakdown: Array.from(trunkMap.values()).sort(
      (a, b) => b.bookedMinor - a.bookedMinor
    ),
  };
}
