"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Download } from "lucide-react";
import { formatMoney } from "@nyx/financial-core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface GroupResponse {
  group: {
    groupCurrency: string;
    fxSource: string;
    entityCount: number;
    totals: {
      bookedMinor: number;
      collectedMinor: number;
      cogsMinor: number;
      expensesMinor: number;
      storeRentMinor: number;
      marketingMinor: number;
      resellerSavingsMinor: number;
      netGstPayableMinor: number;
      itcRefundableMinor: number;
      estimatedEbitdaMinor: number;
      groupRentToRevenuePct: number;
      ebitdaMarginPct: number;
    };
    entities: Array<{
      organizationId: string;
      name: string;
      slug: string;
      gstin: string | null;
      nativeCurrency: string;
      mode: string;
      bookedMinor: number;
      collectedMinor: number;
      cogsMinor: number;
      expensesMinor: number;
      storeRentMinor: number;
      rentToRevenuePct: number;
      resellerSavingsMinor: number;
      netGstPayableMinor: number;
      itcRefundableMinor: number;
      estimatedEbitdaMinor: number;
    }>;
  };
}

export function GroupConsolidatedCard() {
  const { data } = useQuery<GroupResponse>({
    queryKey: ["group-consolidated"],
    queryFn: async () => {
      const res = await fetch("/api/v1/analytics/group-consolidated");
      if (!res.ok) throw new Error("Could not load group consolidated metrics");
      return res.json();
    },
  });

  const g = data?.group;
  if (!g) return null;
  const c = g.groupCurrency;

  function downloadBankCreditPack() {
    if (!g) return;
    const headers = [
      "Entity Name",
      "GSTIN",
      "Mode",
      "Native Currency",
      `Booked (${c})`,
      `Collected (${c})`,
      `Expenses (${c})`,
      `Store Rent (${c})`,
      "Rent % Revenue",
      `Est EBITDA (${c})`,
    ];
    const rows = g.entities.map((e) => [
      e.name,
      e.gstin || "",
      e.mode,
      e.nativeCurrency,
      (e.bookedMinor / 100).toFixed(2),
      (e.collectedMinor / 100).toFixed(2),
      (e.expensesMinor / 100).toFixed(2),
      (e.storeRentMinor / 100).toFixed(2),
      `${e.rentToRevenuePct}%`,
      (e.estimatedEbitdaMinor / 100).toFixed(2),
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nyx-group-credit-snapshot-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-[#635BFF]" /> Consolidated Multi-Entity Holding &amp; Bank Credit Pack
          </CardTitle>
          <CardDescription>
            Combines {g.entityCount} legal workspace(s) you own/manage (e.g., Manufacturing + Retail Store entities) normalized to {c}.
          </CardDescription>
        </div>
        <Button size="sm" variant="secondary" onClick={downloadBankCreditPack}>
          <Download className="mr-1.5 h-3.5 w-3.5" /> Export Credit Pack CSV
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Group Gross Revenue</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {formatMoney(g.totals.bookedMinor, c)}
            </div>
            <div className="text-[11px] text-[#64748B]">
              Collected: {formatMoney(g.totals.collectedMinor, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Consolidated Est. EBITDA</div>
            <div
              className={`nyx-num mt-1 text-base font-semibold ${
                g.totals.estimatedEbitdaMinor < 0 ? "text-[#DC4545]" : "text-[#16A36A]"
              }`}
            >
              {formatMoney(g.totals.estimatedEbitdaMinor, c)}
            </div>
            <div className="text-[11px] text-[#64748B]">
              EBITDA margin: {g.totals.ebitdaMarginPct}%
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Group Mall Rent Load</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {g.totals.groupRentToRevenuePct}%
            </div>
            <div className="text-[11px] text-[#64748B]">
              Total Rent: {formatMoney(g.totals.storeRentMinor, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Group Net GST / ITC Refund</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {g.totals.itcRefundableMinor > 0
                ? `+${formatMoney(g.totals.itcRefundableMinor, c)} ITC`
                : formatMoney(g.totals.netGstPayableMinor, c)}
            </div>
            <div className="text-[11px] text-[#64748B]">Across {g.entityCount} entity(ies)</div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#E5E7EB]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-3.5 py-2">Legal Entity</th>
                <th className="px-3.5 py-2">GSTIN / Mode</th>
                <th className="px-3.5 py-2">Revenue ({c})</th>
                <th className="px-3.5 py-2">Expenses ({c})</th>
                <th className="px-3.5 py-2">Rent %</th>
                <th className="px-3.5 py-2 text-right">Est. EBITDA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {g.entities.map((e) => (
                <tr key={e.organizationId} className="hover:bg-[#F7F8FA]">
                  <td className="px-3.5 py-2 font-semibold text-[#172033]">{e.name}</td>
                  <td className="px-3.5 py-2 font-mono text-[11px] text-[#64748B]">
                    {e.gstin || "No GSTIN"} · {e.mode}
                  </td>
                  <td className="nyx-num px-3.5 py-2">{formatMoney(e.bookedMinor, c)}</td>
                  <td className="nyx-num px-3.5 py-2 text-[#DC4545]">
                    {formatMoney(e.expensesMinor, c)}
                  </td>
                  <td className="nyx-num px-3.5 py-2">{e.rentToRevenuePct}%</td>
                  <td
                    className={`nyx-num px-3.5 py-2 text-right font-semibold ${
                      e.estimatedEbitdaMinor < 0 ? "text-[#DC4545]" : "text-[#16A36A]"
                    }`}
                  >
                    {formatMoney(e.estimatedEbitdaMinor, c)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
