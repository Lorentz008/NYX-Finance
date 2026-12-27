"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { formatMoney } from "@nyx/financial-core";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export interface IntelligenceResponse {
  targetCurrency: string;
  currencyDecimals: number;
  availableCurrencies: string[];
  hasMixedCurrencies: boolean;
  consolidatedBaseSummary?: {
    baseCurrency: string;
    currencyDecimals: number;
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
  window: {
    range: string;
    startDate: string | null;
    endDate: string | null;
  };
  summary: {
    totalCollectedMinor: number;
    netCollectedMinor: number;
    grossRevenueMinor: number;
    refundsMinor: number;
    refundsCount: number;
    processingFeesMinor: number;
    settledAmountMinor: number;
    bankVerifiedAmountMinor: number;
    pendingSettlementMinor: number;
    outstandingInvoicesMinor: number;
    recordedExpensesMinor: number;
    estimatedOperatingProfitMinor: number;
    successfulCount: number;
    failedCount: number;
    pendingCount: number;
    successRate: number;
    unreconciledCount: number;
    discrepanciesCount: number;
    matchPercentage: number;
  };
  providerBreakdown: Array<{
    provider: string;
    volumeMinor: number;
    feesMinor: number;
    refundsMinor: number;
    netMinor: number;
    count: number;
    successfulCount: number;
    successRate: number;
  }>;
  methodBreakdown: Array<{
    method: string;
    volumeMinor: number;
    count: number;
  }>;
  expenseCategoryBreakdown: Array<{
    category: string;
    count: number;
    amountMinor: number;
  }>;
  timeSeries: Array<{
    label: string;
    collectedMinor: number;
    refundsMinor: number;
    feesMinor: number;
    settledMinor: number;
    expensesMinor: number;
  }>;
}

interface FinOpsAnalyticsShellProps {
  title: string;
  description: string;
  children: (data: IntelligenceResponse) => React.ReactNode;
}

export function FinOpsAnalyticsShell({
  title,
  description,
  children,
}: FinOpsAnalyticsShellProps) {
  const [range, setRange] = useState("90d");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [provider, setProvider] = useState("ALL");
  const [currency, setCurrency] = useState("ALL");

  const { data, isLoading, error } = useQuery<IntelligenceResponse>({
    queryKey: ["analytics-intelligence", range, startDate, endDate, provider, currency],
    queryFn: async () => {
      const qs = new URLSearchParams({ range });
      if (range === "custom" && startDate) qs.set("startDate", startDate);
      if (range === "custom" && endDate) qs.set("endDate", endDate);
      if (provider !== "ALL") qs.set("provider", provider);
      if (currency !== "ALL") qs.set("currency", currency);
      const res = await fetch(`/api/v1/analytics/intelligence?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to load financial intelligence");
      return res.json();
    },
  });

  function handleExportCsv() {
    const qs = new URLSearchParams({ type: "profit_and_cashflow", range, format: "excel" });
    if (range === "custom" && startDate) qs.set("startDate", startDate);
    if (range === "custom" && endDate) qs.set("endDate", endDate);
    if (provider !== "ALL") qs.set("provider", provider);
    if (currency !== "ALL") qs.set("currency", currency);
    window.location.href = `/api/v1/reports/export?${qs.toString()}`;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">{title}</h1>
          <p className="text-xs text-[#64748B]">{description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-36">
            <Select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Date range">
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="this_month">This month</option>
              <option value="last_month">Last month</option>
              <option value="year">This year</option>
              <option value="all">All time</option>
              <option value="custom">Custom range</option>
            </Select>
          </div>
          {range === "custom" && (
            <>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-9 w-36 text-xs"
                aria-label="Start date"
              />
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-9 w-36 text-xs"
                aria-label="End date"
              />
            </>
          )}
          <div className="w-32">
            <Select value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Provider">
              <option value="ALL">All providers</option>
              <option value="RAZORPAY">Razorpay</option>
              <option value="STRIPE">Stripe</option>
              <option value="CSV_UPLOAD">CSV Import</option>
              <option value="MOCK">Sandbox Mock</option>
            </Select>
          </div>
          {(data?.availableCurrencies.length ?? 0) > 0 && (
            <div className="w-24">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                <option value="ALL">{data?.targetCurrency ?? "Currency"}</option>
                {data!.availableCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <Button size="sm" variant="secondary" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" /> Export Statement
          </Button>
        </div>
      </div>

      {data?.hasMixedCurrencies && currency === "ALL" && (
        <div className="space-y-2 rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
          <div>
            Multiple currencies detected ({data.availableCurrencies.join(", ")}). Primary cards below show{" "}
            <span className="font-semibold">{data.targetCurrency}</span> only — original amounts are never silently mixed.
          </div>
          {data.consolidatedBaseSummary && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#D97706]/20 pt-2 text-[11px] text-[#78350F]">
              <span className="font-semibold">
                FX Consolidated ({data.consolidatedBaseSummary.baseCurrency}):
              </span>
              <span>
                Collected{" "}
                <strong>
                  {formatMoney(
                    data.consolidatedBaseSummary.totalCollectedMinor,
                    data.consolidatedBaseSummary.baseCurrency
                  )}
                </strong>
              </span>
              <span>
                Net{" "}
                <strong>
                  {formatMoney(
                    data.consolidatedBaseSummary.netCollectedMinor,
                    data.consolidatedBaseSummary.baseCurrency
                  )}
                </strong>
              </span>
              <span>
                Operating Profit{" "}
                <strong>
                  {formatMoney(
                    data.consolidatedBaseSummary.estimatedOperatingProfitMinor,
                    data.consolidatedBaseSummary.baseCurrency
                  )}
                </strong>
              </span>
              <span className="text-[#92400E]/80">
                ({data.consolidatedBaseSummary.fxSource === "frankfurter_ecb" ? "ECB live reference rates" : "Reference FX rates"})
              </span>
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <div className="h-24 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
          <div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
        </div>
      ) : error || !data ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#DC4545]">
            Failed to load financial intelligence metrics. Please refresh.
          </CardContent>
        </Card>
      ) : (
        children(data)
      )}
    </div>
  );
}
