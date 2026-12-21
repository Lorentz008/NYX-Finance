"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { Download } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { DemoBanner } from "@/components/ui/empty-state";
import { formatMoney } from "@/lib/money";
import { formatPaymentMethod } from "@/lib/utils";

const COLORS = ["#635BFF", "#16A36A", "#D97706", "#0EA5E9", "#64748B", "#DC4545"];

interface AnalyticsData {
  organization: { currency: string };
  metrics: {
    grossVolumeMinor: number;
    successfulVolumeMinor: number;
    netCollectedMinor: number;
    providerFeesMinor: number;
    taxTotalMinor: number;
    subscriptionRevenueMinor: number;
    netSettledMinor: number;
    totalRefundsMinor: number;
    avgTransactionMinor: number;
    successRate: number;
    failureRate: number;
    refundRate: number;
    repeatCustomerRate: number;
    totalCustomers: number;
  };
  previousMetrics: {
    grossVolumeMinor: number;
    successfulVolumeMinor: number;
    netCollectedMinor: number;
    totalRefundsMinor: number;
    successRate: number;
    totalPaymentsCount: number;
  } | null;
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
}

export default function AnalyticsPage() {
  const [range, setRange] = useState("90d");
  const [granularity, setGranularity] = useState("daily");

  const { data, isLoading } = useQuery<AnalyticsData>({
    queryKey: ["analytics", range, granularity],
    queryFn: async () => {
      const res = await fetch(
        `/api/v1/analytics/overview?range=${range}&granularity=${granularity}`
      );
      if (!res.ok) throw new Error("Failed to fetch analytics");
      return res.json();
    },
  });

  if (isLoading || !data) {
    return <div className="h-80 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />;
  }

  const currency = data.organization.currency || "INR";
  const m = data.metrics;
  const series = data.volumeSeries.map((pt) => ({
    ...pt,
    volumeMajor: Math.round(pt.volumeMinor / 100),
  }));
  const pieData = data.methodDistribution.map((d) => ({
    name: formatPaymentMethod(d.method),
    value: Math.round(d.volumeMinor / 100),
  }));

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Analytics</h1>
          <p className="text-xs text-[#64748B]">
            Gross payment volume is explicitly separated from net merchant proceeds after fees, GST, and refunds.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="w-32">
            <Select value={granularity} onChange={(e) => setGranularity(e.target.value)}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </Select>
          </div>
          <div className="w-36">
            <Select value={range} onChange={(e) => setRange(e.target.value)}>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="365d">Last 12 months</option>
              <option value="all">All time</option>
            </Select>
          </div>
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=transactions">
              <Download className="h-3.5 w-3.5" /> CSV
            </a>
          </Button>
        </div>
      </div>

      {/* Unified Summary Grid */}
      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-2 lg:grid-cols-4 sm:divide-x">
        {[
          {
            label: "Gross Payment Volume",
            val: formatMoney(m.grossVolumeMinor, currency),
            note: data.previousMetrics
              ? `Prev period: ${formatMoney(data.previousMetrics.grossVolumeMinor, currency)}`
              : "All initiated attempts",
          },
          {
            label: "Successful Payment Volume",
            val: formatMoney(m.successfulVolumeMinor, currency),
            note: data.previousMetrics
              ? `Prev period: ${formatMoney(data.previousMetrics.successfulVolumeMinor, currency)}`
              : "Captured & settled volume",
          },
          {
            label: "Net Collected (Post-Refund/Fee)",
            val: formatMoney(m.netCollectedMinor, currency),
            note: `Fees + GST: ${formatMoney(m.providerFeesMinor + m.taxTotalMinor, currency)}`,
          },
          {
            label: "Subscription Revenue",
            val: formatMoney(m.subscriptionRevenueMinor, currency),
            note: `Net settled: ${formatMoney(m.netSettledMinor, currency)}`,
          },
          {
            label: "Success Rate",
            val: `${m.successRate}%`,
            note: data.previousMetrics
              ? `Prev period: ${data.previousMetrics.successRate}%`
              : "Captured / Total attempts",
          },
          {
            label: "Refund Volume & Rate",
            val: `${formatMoney(m.totalRefundsMinor, currency)} (${m.refundRate}%)`,
            note: `Failure rate: ${m.failureRate}%`,
          },
          {
            label: "Avg Transaction Value",
            val: formatMoney(m.avgTransactionMinor, currency),
            note: "Mean captured order size",
          },
          {
            label: "Repeat Customer Rate",
            val: `${m.repeatCustomerRate}%`,
            note: `${m.totalCustomers} CRM profiles`,
          },
        ].map((item) => (
          <div key={item.label} className="border-b border-[#E5E7EB] p-4 sm:p-5">
            <div className="text-xs text-[#64748B]">{item.label}</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">{item.val}</div>
            <div className="mt-1 text-[11px] text-[#64748B]">{item.note}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Gross Volume Trajectory</CardTitle>
            <CardDescription>{granularity} breakdown in {currency}</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} axisLine={false} tickLine={false} />
                <YAxis stroke="#64748B" fontSize={11} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ backgroundColor: "#FFFFFF", borderColor: "#E5E7EB", borderRadius: "8px", fontSize: "12px" }} />
                <Area type="monotone" dataKey="volumeMajor" stroke="#635BFF" strokeWidth={2} fill="#635BFF" fillOpacity={0.12} />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Success vs Failure Velocity</CardTitle>
            <CardDescription>Transaction count per interval</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} axisLine={false} tickLine={false} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ backgroundColor: "#FFFFFF", borderColor: "#E5E7EB", borderRadius: "8px", fontSize: "12px" }} />
                <Line type="monotone" dataKey="successfulCount" name="Success" stroke="#16A36A" strokeWidth={2} />
                <Line type="monotone" dataKey="failedCount" name="Failed" stroke="#DC4545" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Attempt Comparison</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={11} axisLine={false} tickLine={false} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ backgroundColor: "#FFFFFF", borderColor: "#E5E7EB", borderRadius: "8px", fontSize: "12px" }} />
                <Bar dataKey="successfulCount" name="Successful" fill="#16A36A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failedCount" name="Failed" fill="#DC4545" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment Method Distribution</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={82} paddingAngle={2}>
                  {pieData.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: "#FFFFFF", borderColor: "#E5E7EB", borderRadius: "8px", fontSize: "12px" }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
