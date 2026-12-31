"use client";

import React from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FinOpsAnalyticsShell } from "@/components/dashboard/finops-analytics-shell";
import { CoutureUnitEconomicsCard } from "@/components/dashboard/couture-unit-economics-card";
import { GroupConsolidatedCard } from "@/components/dashboard/group-consolidated-card";
import { formatCompactMoney, formatMoney } from "@/lib/money";

export default function ProfitabilityAnalyticsPage() {
  return (
    <FinOpsAnalyticsShell
      title="Fees & Estimated Operating Profit"
      description="Breakdown of gross payment collections, processing fees, refunds, recorded expenses, and estimated operating margin."
    >
      {(data) => {
        const c = data.targetCurrency;
        const s = data.summary;
        const divisor = Math.pow(10, data.currencyDecimals);

        const waterfallData = [
          { stage: "Collected", amountMajor: Math.round((s.totalCollectedMinor / divisor) * 100) / 100 },
          { stage: "Fees", amountMajor: -Math.round((s.processingFeesMinor / divisor) * 100) / 100 },
          { stage: "Refunds", amountMajor: -Math.round((s.refundsMinor / divisor) * 100) / 100 },
          { stage: "Net Collected", amountMajor: Math.round((s.netCollectedMinor / divisor) * 100) / 100 },
          { stage: "Expenses", amountMajor: -Math.round((s.recordedExpensesMinor / divisor) * 100) / 100 },
          { stage: "Est. Profit", amountMajor: Math.round((s.estimatedOperatingProfitMinor / divisor) * 100) / 100 },
        ];

        const feePct =
          s.totalCollectedMinor > 0
            ? Math.round((s.processingFeesMinor / s.totalCollectedMinor) * 10000) / 100
            : 0;

        return (
          <div className="space-y-5">
            <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Net Collected</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
                  {formatMoney(s.netCollectedMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Gross collected minus fees & refunds
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Processing Fees</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#D97706]">
                  {formatMoney(s.processingFeesMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Effective fee rate: {feePct}% of gross collected
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Recorded Expenses</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#DC4545]">
                  {formatMoney(s.recordedExpensesMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Only recorded Manual/CSV entries included
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Est. Operating Profit</div>
                <div
                  className={`nyx-num mt-1 text-xl font-semibold ${
                    s.estimatedOperatingProfitMinor < 0 ? "text-[#DC4545]" : "text-[#16A36A]"
                  }`}
                >
                  {formatMoney(s.estimatedOperatingProfitMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Net collected minus recorded expenses (estimate)
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader className="pb-2">
                  <CardTitle>Margin Bridge ({c})</CardTitle>
                  <CardDescription>
                    How gross payment volume translates into estimated operating profit
                  </CardDescription>
                </CardHeader>
                <CardContent className="h-72 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={waterfallData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                      <XAxis dataKey="stage" stroke="#64748B" fontSize={11} />
                      <YAxis stroke="#64748B" fontSize={11} />
                      <Tooltip />
                      <Bar dataKey="amountMajor" name={`Amount (${c})`} fill="#635BFF" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle>Provider Fee Efficiency</CardTitle>
                  <CardDescription>Fees vs net amount per gateway</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 pt-2 text-xs">
                  {data.providerBreakdown.length === 0 ? (
                    <p className="text-[#64748B]">No provider fee data in range.</p>
                  ) : (
                    data.providerBreakdown.map((p) => {
                      const rate =
                        p.volumeMinor > 0
                          ? Math.round((p.feesMinor / p.volumeMinor) * 10000) / 100
                          : 0;
                      return (
                        <div
                          key={p.provider}
                          className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3"
                        >
                          <div className="flex items-center justify-between font-medium text-[#172033]">
                            <span>{p.provider}</span>
                            <span className="nyx-num text-[#D97706]">{rate}% fee</span>
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[11px] text-[#64748B]">
                            <span>Fees: {formatCompactMoney(p.feesMinor, c)}</span>
                            <span>Net: {formatCompactMoney(p.netMinor, c)}</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </div>

            <CoutureUnitEconomicsCard />
            <GroupConsolidatedCard />
          </div>
        );
      }}
    </FinOpsAnalyticsShell>
  );
}
