"use client";

import React from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FinOpsAnalyticsShell } from "@/components/dashboard/finops-analytics-shell";
import { formatCompactMoney, formatMoney } from "@/lib/money";

export default function RevenueAnalyticsPage() {
  return (
    <FinOpsAnalyticsShell
      title="Revenue & Collection Trends"
      description="Recognized invoice & non-invoice revenue separated cleanly from gross collected volume and refunds."
    >
      {(data) => {
        const c = data.targetCurrency;
        const s = data.summary;
        const divisor = Math.pow(10, data.currencyDecimals);
        const series = data.timeSeries.map((pt) => ({
          label: pt.label,
          collectedMajor: Math.round((pt.collectedMinor / divisor) * 100) / 100,
          refundsMajor: Math.round((pt.refundsMinor / divisor) * 100) / 100,
        }));

        return (
          <div className="space-y-5">
            <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Recognized Revenue</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
                  {formatMoney(s.grossRevenueMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Invoiced + non-invoice payments less refunds
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Total Cash Collected</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
                  {formatMoney(s.totalCollectedMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  {s.successfulCount} successful payment(s)
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Refunds Issued</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#DC4545]">
                  {formatMoney(s.refundsMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  {s.refundsCount} refund record(s)
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-[#64748B]">Outstanding Invoices</div>
                <div className="nyx-num mt-1 text-xl font-semibold text-[#D97706]">
                  {formatMoney(s.outstandingInvoicesMinor, c)}
                </div>
                <div className="mt-1 text-[11px] text-[#64748B]">
                  Issued/overdue unpaid balances (not yet cash)
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader className="pb-2">
                  <CardTitle>Daily Collections vs Refunds ({c})</CardTitle>
                  <CardDescription>Verified transactions grouped by calendar day</CardDescription>
                </CardHeader>
                <CardContent className="h-72 pt-2">
                  {series.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-[#64748B]">
                      No payment activity recorded for the selected filters.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={series}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                        <XAxis dataKey="label" stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
                        <Tooltip />
                        <Area
                          type="monotone"
                          dataKey="collectedMajor"
                          name={`Collected (${c})`}
                          stroke="#635BFF"
                          fill="#635BFF"
                          fillOpacity={0.14}
                          strokeWidth={2}
                        />
                        <Area
                          type="monotone"
                          dataKey="refundsMajor"
                          name={`Refunds (${c})`}
                          stroke="#DC4545"
                          fill="#DC4545"
                          fillOpacity={0.1}
                          strokeWidth={1.5}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle>Collections by Provider</CardTitle>
                  <CardDescription>Provider split & capture rate</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 pt-2">
                  {data.providerBreakdown.length === 0 ? (
                    <p className="text-xs text-[#64748B]">No provider activity in range.</p>
                  ) : (
                    <>
                      <div className="h-40">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={data.providerBreakdown.map((p) => ({
                              provider: p.provider,
                              collectedMajor: Math.round((p.volumeMinor / divisor) * 100) / 100,
                            }))}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                            <XAxis dataKey="provider" stroke="#64748B" fontSize={10} />
                            <YAxis stroke="#64748B" fontSize={10} />
                            <Tooltip />
                            <Bar dataKey="collectedMajor" name={`Collected (${c})`} fill="#635BFF" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-2 border-t border-[#E5E7EB] pt-2.5 text-xs">
                        {data.providerBreakdown.map((p) => (
                          <div key={p.provider} className="flex items-center justify-between">
                            <div>
                              <span className="font-medium text-[#172033]">{p.provider}</span>
                              <span className="ml-1.5 text-[11px] text-[#64748B]">
                                ({p.successRate}% · {p.count} txns)
                              </span>
                            </div>
                            <span className="nyx-num font-semibold text-[#172033]">
                              {formatCompactMoney(p.volumeMinor, c)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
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
