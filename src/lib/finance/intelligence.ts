import type { Prisma } from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { syncGatewayPaymentsToUnifiedInbox } from "@/lib/payments/unified-sync";
import {
  convertToBaseCurrency,
  getFxRatesToBase,
  type FxRatesSnapshot,
} from "@/lib/finance/fx";

export interface DateWindowResult {
  range: string;
  startDate: Date | null;
  endDate: Date | null;
}

export function resolveFinOpsDateWindow(
  range: string = "30d",
  startDateParam?: string | null,
  endDateParam?: string | null
): DateWindowResult {
  const now = new Date();
  const normalized = range.toLowerCase();

  if (normalized === "custom" || (startDateParam && endDateParam)) {
    const start = startDateParam ? new Date(startDateParam) : null;
    const end = endDateParam ? new Date(endDateParam) : null;
    if (end && !Number.isNaN(end.getTime())) {
      end.setUTCHours(23, 59, 59, 999);
    }
    return {
      range: "custom",
      startDate: start && !Number.isNaN(start.getTime()) ? start : null,
      endDate: end && !Number.isNaN(end.getTime()) ? end : null,
    };
  }

  if (normalized === "today") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return { range: "today", startDate: start, endDate: now };
  }
  if (normalized === "yesterday") {
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 23, 59, 59, 999));
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
    return { range: "yesterday", startDate: start, endDate: end };
  }
  if (normalized === "this_month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { range: "this_month", startDate: start, endDate: now };
  }
  if (normalized === "last_month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
    return { range: "last_month", startDate: start, endDate: end };
  }
  if (normalized === "year" || normalized === "365d") {
    return { range: normalized, startDate: new Date(now.getTime() - 365 * 86_400_000), endDate: now };
  }
  if (normalized === "90d") {
    return { range: "90d", startDate: new Date(now.getTime() - 90 * 86_400_000), endDate: now };
  }
  if (normalized === "7d") {
    return { range: "7d", startDate: new Date(now.getTime() - 7 * 86_400_000), endDate: now };
  }
  if (normalized === "30d") {
    return { range: "30d", startDate: new Date(now.getTime() - 30 * 86_400_000), endDate: now };
  }

  return { range: "all", startDate: null, endDate: null };
}

