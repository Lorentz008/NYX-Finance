import { prisma } from "@/lib/prisma";
import { convertToBaseCurrency, getFxRatesToBase } from "@/lib/finance/fx";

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
  hasMixedCurrencies: boolean;
  fxSource: string;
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
  observedBurnMonths: number;
  runwayMonthsConservative: number | null;
  runwayMonthsWithReceivables: number | null;
  outputGstMinor: number;
  inputGstCreditMinor: number;
  netGstPayableMinor: number;
  accumulatedItcRefundableMinor: number;
  exportZeroRatedRevenueMinor: number;
  domesticTaxableRevenueMinor: number;
  crossBorderVolumeMinor: number;
  crossBorderGatewayFeesMinor: number;
  crossBorderFeePct: number;
  marketingBurnMinor: number;
  discountErosionMinor: number;
  returnRefundLossMinor: number;
  returnRatePct: number;
  storeRentBurnMinor: number;
  storeRentToRevenuePct: number;
  storeRentAlert: boolean;
  prepaidVolumeMinor: number;
  codVolumeMinor: number;
  codSharePct: number;
  unremittedCodMinor: number;
  delayedCodOver7dMinor: number;
  codRtoCount: number;
  estimatedRtoLogisticsBleedMinor: number;
  ndrAuditCount: number;
  sunkRefundGatewayFeesMinor: number;
  storeCreditFeeSavingsMinor: number;
  frozenDisputeMinor: number;
  openDisputeCount: number;
  marketplaceVolumeMinor: number;
  marketplaceCommissionMinor: number;
  delayedMarketplacePayoutsMinor: number;
  eligibleWorkingCapitalMinor: number;
  t0CashUnlockPotentialMinor: number;
  logisticsPackagingBurnMinor: number;
  trueContributionMarginPct: number;
  totalStoreCapexMinor: number;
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
    rentMinor: number;
    capexMinor: number;
    netMarginMinor: number;
    estimatedPaybackMonths: number | null;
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
  const baseCurrency = params.currency.trim().toUpperCase() || "INR";
  const since90d = new Date(Date.now() - 90 * 86_400_000);
  const nowMs = Date.now();

  const [invoices, allExpenses, allExtTxs, openDisputes, internalRefunds, unsettledPayouts, fxSnapshot] =
    await Promise.all([
      prisma.invoice.findMany({
        where: {
          organizationId: params.organizationId,
          invoiceStatus: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          amountMinor: true,
          amountPaidMinor: true,
          subtotalMinor: true,
          discountMinor: true,
          taxMinor: true,
          currency: true,
          billingSnapshot: true,
        },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: params.organizationId,
        },
        select: {
          vendor: true,
          category: true,
          amountMinor: true,
          taxMinor: true,
          currency: true,
          description: true,
          expenseDate: true,
        },
      }),
      prisma.externalTransaction.findMany({
        where: {
          organizationId: params.organizationId,
        },
        select: {
          transactionType: true,
          status: true,
          paymentMethod: true,
          grossAmountMinor: true,
          feeMinor: true,
          taxMinor: true,
          currency: true,
          provider: true,
          transactionDate: true,
          reconciliationStatus: true,
          rawData: true,
        },
      }),
      prisma.dispute.findMany({
        where: {
          organizationId: params.organizationId,
          status: { in: ["OPEN", "UNDER_REVIEW", "EVIDENCE_SUBMITTED"] },
        },
        select: {
          amountMinor: true,
          currency: true,
        },
      }),
      prisma.refund.findMany({
        where: {
          organizationId: params.organizationId,
          status: { in: ["PROCESSED", "PENDING"] },
        },
        select: {
          amountMinor: true,
          currency: true,
          payment: {
            select: {
              amountMinor: true,
              feeMinor: true,
              taxMinor: true,
              method: true,
              currency: true,
            },
          },
        },
      }),
      prisma.externalPayout.findMany({
        where: {
          organizationId: params.organizationId,
          settlementStage: { notIn: ["SETTLEMENT_COMPLETED", "BANK_VERIFIED"] },
        },
        select: {
          provider: true,
          netAmountMinor: true,
          currency: true,
          initiatedAt: true,
          createdAt: true,
        },
      }),
      getFxRatesToBase(baseCurrency),
    ]);

  const distinctCurrencies = new Set<string>([baseCurrency]);
  const toBase = (amountMinor: number, srcCurrency: string): number => {
    const c = (srcCurrency || baseCurrency).trim().toUpperCase();
    distinctCurrencies.add(c);
    if (amountMinor === 0 || c === baseCurrency) return amountMinor;
    return convertToBaseCurrency(amountMinor, c, fxSnapshot).convertedAmountMinor;
  };

  let fixedBurn90dBaseMinor = 0;
  const fixedMonthsObserved = new Set<string>();
  let inputGstCreditMinor = 0;
  let marketingBurnMinor = 0;
  let storeRentBurnMinor = 0;
  let totalStoreCapexMinor = 0;
  let logisticsPackagingBurnMinor = 0;
  const storeRentMap = new Map<string, number>();
  const storeCapexMap = new Map<string, number>();

  for (const exp of allExpenses) {
    const expBase = toBase(exp.amountMinor, exp.currency);
    const descLower = `${exp.vendor} ${exp.description || ""}`.toLowerCase();
    inputGstCreditMinor += toBase(exp.taxMinor, exp.currency);

    const storeMatch = exp.description?.match(/\[Store:\s*([^\]]+)\]/i);
    const storeKey = storeMatch?.[1]?.trim() || "Primary Flagship";

    if (exp.category === "MARKETING") {
      marketingBurnMinor += expBase;
    }
    if (exp.category === "RENT") {
      storeRentBurnMinor += expBase;
      storeRentMap.set(storeKey, (storeRentMap.get(storeKey) || 0) + expBase);
    }
    if (
      exp.category === "EQUIPMENT" &&
      (descLower.includes("capex") || descLower.includes("fit-out") || descLower.includes("store"))
    ) {
      totalStoreCapexMinor += expBase;
      storeCapexMap.set(storeKey, (storeCapexMap.get(storeKey) || 0) + expBase);
    }
    if (
      descLower.includes("packag") ||
      descLower.includes("courier") ||
      descLower.includes("shipping") ||
      descLower.includes("logistics") ||
      descLower.includes("freight") ||
      descLower.includes("rto")
    ) {
      logisticsPackagingBurnMinor += expBase;
    }
    if (exp.expenseDate >= since90d && FIXED_OVERHEAD_CATEGORIES.has(exp.category)) {
      fixedBurn90dBaseMinor += expBase;
      fixedMonthsObserved.add(exp.expenseDate.toISOString().slice(0, 7));
    }
  }

  // Divide by distinct active calendar months in trailing 90d window (1..3) for accurate burn rate
  const observedBurnMonths = Math.max(1, Math.min(3, fixedMonthsObserved.size));
  const monthlyFixedBurnMinor =
    fixedBurn90dBaseMinor > 0 ? Math.round(fixedBurn90dBaseMinor / observedBurnMonths) : 0;

  // Also include retained store credits from cancelled bespoke orders
  const cancelledCreditInvoices = await prisma.invoice.findMany({
    where: {
      organizationId: params.organizationId,
      invoiceStatus: "CANCELLED",
      billingSnapshot: { path: ["kind"], equals: "BESPOKE_COUTURE" },
    },
    select: { currency: true, billingSnapshot: true },
  });

  let totalStoreCreditMinor = 0;
  for (const cInv of cancelledCreditInvoices) {
    const snap =
      cInv.billingSnapshot &&
      typeof cInv.billingSnapshot === "object" &&
      !Array.isArray(cInv.billingSnapshot)
        ? (cInv.billingSnapshot as Record<string, unknown>)
        : {};
    if (typeof snap.storeCreditMinor === "number" && snap.storeCreditMinor > 0) {
      totalStoreCreditMinor += toBase(snap.storeCreditMinor, cInv.currency);
    }
  }

  let coutureOrderCount = 0;
  let totalBookedMinor = 0;
  let upfrontCollectedMinor = 0;
  let pendingReceivablesMinor = 0;
  let trackedCogsCount = 0;
  let totalCogsMinor = 0;
  let totalCogsPreTaxRevenueMinor = 0;
  let cogsAlertCount = 0;
  let totalResellerSavingsMinor = 0;
  let totalResellerCommissionPaidMinor = 0;
  let outputGstMinor = 0;
  let exportZeroRatedRevenueMinor = 0;
  let domesticTaxableRevenueMinor = 0;
  let discountErosionMinor = 0;
  let totalInvoiceBaseMinor = 0;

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
      rentMinor: number;
      capexMinor: number;
      netMarginMinor: number;
      estimatedPaybackMonths: number | null;
    }
  >();

  for (const inv of invoices) {
    const invTaxBase = toBase(inv.taxMinor, inv.currency);
    const invAmountBase = toBase(inv.amountMinor, inv.currency);
    const invDiscountBase = toBase(inv.discountMinor, inv.currency);
    const invPaidBase = toBase(inv.amountPaidMinor, inv.currency);
    const invPendingBase = Math.max(0, invAmountBase - invPaidBase);

    outputGstMinor += invTaxBase;
    discountErosionMinor += invDiscountBase;
    totalInvoiceBaseMinor += invAmountBase;

    if (invTaxBase === 0 || inv.currency.toUpperCase() !== baseCurrency) {
      exportZeroRatedRevenueMinor += invAmountBase;
    } else {
      domesticTaxableRevenueMinor += invAmountBase;
    }

    const snap =
      inv.billingSnapshot &&
      typeof inv.billingSnapshot === "object" &&
      !Array.isArray(inv.billingSnapshot)
        ? (inv.billingSnapshot as Record<string, unknown>)
        : {};

    if (snap.kind !== "BESPOKE_COUTURE") {
      pendingReceivablesMinor += invPendingBase;
      continue;
    }

    coutureOrderCount += 1;
    totalBookedMinor += invAmountBase;
    upfrontCollectedMinor += invPaidBase;
    pendingReceivablesMinor += invPendingBase;

    if (typeof snap.storeCreditMinor === "number" && snap.storeCreditMinor > 0) {
      totalStoreCreditMinor += toBase(snap.storeCreditMinor, inv.currency);
    }

    const salesChannel =
      typeof snap.salesChannel === "string" ? snap.salesChannel : "DIRECT_STUDIO";
    const cogsMinorInput =
      typeof snap.cogsMinor === "number" ? toBase(snap.cogsMinor, inv.currency) : 0;
    const commissionBpsInput =
      typeof snap.resellerCommissionBps === "number" ? snap.resellerCommissionBps : null;

    const econ = computeCoutureUnitEconomics({
      totalMinor: invAmountBase,
      taxMinor: invTaxBase,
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
    ch.bookedMinor += invAmountBase;
    ch.collectedMinor += invPaidBase;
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
      rentMinor: 0,
      capexMinor: 0,
      netMarginMinor: 0,
      estimatedPaybackMonths: null,
    };
    tr.orderCount += 1;
    tr.bookedMinor += invAmountBase;
    tr.collectedMinor += invPaidBase;
    tr.cogsMinor += econ.cogsMinor;
    tr.netMarginMinor += econ.estimatedNetProfitMinor;
    trunkMap.set(tag, tr);
  }

  // Allocate store rent & fit-out CapEx against showroom / trunk-show units
  for (const [storeName, rentMinor] of storeRentMap.entries()) {
    const existing = trunkMap.get(storeName) || {
      eventTag: storeName,
      orderCount: 0,
      bookedMinor: 0,
      collectedMinor: 0,
      cogsMinor: 0,
      rentMinor: 0,
      capexMinor: 0,
      netMarginMinor: 0,
      estimatedPaybackMonths: null,
    };
    existing.rentMinor += rentMinor;
    existing.netMarginMinor -= rentMinor;
    trunkMap.set(storeName, existing);
  }
  for (const [storeName, capexMinor] of storeCapexMap.entries()) {
    const existing = trunkMap.get(storeName) || {
      eventTag: storeName,
      orderCount: 0,
      bookedMinor: 0,
      collectedMinor: 0,
      cogsMinor: 0,
      rentMinor: 0,
      capexMinor: 0,
      netMarginMinor: 0,
      estimatedPaybackMonths: null,
    };
    existing.capexMinor += capexMinor;
    trunkMap.set(storeName, existing);
  }
  for (const tr of trunkMap.values()) {
    if (tr.capexMinor > 0 && tr.netMarginMinor > 0) {
      const monthlyMargin = tr.netMarginMinor / observedBurnMonths;
      tr.estimatedPaybackMonths =
        monthlyMargin > 0 ? Math.round((tr.capexMinor / monthlyMargin) * 10) / 10 : null;
    }
  }

  let totalTxSuccessBaseMinor = 0;
  let totalTxFeeBaseMinor = 0;
  let prepaidVolumeMinor = 0;
  let codVolumeMinor = 0;
  let unremittedCodMinor = 0;
  let delayedCodOver7dMinor = 0;
  let codRtoCount = 0;
  let ndrAuditCount = 0;
  let returnRefundLossMinor = 0;
  let sunkRefundGatewayFeesMinor = 0;
  let crossBorderVolumeMinor = 0;
  let crossBorderGatewayFeesMinor = 0;
  let marketplaceVolumeMinor = 0;
  let marketplaceExtCommissionMinor = 0;

  const isMarketplaceProvider = (provLower: string) =>
    /nykaa|pernia|myntra|ajio|amazon|reseller|aza|ogaan/i.test(provLower);

  for (const tx of allExtTxs) {
    const grossBase = toBase(tx.grossAmountMinor, tx.currency);
    const feeBase = toBase(tx.feeMinor, tx.currency);
    const taxBase = toBase(tx.taxMinor, tx.currency);
    const methodUpper = (tx.paymentMethod || "").toUpperCase();
    const provLower = (tx.provider || "").toLowerCase();
    const rawStr = tx.rawData ? JSON.stringify(tx.rawData).toLowerCase() : "";
    const isCod =
      methodUpper === "COD" ||
      provLower.includes("shiprocket") ||
      provLower.includes("delhivery");
    const ageDays = Math.floor((nowMs - tx.transactionDate.getTime()) / 86_400_000);
    const isRefund =
      tx.transactionType === "REFUND" ||
      tx.status === "REFUNDED" ||
      tx.status === "PARTIALLY_REFUNDED";

    if (isCod && (tx.status === "FAILED" || tx.status === "CANCELLED" || isRefund || rawStr.includes("rto") || rawStr.includes("ndr"))) {
      codRtoCount += 1;
      if (tx.status === "FAILED" || rawStr.includes("ndr") || rawStr.includes("unreachable")) {
        ndrAuditCount += 1;
      }
    }

    if (isCod && tx.status === "PENDING") {
      unremittedCodMinor += grossBase;
      if (ageDays > 7) {
        delayedCodOver7dMinor += grossBase;
      }
    }

    if (tx.status !== "SUCCESSFUL" && !isRefund) {
      continue;
    }

    if (isRefund) {
      returnRefundLossMinor += grossBase;
      sunkRefundGatewayFeesMinor += feeBase + taxBase;
    } else {
      totalTxSuccessBaseMinor += grossBase;
      totalTxFeeBaseMinor += feeBase;
      if (isCod) {
        codVolumeMinor += grossBase;
        if (tx.reconciliationStatus === "UNRECONCILED" && ageDays > 7) {
          unremittedCodMinor += grossBase;
          delayedCodOver7dMinor += grossBase;
        }
      } else {
        prepaidVolumeMinor += grossBase;
      }
      if (isMarketplaceProvider(provLower)) {
        marketplaceVolumeMinor += grossBase;
        marketplaceExtCommissionMinor += feeBase;
      }
      if (tx.currency.toUpperCase() !== baseCurrency) {
        crossBorderVolumeMinor += grossBase;
        crossBorderGatewayFeesMinor += feeBase;
      }
    }
  }

  for (const r of internalRefunds) {
    const refBase = toBase(r.amountMinor, r.currency);
    returnRefundLossMinor += refBase;
    if (r.payment && r.payment.amountMinor > 0) {
      const ratio = Math.min(1, r.amountMinor / r.payment.amountMinor);
      const origFeeBase = toBase(r.payment.feeMinor + r.payment.taxMinor, r.payment.currency);
      sunkRefundGatewayFeesMinor += Math.round(origFeeBase * ratio);
    }
  }

  // Fallback conservative 2.36% (2% + 18% GST) estimate on PSP refunds if gateway didn't populate retained fee line
  const storeCreditFeeSavingsMinor =
    sunkRefundGatewayFeesMinor > 0
      ? sunkRefundGatewayFeesMinor
      : Math.round(returnRefundLossMinor * 0.0236);

  // Average Indian fashion RTO forward+reverse logistics loss midpoint ~INR 425/parcel
  const rtoPerParcelBase = toBase(42_500, "INR");
  const estimatedRtoLogisticsBleedMinor = codRtoCount * rtoPerParcelBase;

  let frozenDisputeMinor = 0;
  for (const d of openDisputes) {
    frozenDisputeMinor += toBase(d.amountMinor, d.currency);
  }
  const openDisputeCount = openDisputes.length;

  let delayedMarketplacePayoutsMinor = 0;
  for (const p of unsettledPayouts) {
    const refDate = p.initiatedAt ?? p.createdAt;
    const ageDays = Math.floor((nowMs - refDate.getTime()) / 86_400_000);
    if (ageDays > 15 || isMarketplaceProvider((p.provider || "").toLowerCase())) {
      delayedMarketplacePayoutsMinor += toBase(p.netAmountMinor, p.currency);
    }
  }
  const marketplaceCommissionMinor =
    totalResellerCommissionPaidMinor + marketplaceExtCommissionMinor;

  // Conservative Revenue-Based Working Capital benchmark (20% of verified prepaid volume, reduced for disputes)
  const verifiedPrepaidDenominator = Math.max(upfrontCollectedMinor, prepaidVolumeMinor);
  const rawWcCapacity = Math.round(verifiedPrepaidDenominator * 0.2);
  const eligibleWorkingCapitalMinor = Math.max(0, rawWcCapacity - frozenDisputeMinor);
  const t0CashUnlockPotentialMinor = unremittedCodMinor + delayedMarketplacePayoutsMinor;

  const totalRevenueDenominator = Math.max(totalInvoiceBaseMinor, totalTxSuccessBaseMinor);
  const codSharePct =
    totalTxSuccessBaseMinor > 0
      ? Math.round((codVolumeMinor / totalTxSuccessBaseMinor) * 1000) / 10
      : 0;
  const trueContributionNumerator =
    totalRevenueDenominator -
    totalCogsMinor -
    totalTxFeeBaseMinor -
    logisticsPackagingBurnMinor -
    marketingBurnMinor -
    returnRefundLossMinor -
    discountErosionMinor;
  const trueContributionMarginPct =
    totalRevenueDenominator > 0
      ? Math.round((trueContributionNumerator / totalRevenueDenominator) * 1000) / 10
      : 0;
  const returnRatePct =
    totalTxSuccessBaseMinor > 0
      ? Math.round((returnRefundLossMinor / totalTxSuccessBaseMinor) * 1000) / 10
      : 0;
  const crossBorderFeePct =
    crossBorderVolumeMinor > 0
      ? Math.round((crossBorderGatewayFeesMinor / crossBorderVolumeMinor) * 1000) / 10
      : 0;
  const storeRentToRevenuePct =
    totalRevenueDenominator > 0 && storeRentBurnMinor > 0
      ? Math.round((storeRentBurnMinor / totalRevenueDenominator) * 1000) / 10
      : 0;
  const storeRentAlert = storeRentToRevenuePct > 15;

  const averageCogsPercent =
    totalCogsPreTaxRevenueMinor > 0
      ? Math.round((totalCogsMinor / totalCogsPreTaxRevenueMinor) * 1000) / 10
      : 0;

  const netGstPayableMinor = Math.max(0, outputGstMinor - inputGstCreditMinor);
  const accumulatedItcRefundableMinor = Math.max(0, inputGstCreditMinor - outputGstMinor);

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
    currency: baseCurrency,
    hasMixedCurrencies: distinctCurrencies.size > 1,
    fxSource: fxSnapshot.source,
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
    observedBurnMonths,
    runwayMonthsConservative,
    runwayMonthsWithReceivables,
    outputGstMinor,
    inputGstCreditMinor,
    netGstPayableMinor,
    accumulatedItcRefundableMinor,
    exportZeroRatedRevenueMinor,
    domesticTaxableRevenueMinor,
    crossBorderVolumeMinor,
    crossBorderGatewayFeesMinor,
    crossBorderFeePct,
    marketingBurnMinor,
    discountErosionMinor,
    returnRefundLossMinor,
    returnRatePct,
    storeRentBurnMinor,
    storeRentToRevenuePct,
    storeRentAlert,
    prepaidVolumeMinor,
    codVolumeMinor,
    codSharePct,
    unremittedCodMinor,
    delayedCodOver7dMinor,
    codRtoCount,
    estimatedRtoLogisticsBleedMinor,
    ndrAuditCount,
    sunkRefundGatewayFeesMinor,
    storeCreditFeeSavingsMinor,
    frozenDisputeMinor,
    openDisputeCount,
    marketplaceVolumeMinor,
    marketplaceCommissionMinor,
    delayedMarketplacePayoutsMinor,
    eligibleWorkingCapitalMinor,
    t0CashUnlockPotentialMinor,
    logisticsPackagingBurnMinor,
    trueContributionMarginPct,
    totalStoreCapexMinor,
    channelBreakdown: Array.from(channelMap.values()).sort(
      (a, b) => b.bookedMinor - a.bookedMinor
    ),
    trunkShowBreakdown: Array.from(trunkMap.values()).sort(
      (a, b) => b.bookedMinor - a.bookedMinor
    ),
  };
}
