"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import {
  Plus,
  Link2,
  Download,
  AlertCircle,
  Landmark,
  Activity,
  ArrowRight,
  Zap,
  CheckCircle2,
  ShieldCheck,
  Receipt,
  GitCompare,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCompactMoney, formatMoney } from "@/lib/money";
import { formatDate, formatPaymentMethod } from "@/lib/utils";

interface FinOpsSummary {
  targetCurrency: string;
  currencyDecimals: number;
  availableCurrencies: string[];
  hasMixedCurrencies: boolean;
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
}

interface OverviewResponse {
  organization: {
    id: string;
    name: string;
    currency: string;
    baseCurrency?: string;
    timezone?: string;
    mode: "TEST" | "LIVE";
    isDemo: boolean;
  };
  finops?: FinOpsSummary;
  metrics: {
    grossVolumeMinor: number;
    successfulVolumeMinor: number;
    netCollectedMinor: number;
    totalPaymentsCount: number;
    successfulPaymentsCount: number;
    failedPaymentsCount: number;
    totalRefundsMinor: number;
    refundsCount: number;
    pendingSettlementMinor: number;
    pendingSettlementCount: number;
    totalCustomers: number;
    avgTransactionMinor: number;
    successRate: number;
  };
  operationalHealth: {
    webhookDeliveryRate: number;
    webhookEventsSampled: number;
    avgApiLatencyMs: number;
    apiSuccessRate: number;
    openDisputesCount: number;
    activeApiKeysCount: number;
  };
  volumeSeries: Array<{
    label: string;
    volumeMinor: number;
    successfulCount: number;
    failedCount: number;
  }>;
  methodDistribution: Array<{
    method: string;
    volumeMinor: number;
    count: number;
  }>;
  recentTransactions: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    method: string;
    description: string | null;
    isSimulated: boolean;
    createdAt: string;
    customer: { id: string; name: string; email: string } | null;
  }>;
  failedAlerts: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    method: string;
    failureCode: string | null;
    failureReason: string | null;
    createdAt: string;
    customer: { id: string; name: string; email: string } | null;
  }>;
  recentSettlements: Array<{
    id: string;
    utr: string | null;
    netMinor: number;
    currency: string;
    status: string;
    paymentCount: number;
    createdAt: string;
  }>;
}

