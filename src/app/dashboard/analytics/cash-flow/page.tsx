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
  Legend,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FinOpsAnalyticsShell } from "@/components/dashboard/finops-analytics-shell";
import { formatCompactMoney, formatMoney } from "@/lib/money";

export default function CashFlowAnalyticsPage() {
  return (
    <FinOpsAnalyticsShell
      title="Cash Flow & Settlement Velocity"
      description="Compare net customer collections, provider settlements, bank-verified payouts, and recorded expenses."
    >
      {(data) => {
        const c = data.targetCurrency;
        const s = data.summary;
        const divisor = Math.pow(10, data.currencyDecimals);
        const series = data.timeSeries.map((pt) => ({
          label: pt.label,
          settledMajor: Math.round((pt.settledMinor / divisor) * 100) / 100,
          expensesMajor: Math.round((pt.expensesMinor / divisor) * 100) / 100,
          collectedMajor: Math.round((pt.collectedMinor / divisor) * 100) / 100,
        }));

        return (
          <div className="space-y-5">
            <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Settled by Providers</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
                  {formatMoney(s.settledAmountMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Provider payout batches marked completed
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Bank-Verified Cash</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#16A36A]">
                  {formatMoney(s.bankVerifiedAmountMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Matched against verified bank statement imports
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Pending Provider Payouts</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#D97706]">
                  {formatMoney(s.pendingSettlementMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Captured or initiated, awaiting payout completion
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Recorded Outflows (Expenses)</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#DC4545]">
                  {formatMoney(s.recordedExpensesMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Manual & CSV-imported business expenses
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader className="pb-2">
                  <CardTitle>Settled Inflows vs Recorded Expenses ({c})</CardTitle>
                  <CardDescription>
                    Gross collected is tracked separately from provider settlements and bank-verified cash.
                  </CardDescription>
                </CardHeader>
                <CardContent className="h-72 pt-2">
                  {series.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-[#64748B]">
                      No cash flow entries recorded for the selected filters.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={series}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                        <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                        <YAxis stroke="#64748B" fontSize={11} />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: "11px" }} />
                        <Bar dataKey="collectedMajor" name={`Collected (${c})`} fill="#635BFF" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="settledMajor" name={`Settled (${c})`} fill="#16A36A" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="expensesMajor" name={`Expenses (${c})`} fill="#DC4545" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle>Expenses by Category</CardTitle>
                  <CardDescription>Verified outflow attribution</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 pt-2 text-xs">
                  {data.expenseCategoryBreakdown.length === 0 ? (
                    <p className="text-[#64748B]">No expenses recorded in this period.</p>
                  ) : (
                    data.expenseCategoryBreakdown.map((item) => (
                      <div
                        key={item.category}
                        className="flex items-center justify-between border-b border-[#E5E7EB] pb-2 last:border-0 last:pb-0"
                      >
                        <div>
                          <div className="font-medium text-[#172033]">{item.category}</div>
                          <div className="text-[11px] text-[#64748B]">{item.count} entry(s)</div>
                        </div>
                        <div className="nyx-num font-semibold text-[#172033]">
                          {formatCompactMoney(item.amountMinor, c)}
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        );
      }}
    </FinOpsAnalyticsShell>
  );
}