export async function computeFinancialIntelligence(params: {
  organizationId: string;
  defaultCurrency: string;
  range?: string;
  startDate?: string | null;
  endDate?: string | null;
  provider?: string | null;
  currency?: string | null;
  fxSnapshot?: FxRatesSnapshot;
}) {
  await syncGatewayPaymentsToUnifiedInbox(params.organizationId);

  const window = resolveFinOpsDateWindow(
    params.range || "30d",
    params.startDate,
    params.endDate
  );

  const [txCurrencies, invCurrencies, expCurrencies, payoutCurrencies] = await Promise.all([
    prisma.externalTransaction.findMany({
      where: { organizationId: params.organizationId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    prisma.invoice.findMany({
      where: { organizationId: params.organizationId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    prisma.expense.findMany({
      where: { organizationId: params.organizationId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    prisma.externalPayout.findMany({
      where: { organizationId: params.organizationId },
      distinct: ["currency"],
      select: { currency: true },
    }),
  ]);

  const currencySet = new Set<string>([params.defaultCurrency.toUpperCase()]);
  for (const r of [...txCurrencies, ...invCurrencies, ...expCurrencies, ...payoutCurrencies]) {
    currencySet.add(r.currency.toUpperCase());
  }
  const availableCurrencies = Array.from(currencySet);
  const requestedCurr = params.currency?.trim().toUpperCase();
  const targetCurrency =
    requestedCurr && requestedCurr !== "ALL"
      ? requestedCurr
      : params.defaultCurrency.toUpperCase();

  const providerFilter =
    params.provider && params.provider.toLowerCase() !== "all"
      ? params.provider.toLowerCase()
      : undefined;

  const dateWhere: Prisma.DateTimeFilter | undefined =
    window.startDate || window.endDate
      ? {
          ...(window.startDate ? { gte: window.startDate } : {}),
          ...(window.endDate ? { lte: window.endDate } : {}),
        }
      : undefined;

  const [transactions, payouts, legacySettlements, invoices, expenses, latestRun] =
    await Promise.all([
      prisma.externalTransaction.findMany({
        where: {
          organizationId: params.organizationId,
          currency: targetCurrency,
          ...(providerFilter ? { provider: providerFilter } : {}),
          ...(dateWhere ? { transactionDate: dateWhere } : {}),
        },
        orderBy: { transactionDate: "asc" },
      }),
      prisma.externalPayout.findMany({
        where: {
          organizationId: params.organizationId,
          currency: targetCurrency,
          ...(providerFilter ? { provider: providerFilter } : {}),
          ...(dateWhere ? { createdAt: dateWhere } : {}),
        },
      }),
      prisma.settlement.findMany({
        where: {
          organizationId: params.organizationId,
          currency: targetCurrency,
          status: "SETTLED",
          ...(dateWhere ? { settledAt: dateWhere } : {}),
        },
      }),
      prisma.invoice.findMany({
        where: {
          organizationId: params.organizationId,
          currency: targetCurrency,
          invoiceStatus: { not: "CANCELLED" },
        },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: params.organizationId,
          currency: targetCurrency,
          ...(dateWhere ? { expenseDate: dateWhere } : {}),
        },
      }),
      prisma.reconciliationRun.findFirst({
        where: { organizationId: params.organizationId },
        orderBy: { startedAt: "desc" },
      }),
    ]);

  let totalCollectedMinor = 0;
  let refundsMinor = 0;
  let refundsCount = 0;
  let processingFeesMinor = 0;
  let successfulCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  let nonInvoiceCollectedMinor = 0;
  let unreconciledCount = 0;
  let discrepanciesCount = 0;

  const providerMap = new Map<
    string,
    {
      provider: string;
      count: number;
      successfulCount: number;
      volumeMinor: number;
      feesMinor: number;
      refundsMinor: number;
      netMinor: number;
    }
  >();

  const methodMap = new Map<string, { method: string; count: number; volumeMinor: number }>();
  const seriesMap = new Map<
    string,
    {
      label: string;
      collectedMinor: number;
      refundsMinor: number;
      feesMinor: number;
      settledMinor: number;
      expensesMinor: number;
    }
  >();

  const ensureSeries = (label: string) => {
    let entry = seriesMap.get(label);
    if (!entry) {
      entry = {
        label,
        collectedMinor: 0,
        refundsMinor: 0,
        feesMinor: 0,
        settledMinor: 0,
        expensesMinor: 0,
      };
      seriesMap.set(label, entry);
    }
    return entry;
  };

  for (const tx of transactions) {
    const prov = providerMap.get(tx.provider) ?? {
      provider: tx.provider,
      count: 0,
      successfulCount: 0,
      volumeMinor: 0,
      feesMinor: 0,
      refundsMinor: 0,
      netMinor: 0,
    };

    if (tx.reconciliationStatus === "UNRECONCILED") unreconciledCount += 1;
    if (tx.reconciliationStatus === "DISCREPANCY") discrepanciesCount += 1;

    const bucketLabel = tx.transactionDate.toISOString().slice(0, 10);
    const pt = ensureSeries(bucketLabel);

    if (tx.transactionType === "REFUND" || tx.status === "REFUNDED") {
      const refAmt = Math.abs(tx.grossAmountMinor);
      refundsMinor += refAmt;
      refundsCount += 1;
      prov.refundsMinor += refAmt;
      pt.refundsMinor += refAmt;
    } else if (tx.transactionType === "PAYMENT") {
      prov.count += 1;
      if (tx.status === "SUCCESSFUL" || tx.status === "PARTIALLY_REFUNDED") {
        successfulCount += 1;
        totalCollectedMinor += tx.grossAmountMinor;
        const totalFee = tx.feeMinor + tx.taxMinor;
        processingFeesMinor += totalFee;
        if (!tx.invoiceId) {
          nonInvoiceCollectedMinor += tx.grossAmountMinor;
        }
        prov.successfulCount += 1;
        prov.volumeMinor += tx.grossAmountMinor;
        prov.feesMinor += totalFee;
        prov.netMinor += tx.grossAmountMinor - totalFee;

        pt.collectedMinor += tx.grossAmountMinor;
        pt.feesMinor += totalFee;

        const m = methodMap.get(tx.paymentMethod) ?? {
          method: tx.paymentMethod,
          count: 0,
          volumeMinor: 0,
        };
        m.count += 1;
        m.volumeMinor += tx.grossAmountMinor;
        methodMap.set(tx.paymentMethod, m);
      } else if (tx.status === "FAILED") {
        failedCount += 1;
      } else if (tx.status === "PENDING" || tx.status === "PROCESSING" || tx.status === "CREATED") {
        pendingCount += 1;
      }
    }

    providerMap.set(tx.provider, prov);
  }

  let expenseTotalMinor = 0;
  const expenseCatMap = new Map<string, { category: string; count: number; amountMinor: number }>();

  for (const exp of expenses) {
    expenseTotalMinor += exp.amountMinor;
    const cat = expenseCatMap.get(exp.category) ?? {
      category: exp.category,
      count: 0,
      amountMinor: 0,
    };
    cat.count += 1;
    cat.amountMinor += exp.amountMinor;
    expenseCatMap.set(exp.category, cat);

    const pt = ensureSeries(exp.expenseDate.toISOString().slice(0, 10));
    pt.expensesMinor += exp.amountMinor;
  }

  // Invoice metrics (issued in period vs overall unpaid)
  let invoicedInRangeMinor = 0;
  let outstandingInvoicesMinor = 0;
  for (const inv of invoices) {
    const inPeriod =
      (!window.startDate || inv.issueDate >= window.startDate) &&
      (!window.endDate || inv.issueDate <= window.endDate);
    if (inPeriod && inv.invoiceStatus !== "DRAFT") {
      invoicedInRangeMinor += inv.amountMinor;
    }
    if (["ISSUED", "PARTIALLY_PAID", "OVERDUE"].includes(inv.invoiceStatus)) {
      outstandingInvoicesMinor += Math.max(0, inv.amountMinor - inv.amountPaidMinor);
    }
  }

  const settledMinorFromPayouts = payouts
    .filter((p) =>
      ["SETTLEMENT_COMPLETED", "BANK_VERIFIED"].includes(p.settlementStage)
    );
  for (const p of settledMinorFromPayouts) {
    const dt = p.actualArrivalDate ?? p.initiatedAt ?? p.createdAt;
    const pt = ensureSeries(dt.toISOString().slice(0, 10));
    pt.settledMinor += p.netAmountMinor;
  }

  const extSettledMinor = settledMinorFromPayouts.reduce(
    (acc, p) => acc + p.netAmountMinor,
    0
  );
  const bankVerifiedAmountMinor = payouts
    .filter((p) => p.settlementStage === "BANK_VERIFIED")
    .reduce((acc, p) => acc + p.netAmountMinor, 0);
  const extPendingPayoutMinor = payouts
    .filter((p) =>
      ["PROVIDER_RECEIVED", "PROVIDER_CAPTURED", "SETTLEMENT_INITIATED"].includes(
        p.settlementStage
      )
    )
    .reduce((acc, p) => acc + p.netAmountMinor, 0);

  if (!providerFilter) {
    for (const s of legacySettlements) {
      const dt = s.settledAt ?? s.createdAt;
      const pt = ensureSeries(dt.toISOString().slice(0, 10));
      pt.settledMinor += s.netMinor;
    }
  }

  const legacySettledMinor = providerFilter
    ? 0
    : legacySettlements.reduce((acc, s) => acc + s.netMinor, 0);
  const settledAmountMinor = extSettledMinor + legacySettledMinor;

  const netCollectedMinor = totalCollectedMinor - refundsMinor - processingFeesMinor;
  const recognizedRevenueMinor = Math.max(
    0,
    invoicedInRangeMinor + nonInvoiceCollectedMinor - refundsMinor
  );
  const estimatedOperatingProfitMinor =
    netCollectedMinor - expenseTotalMinor;

  const totalPaymentAttempts = successfulCount + failedCount + pendingCount;
  const successRate =
    totalPaymentAttempts > 0
      ? Math.round((successfulCount / totalPaymentAttempts) * 1000) / 10
      : 0;

  const reconTotal = latestRun?.totalTransactions ?? 0;
  const matchPercentage =
    reconTotal > 0 ? Math.round(((latestRun?.matchedCount ?? 0) / reconTotal) * 1000) / 10 : 0;

  // Consolidated base-currency view across ALL currencies held by the organization
  const baseCurrency = params.defaultCurrency.trim().toUpperCase() || "USD";
  const hasForeignCurrencies = availableCurrencies.some((c) => c !== baseCurrency);

  let consolidatedBaseSummary: {
    baseCurrency: string;
    currencyDecimals: 0 | 2 | 3;
    fxSource: string;
    fxFetchedAt: string;
    fxRatesToBaseMicros: Record<string, number>;
    totalCollectedMinor: number;
    refundsMinor: number;
    processingFeesMinor: number;
    netCollectedMinor: number;
    settledAmountMinor: number;
    recordedExpensesMinor: number;
    estimatedOperatingProfitMinor: number;
    currencyBreakdown: Array<{
      currency: string;
      fxRateToBaseMicros: number;
      collectedOriginalMinor: number;
      collectedConvertedBaseMinor: number;
      refundsConvertedBaseMinor: number;
      feesConvertedBaseMinor: number;
      expensesConvertedBaseMinor: number;
    }>;
  };

  if (!hasForeignCurrencies && targetCurrency === baseCurrency && !params.fxSnapshot) {
    consolidatedBaseSummary = {
      baseCurrency,
      currencyDecimals: getCurrencyDecimals(baseCurrency),
      fxSource: "identity",
      fxFetchedAt: new Date().toISOString(),
      fxRatesToBaseMicros: { [baseCurrency]: 1_000_000 },
      totalCollectedMinor,
      refundsMinor,
      processingFeesMinor,
      netCollectedMinor,
      settledAmountMinor,
      recordedExpensesMinor: expenseTotalMinor,
      estimatedOperatingProfitMinor,
      currencyBreakdown:
        totalCollectedMinor > 0 || expenseTotalMinor > 0 || refundsMinor > 0
          ? [
              {
                currency: baseCurrency,
                fxRateToBaseMicros: 1_000_000,
                collectedOriginalMinor: totalCollectedMinor,
                collectedConvertedBaseMinor: totalCollectedMinor,
                refundsConvertedBaseMinor: refundsMinor,
                feesConvertedBaseMinor: processingFeesMinor,
                expensesConvertedBaseMinor: expenseTotalMinor,
              },
            ]
          : [],
    };
  } else {
    const fx = params.fxSnapshot ?? (await getFxRatesToBase(baseCurrency));
    const [allTx, allPayouts, allLegacySettlements, allExpenses] = await Promise.all([
      prisma.externalTransaction.findMany({
        where: {
          organizationId: params.organizationId,
          ...(providerFilter ? { provider: providerFilter } : {}),
          ...(dateWhere ? { transactionDate: dateWhere } : {}),
        },
        select: {
          currency: true,
          transactionType: true,
          status: true,
          grossAmountMinor: true,
          feeMinor: true,
          taxMinor: true,
        },
      }),
      prisma.externalPayout.findMany({
        where: {
          organizationId: params.organizationId,
          ...(providerFilter ? { provider: providerFilter } : {}),
          ...(dateWhere ? { createdAt: dateWhere } : {}),
        },
        select: { currency: true, settlementStage: true, netAmountMinor: true },
      }),
      prisma.settlement.findMany({
        where: {
          organizationId: params.organizationId,
          status: "SETTLED",
          ...(dateWhere ? { settledAt: dateWhere } : {}),
        },
        select: { currency: true, netMinor: true },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: params.organizationId,
          ...(dateWhere ? { expenseDate: dateWhere } : {}),
        },
        select: { currency: true, amountMinor: true },
      }),
    ]);

    const perCurrencyMap = new Map<
      string,
      {
        currency: string;
        fxRateToBaseMicros: number;
        collectedOriginalMinor: number;
        collectedConvertedBaseMinor: number;
        refundsConvertedBaseMinor: number;
        feesConvertedBaseMinor: number;
        expensesConvertedBaseMinor: number;
      }
    >();

    const ensureBucket = (curr: string) => {
      const upper = curr.trim().toUpperCase();
      let entry = perCurrencyMap.get(upper);
      if (!entry) {
        entry = {
          currency: upper,
          fxRateToBaseMicros: fx.ratesToBaseMicros[upper] ?? 1_000_000,
          collectedOriginalMinor: 0,
          collectedConvertedBaseMinor: 0,
          refundsConvertedBaseMinor: 0,
          feesConvertedBaseMinor: 0,
          expensesConvertedBaseMinor: 0,
        };
        perCurrencyMap.set(upper, entry);
      }
      return entry;
    };

    let baseCollected = 0;
    let baseRefunds = 0;
    let baseFees = 0;
    let baseSettled = 0;
    let baseExpenses = 0;

    for (const tx of allTx) {
      const curr = tx.currency.toUpperCase();
      const bucket = ensureBucket(curr);
      if (tx.transactionType === "REFUND" || tx.status === "REFUNDED") {
        const conv = convertToBaseCurrency(Math.abs(tx.grossAmountMinor), curr, fx);
        baseRefunds += conv.convertedAmountMinor;
        bucket.refundsConvertedBaseMinor += conv.convertedAmountMinor;
      } else if (
        tx.transactionType === "PAYMENT" &&
        (tx.status === "SUCCESSFUL" || tx.status === "PARTIALLY_REFUNDED")
      ) {
        const convGross = convertToBaseCurrency(tx.grossAmountMinor, curr, fx);
        const convFee = convertToBaseCurrency(tx.feeMinor + tx.taxMinor, curr, fx);
        baseCollected += convGross.convertedAmountMinor;
        baseFees += convFee.convertedAmountMinor;
        bucket.collectedOriginalMinor += tx.grossAmountMinor;
        bucket.collectedConvertedBaseMinor += convGross.convertedAmountMinor;
        bucket.feesConvertedBaseMinor += convFee.convertedAmountMinor;
      }
    }

    for (const p of allPayouts) {
      if (p.settlementStage === "SETTLEMENT_COMPLETED" || p.settlementStage === "BANK_VERIFIED") {
        baseSettled += convertToBaseCurrency(p.netAmountMinor, p.currency, fx).convertedAmountMinor;
      }
    }
    if (allPayouts.length === 0) {
      for (const s of allLegacySettlements) {
        baseSettled += convertToBaseCurrency(s.netMinor, s.currency, fx).convertedAmountMinor;
      }
    }

    for (const e of allExpenses) {
      const conv = convertToBaseCurrency(e.amountMinor, e.currency, fx);
      baseExpenses += conv.convertedAmountMinor;
      const bucket = ensureBucket(e.currency);
      bucket.expensesConvertedBaseMinor += conv.convertedAmountMinor;
    }

    const baseNet = baseCollected - baseRefunds - baseFees;
    consolidatedBaseSummary = {
      baseCurrency,
      currencyDecimals: getCurrencyDecimals(baseCurrency),
      fxSource: fx.source,
      fxFetchedAt: fx.fetchedAt,
      fxRatesToBaseMicros: fx.ratesToBaseMicros,
      totalCollectedMinor: baseCollected,
      refundsMinor: baseRefunds,
      processingFeesMinor: baseFees,
      netCollectedMinor: baseNet,
      settledAmountMinor: baseSettled,
      recordedExpensesMinor: baseExpenses,
      estimatedOperatingProfitMinor: baseNet - baseExpenses,
      currencyBreakdown: Array.from(perCurrencyMap.values()),
    };
  }

  return {
    targetCurrency,
    currencyDecimals: getCurrencyDecimals(targetCurrency),
    availableCurrencies,
    hasMixedCurrencies: availableCurrencies.length > 1,
    consolidatedBaseSummary,
    window: {
      range: window.range,
      startDate: window.startDate?.toISOString() ?? null,
      endDate: window.endDate?.toISOString() ?? null,
    },
    summary: {
      totalCollectedMinor,
      netCollectedMinor,
      grossRevenueMinor: recognizedRevenueMinor,
      refundsMinor,
      refundsCount,
      processingFeesMinor,
      settledAmountMinor,
      bankVerifiedAmountMinor,
      pendingSettlementMinor: extPendingPayoutMinor,
      outstandingInvoicesMinor,
      recordedExpensesMinor: expenseTotalMinor,
      estimatedOperatingProfitMinor,
      successfulCount,
      failedCount,
      pendingCount,
      successRate,
      unreconciledCount,
      discrepanciesCount,
      matchPercentage,
    },
    providerBreakdown: Array.from(providerMap.values()).map((p) => ({
      ...p,
      successRate: p.count > 0 ? Math.round((p.successfulCount / p.count) * 1000) / 10 : 0,
    })),
    methodBreakdown: Array.from(methodMap.values()),
    expenseCategoryBreakdown: Array.from(expenseCatMap.values()),
    timeSeries: Array.from(seriesMap.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    ),
  };
}
