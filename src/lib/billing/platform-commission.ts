import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";

export interface PlatformCommissionSummary {
  feeRateBps: number;
  currency: string;
  last30DaysGrossMinor: number;
  last30DaysCommissionMinor: number;
  allTimeGrossMinor: number;
  allTimeCommissionMinor: number;
  capturedCount30d: number;
  capturedCountAllTime: number;
  estimatedCommissionSplitCollectedMinor: number;
  netCommissionPayableMinor: number;
}

export function computeBpsAmountMinor(grossMinor: number, feeRateBps: number): number {
  if (!Number.isFinite(grossMinor) || grossMinor <= 0 || feeRateBps <= 0) return 0;
  return Math.round((grossMinor * feeRateBps) / 10_000);
}

export async function calculatePlatformCommissionSummary(params: {
  organizationId: string;
  currency: string;
  feeRateBps?: number;
}): Promise<PlatformCommissionSummary> {
  const feeRateBps = params.feeRateBps ?? 100; // Default 1% (100 bps) platform fee
  const since30d = new Date(Date.now() - 30 * 86_400_000);

  const [extAll, ext30d] = await Promise.all([
    prisma.externalTransaction.findMany({
      where: {
        organizationId: params.organizationId,
        transactionType: "PAYMENT",
        status: "SUCCESSFUL",
        isSimulated: false,
      },
      select: {
        grossAmountMinor: true,
        rawData: true,
      },
    }),
    prisma.externalTransaction.findMany({
      where: {
        organizationId: params.organizationId,
        transactionType: "PAYMENT",
        status: "SUCCESSFUL",
        isSimulated: false,
        transactionDate: { gte: since30d },
      },
      select: {
        grossAmountMinor: true,
      },
    }),
  ]);

  let allTimeGrossMinor = 0;
  let splitCollectedMinor = 0;

  for (const row of extAll) {
    allTimeGrossMinor += row.grossAmountMinor;
    if (row.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)) {
      const r = row.rawData as Record<string, unknown>;
      if (typeof r.platformFeeMinor === "number" && r.platformFeeMinor > 0) {
        splitCollectedMinor += r.platformFeeMinor;
      } else if (typeof r.applicationFeeMinor === "number" && r.applicationFeeMinor > 0) {
        splitCollectedMinor += r.applicationFeeMinor;
      }
    }
  }

  const last30DaysGrossMinor = ext30d.reduce((sum, r) => sum + r.grossAmountMinor, 0);
  const allTimeCommissionMinor = computeBpsAmountMinor(allTimeGrossMinor, feeRateBps);
  const last30DaysCommissionMinor = computeBpsAmountMinor(last30DaysGrossMinor, feeRateBps);
  const decimals = getCurrencyDecimals(params.currency);
  void decimals;

  return {
    feeRateBps,
    currency: params.currency,
    last30DaysGrossMinor,
    last30DaysCommissionMinor,
    allTimeGrossMinor,
    allTimeCommissionMinor,
    capturedCount30d: ext30d.length,
    capturedCountAllTime: extAll.length,
    estimatedCommissionSplitCollectedMinor: splitCollectedMinor,
    netCommissionPayableMinor: Math.max(0, allTimeCommissionMinor - splitCollectedMinor),
  };
}