export default function DashboardOverviewPage() {
  const [range, setRange] = useState("90d");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [providerFilter, setProviderFilter] = useState("ALL");
  const [currencyFilter, setCurrencyFilter] = useState("ALL");
  const [simulating, setSimulating] = useState(false);
  const [settleConfirmOpen, setSettleConfirmOpen] = useState(false);
  const [settling, setSettling] = useState(false);
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery<OverviewResponse, Error & { code?: string }>({
    queryKey: ["overview", range, startDate, endDate, providerFilter, currencyFilter],
    // 4xx is deterministic (e.g. NO_ORGANIZATION after workspace deletion); retrying just delays the empty state.
    retry: (failureCount, err) => (err.code ? false : failureCount < 3),
    queryFn: async () => {
      const qs = new URLSearchParams({ range });
      if (range === "custom" && startDate) qs.set("startDate", startDate);
      if (range === "custom" && endDate) qs.set("endDate", endDate);
      if (providerFilter !== "ALL") qs.set("provider", providerFilter);
      if (currencyFilter !== "ALL") qs.set("currency", currencyFilter);
      const res = await fetch(`/api/v1/analytics/overview?${qs.toString()}`);
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        const err = new Error(
          errJson?.error?.message || "Failed to load overview metrics"
        ) as Error & { code?: string };
        err.code = errJson?.error?.code;
        throw err;
      }
      return res.json();
    },
  });

  const { data: coutureRunwayData } = useQuery<{
    runway: {
      currency: string;
      coutureOrderCount: number;
      totalBookedMinor: number;
      upfrontCollectedMinor: number;
      pendingReceivablesMinor: number;
      averageCogsPercent: number;
      cogsAlertCount: number;
      totalResellerSavingsMinor: number;
      runwayMonthsWithReceivables: number | null;
      netGstPayableMinor: number;
    };
  }>({
    queryKey: ["couture-runway-overview"],
    queryFn: async () => {
      const res = await fetch("/api/v1/analytics/couture-runway");
      if (!res.ok) throw new Error("Failed to load runway snapshot");
      return res.json();
    },
  });

  async function handleQuickSimulate() {
    setSimulating(true);
    try {
      const res = await fetch("/api/v1/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `quick_${Date.now()}`,
        },
        body: JSON.stringify({
          amountMinor: 149900,
          method: "UPI",
          customerName: "Quick Demo Buyer",
          customerEmail: "buyer@demo.nyxpay.dev",
          description: "Quick Sandbox Checkout (Demo)",
          simulateOutcome: "captured",
        }),
      });
      if (!res.ok) throw new Error("Failed to simulate payment");
      const activeCurr = data?.organization?.currency || "USD";
      toast.success(`Simulated ${formatMoney(149900, activeCurr)} sandbox payment captured`);
      await queryClient.invalidateQueries({ queryKey: ["overview"] });
    } catch {
      toast.error("Could not simulate payment");
    } finally {
      setSimulating(false);
    }
  }

  async function handleConfirmSettle() {
    setSettling(true);
    try {
      const res = await fetch("/api/v1/settlements", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Settlement failed");
      toast.success(`Settled ${json.settlement.paymentCount} payments in demo batch`);
      setSettleConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["overview"] });
      await queryClient.invalidateQueries({ queryKey: ["settlements"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No pending payments to settle");
    } finally {
      setSettling(false);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-5">
        <div className="h-9 w-56 animate-pulse rounded-lg bg-[#E5E7EB]" />
        <div className="h-24 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="h-80 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] lg:col-span-2" />
          <div className="h-80 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    const noWorkspace = error?.code === "NO_ORGANIZATION";
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <div className="text-sm font-semibold text-[#172033]">
            {noWorkspace ? "No Active Workspace" : "Unable to load dashboard metrics"}
          </div>
          <p className="mt-1 text-xs text-[#64748B]">
            {noWorkspace
              ? "Your previous workspace was closed. Create or select a workspace from the organization switcher in the top bar."
              : "Verify PostgreSQL connectivity and refresh the page."}
          </p>
        </CardContent>
      </Card>
    );
  }

  const finops = data.finops;
  const currency = finops?.targetCurrency || data.organization.currency || "USD";
  const decimals = finops?.currencyDecimals ?? 2;
  const divisor = Math.pow(10, decimals);
  const m = data.metrics;
  const f = finops?.summary;
  const health = data.operationalHealth;
  const chartSeries = data.volumeSeries.map((pt) => ({
    ...pt,
    volumeMajor: Math.round((pt.volumeMinor / divisor) * 100) / 100,
  }));

  return (
    <div className="space-y-5">
      <DemoBanner mode={data.organization.mode} isDemo={data.organization.isDemo} />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Overview</h1>
          <p className="text-xs text-[#64748B]">
            Real-time financial operations for{" "}
            <span className="font-medium text-[#172033]">{data.organization.name}</span>
            {data.organization.timezone ? ` · ${data.organization.timezone}` : ""}
          </p>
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
            <Select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              aria-label="Provider filter"
            >
              <option value="ALL">All providers</option>
              <option value="RAZORPAY">Razorpay</option>
              <option value="STRIPE">Stripe</option>
              <option value="PAYPAL">PayPal</option>
              <option value="SHOPIFY">Shopify</option>
              <option value="CSV_UPLOAD">CSV Import</option>
              <option value="MOCK">Sandbox Mock</option>
            </Select>
          </div>
          {(finops?.availableCurrencies.length ?? 0) > 0 && (
            <div className="w-24">
              <Select
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value)}
                aria-label="Currency filter"
              >
                <option value="ALL">{currency}</option>
                {finops!.availableCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {data.organization.mode === "TEST" && (
            <Button size="sm" onClick={handleQuickSimulate} disabled={simulating}>
              <Plus className="h-3.5 w-3.5" />
              {simulating ? "Simulating..." : "Simulate payment"}
            </Button>
          )}
          <Button asChild size="sm" variant={data.organization.mode === "LIVE" ? "default" : "secondary"}>
            <Link href="/dashboard/payment-links">
              <Link2 className="h-3.5 w-3.5" /> Payment link
            </Link>
          </Button>
        </div>
      </div>

      {finops?.hasMixedCurrencies && currencyFilter === "ALL" && (
        <div className="rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E]">
          Multiple currencies detected ({finops.availableCurrencies.join(", ")}). Metrics below isolate{" "}
          <span className="font-semibold">{currency}</span> records without combining different currencies.
        </div>
      )}

      {!data.organization.isDemo &&
        (f?.successfulCount ?? m.successfulPaymentsCount) === 0 &&
        (f?.totalCollectedMinor ?? m.grossVolumeMinor) === 0 && (
          <Card className="border-[#635BFF]/25 bg-[#F8F9FF]">
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-[#172033]">
                    Quick-Start Your {data.organization.name} Financial OS
                  </h2>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Configure your UPI VPA / Bank receiving details, connect Razorpay/Stripe or upload a CSV to populate live metrics and exports.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/dashboard/onboarding">1. Business Profile</Link>
                  </Button>
                  <Button asChild size="sm">
                    <Link href="/dashboard/settings">2. UPI / Bank &amp; Integrations</Link>
                  </Button>
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/dashboard/payment-links">3. Create Payment Link</Link>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

      {/* Unified Primary KPI Strip (4 Core Merchant Metrics) */}
      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-[#64748B]">Total Collected ({currency})</div>
          <div className="nyx-num mt-1.5 text-2xl font-semibold tracking-tight text-[#172033]">
            {formatMoney(f?.totalCollectedMinor ?? m.grossVolumeMinor, currency)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Net collected {formatCompactMoney(f?.netCollectedMinor ?? m.netCollectedMinor, currency)} · Fees{" "}
            {formatCompactMoney(f?.processingFeesMinor ?? 0, currency)}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-[#64748B]">Successful Payments</div>
          <div className="nyx-num mt-1.5 text-2xl font-semibold tracking-tight text-[#172033]">
            {f?.successfulCount ?? m.successfulPaymentsCount}
          </div>
          <div className="mt-1 text-[11px] text-[#16A36A] font-medium">
            {f?.successRate ?? m.successRate}% success · {f?.failedCount ?? m.failedPaymentsCount} failed ·{" "}
            {f?.refundsCount ?? m.refundsCount} refunds ({formatCompactMoney(f?.refundsMinor ?? m.totalRefundsMinor, currency)})
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-[#64748B]">Settled vs Bank Verified</div>
          <div className="nyx-num mt-1.5 text-2xl font-semibold tracking-tight text-[#172033]">
            {formatMoney(f?.settledAmountMinor ?? 0, currency)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Bank-verified {formatCompactMoney(f?.bankVerifiedAmountMinor ?? 0, currency)} · Pending{" "}
            {formatCompactMoney((f?.pendingSettlementMinor ?? 0) + m.pendingSettlementMinor, currency)}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-[#64748B]">Est. Operating Profit</div>
          <div
            className={`nyx-num mt-1.5 text-2xl font-semibold tracking-tight ${
              (f?.estimatedOperatingProfitMinor ?? 0) < 0 ? "text-[#DC4545]" : "text-[#172033]"
            }`}
          >
            {formatMoney(f?.estimatedOperatingProfitMinor ?? 0, currency)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Expenses {formatCompactMoney(f?.recordedExpensesMinor ?? 0, currency)} · Unpaid invoices{" "}
            {formatCompactMoney(f?.outstandingInvoicesMinor ?? 0, currency)}
          </div>
        </div>
      </div>

      {/* FinOps Quick Strip: Recognition, Reconciliation & Provider Mix */}
      {f && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Link
            href="/dashboard/analytics/revenue"
            className="flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5 transition-colors hover:border-[#635BFF]/40"
          >
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Recognized Revenue</div>
              <div className="nyx-num mt-0.5 text-sm font-semibold text-[#172033]">
                {formatMoney(f.grossRevenueMinor, currency)}
              </div>
            </div>
            <Receipt className="h-4 w-4 text-[#635BFF]" />
          </Link>

          <Link
            href="/dashboard/reconciliation"
            className="flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5 transition-colors hover:border-[#635BFF]/40"
          >
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Reconciliation Posture</div>
              <div className="nyx-num mt-0.5 text-sm font-semibold text-[#172033]">
                {f.unreconciledCount} unreconciled · {f.discrepanciesCount} discrepancies
              </div>
            </div>
            <GitCompare className="h-4 w-4 text-[#D97706]" />
          </Link>

          <Link
            href="/dashboard/analytics/profitability"
            className="flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5 transition-colors hover:border-[#635BFF]/40"
          >
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Providers Active in Window</div>
              <div className="mt-0.5 text-sm font-semibold text-[#172033]">
                {finops!.providerBreakdown.length > 0
                  ? finops!.providerBreakdown.map((p) => p.provider).join(" · ")
                  : "No transactions in range"}
              </div>
            </div>
            <ShieldCheck className="h-4 w-4 text-[#16A36A]" />
          </Link>
        </div>
      )}

      {coutureRunwayData?.runway && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-4 py-3 text-xs shadow-nyx">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Atelier Couture Orders</div>
              <div className="nyx-num font-semibold text-[#172033]">
                {coutureRunwayData.runway.coutureOrderCount} active (
                {formatMoney(
                  coutureRunwayData.runway.totalBookedMinor,
                  coutureRunwayData.runway.currency
                )}
                )
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Reseller Cut Saved</div>
              <div className="nyx-num font-semibold text-[#16A36A]">
                +{formatMoney(
                  coutureRunwayData.runway.totalResellerSavingsMinor,
                  coutureRunwayData.runway.currency
                )}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Avg COGS %</div>
              <div
                className={`nyx-num font-semibold ${
                  coutureRunwayData.runway.cogsAlertCount > 0 ? "text-[#DC4545]" : "text-[#172033]"
                }`}
              >
                {coutureRunwayData.runway.averageCogsPercent}%
                {coutureRunwayData.runway.cogsAlertCount > 0
                  ? ` (${coutureRunwayData.runway.cogsAlertCount} alert)`
                  : " (<30% target)"}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Runway w/ Milestones</div>
              <div className="nyx-num font-semibold text-[#635BFF]">
                {coutureRunwayData.runway.runwayMonthsWithReceivables !== null
                  ? `${coutureRunwayData.runway.runwayMonthsWithReceivables} mo`
                  : "No fixed burn logged"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild size="sm" variant="secondary">
              <Link href="/dashboard/analytics/profitability">Runway &amp; GST</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/dashboard/bridal-orders">Bridal Orders →</Link>
            </Button>
          </div>
        </div>
      )}

      {/* Main Asymmetric Workflow Grid */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Left 2/3: Volume Chart & Recent Transactions */}
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <div>
                <CardTitle>Payment Volume</CardTitle>
                <CardDescription>
                  Captured volume over selected window ({currency})
                </CardDescription>
              </div>
              <Link
                href="/dashboard/analytics"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#635BFF] hover:underline"
              >
                Full analytics <ArrowRight className="h-3 w-3" />
              </Link>
            </CardHeader>
            <CardContent className="pt-2">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries}>
                    <defs>
                      <linearGradient id="nyxLightVolume" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#635BFF" stopOpacity={0.18} />
                        <stop offset="95%" stopColor="#635BFF" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        borderColor: "#E5E7EB",
                        borderRadius: "8px",
                        fontSize: "12px",
                        color: "#172033",
                        boxShadow: "0 4px 12px rgba(15, 23, 42, 0.08)",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="volumeMajor"
                      name={`Volume (${currency})`}
                      stroke="#635BFF"
                      strokeWidth={2}
                      fill="url(#nyxLightVolume)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Payment Method Mix Compact Strip */}
              {data.methodDistribution.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#E5E7EB] pt-3 text-xs">
                  <span className="font-medium text-[#64748B]">By method:</span>
                  {data.methodDistribution.map((item) => (
                    <span key={item.method} className="text-[#172033]">
                      <span className="font-medium">{formatPaymentMethod(item.method)}</span>{" "}
                      <span className="nyx-num text-[#64748B]">
                        ({item.count} · {formatCompactMoney(item.volumeMinor, currency)})
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recent Transactions */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Recent Transactions</CardTitle>
                <CardDescription>Latest payment attempts in your ledger</CardDescription>
              </div>
              <Button asChild variant="secondary" size="sm">
                <Link href="/dashboard/transactions">View ledger</Link>
              </Button>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Method</th>
                    <th className="px-4 py-2.5 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F7F8FA]/80">
                      <td className="px-4 py-2.5">
                        <Link
                          href={`/dashboard/payments/${tx.id}`}
                          className="nyx-num font-semibold text-[#172033] hover:text-[#635BFF]"
                        >
                          {formatMoney(tx.amountMinor, tx.currency)}
                        </Link>
                        {tx.isSimulated && (
                          <span className="ml-1.5 rounded bg-[#FFFBEB] px-1 py-0.5 text-[9px] font-semibold text-[#B45309]">
                            TEST
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={tx.status} />
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#172033]">
                          {tx.customer?.name || "Guest"}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {tx.customer?.email || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-[#64748B]">
                        {formatPaymentMethod(tx.method)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#64748B]">
                        {formatDate(tx.createdAt, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>

        {/* Right 1/3: Workflows, Alerts, Settlements, Operational Health */}
        <div className="space-y-5">
          {/* Quick Actions */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-1.5">
                <Zap className="h-4 w-4 text-[#635BFF]" /> Quick Actions
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              <Button size="sm" variant="secondary" className="justify-start" onClick={handleQuickSimulate} disabled={simulating}>
                <Plus className="h-3.5 w-3.5 text-[#635BFF]" /> Simulate pay
              </Button>
              <Button asChild size="sm" variant="secondary" className="justify-start">
                <Link href="/dashboard/payment-links">
                  <Link2 className="h-3.5 w-3.5 text-[#635BFF]" /> New link
                </Link>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="justify-start"
                disabled={m.pendingSettlementCount === 0}
                onClick={() => setSettleConfirmOpen(true)}
              >
                <Landmark className="h-3.5 w-3.5 text-[#16A36A]" /> Settle batch
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="justify-start"
                onClick={() => {
                  window.location.href = "/api/v1/reports/export?type=unified_payments";
                }}
              >
                <Download className="h-3.5 w-3.5 text-[#64748B]" /> Export CSV
              </Button>
            </CardContent>
          </Card>

          {/* Failed Payment Alerts */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4 text-[#DC4545]" /> Failed Payment Alerts
              </CardTitle>
              <Link
                href="/dashboard/transactions?status=FAILED"
                className="text-[11px] font-medium text-[#635BFF] hover:underline"
              >
                View all
              </Link>
            </CardHeader>
            <CardContent className="space-y-2">
              {data.failedAlerts.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs text-[#64748B]">
                  <CheckCircle2 className="h-4 w-4 text-[#16A36A]" />
                  No failed payments in recent activity.
                </div>
              ) : (
                data.failedAlerts.map((f) => (
                  <Link
                    key={f.id}
                    href={`/dashboard/payments/${f.id}`}
                    className="block rounded-lg border border-[#DC4545]/20 bg-[#FEF2F2]/60 p-2.5 text-xs transition-colors hover:bg-[#FEF2F2]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#172033]">
                        {f.customer?.name || "Guest"} · {formatPaymentMethod(f.method)}
                      </span>
                      <span className="nyx-num font-semibold text-[#DC4545]">
                        {formatMoney(f.amountMinor, f.currency)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#991B1B]">
                      {f.failureCode || "DECLINED"} — {f.failureReason || "Issuer decline"}
                    </div>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          {/* Upcoming & Recent Settlements */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="flex items-center gap-1.5">
                <Landmark className="h-4 w-4 text-[#16A36A]" /> Upcoming Settlements
              </CardTitle>
              <Link
                href="/dashboard/settlements"
                className="text-[11px] font-medium text-[#635BFF] hover:underline"
              >
                Manage
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#64748B]">Next batch (Net)</span>
                  <span className="nyx-num font-semibold text-[#16A36A]">
                    {formatMoney(m.pendingSettlementMinor, currency)}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  {m.pendingSettlementCount} captured payment(s) queued
                </div>
              </div>

              {data.recentSettlements.slice(0, 3).map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between border-b border-[#E5E7EB] pb-2 text-xs last:border-0 last:pb-0"
                >
                  <div>
                    <div className="font-mono text-[11px] font-medium text-[#172033]">
                      {s.utr || s.id.slice(0, 12)}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {s.paymentCount} txns · {formatDate(s.createdAt)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="nyx-num font-medium text-[#172033]">
                      {formatMoney(s.netMinor, s.currency)}
                    </div>
                    <StatusBadge status={s.status} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Operational Health */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-1.5">
                <Activity className="h-4 w-4 text-[#635BFF]" /> Operational Health
              </CardTitle>
              <CardDescription>Live telemetry from your workspace</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">Webhook delivery rate</span>
                <span className="nyx-num font-semibold text-[#16A36A]">
                  {health.webhookDeliveryRate}% ({health.webhookEventsSampled} events)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">API success / latency</span>
                <span className="nyx-num font-medium text-[#172033]">
                  {health.apiSuccessRate}% · {health.avgApiLatencyMs}ms
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">Open disputes</span>
                <Link
                  href="/dashboard/disputes"
                  className={
                    health.openDisputesCount > 0
                      ? "nyx-num font-semibold text-[#D97706] hover:underline"
                      : "nyx-num font-medium text-[#172033]"
                  }
                >
                  {health.openDisputesCount} active
                </Link>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">Active API keys</span>
                <Link
                  href="/dashboard/api-keys"
                  className="nyx-num font-medium text-[#635BFF] hover:underline"
                >
                  {health.activeApiKeysCount} key(s)
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={settleConfirmOpen}
        onOpenChange={setSettleConfirmOpen}
        title="Run Demo Settlement Batch"
        description={`This will group ${m.pendingSettlementCount} unsettled captured payment(s) totaling ${formatMoney(m.pendingSettlementMinor, currency)} net into a simulated SETTLED batch.`}
        confirmLabel="Run Settlement"
        variant="default"
        loading={settling}
        onConfirm={handleConfirmSettle}
      />
    </div>
  );
}
