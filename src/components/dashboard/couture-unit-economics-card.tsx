"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Calculator, Landmark, ShieldCheck, TrendingUp } from "lucide-react";
import { formatMoney } from "@nyx/financial-core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface CoutureRunwayResponse {
  runway: {
    currency: string;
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
    unremittedCodMinor?: number;
    delayedCodOver7dMinor?: number;
    codRtoCount?: number;
    estimatedRtoLogisticsBleedMinor?: number;
    ndrAuditCount?: number;
    sunkRefundGatewayFeesMinor?: number;
    storeCreditFeeSavingsMinor?: number;
    frozenDisputeMinor?: number;
    openDisputeCount?: number;
    marketplaceVolumeMinor?: number;
    marketplaceCommissionMinor?: number;
    delayedMarketplacePayoutsMinor?: number;
    eligibleWorkingCapitalMinor?: number;
    t0CashUnlockPotentialMinor?: number;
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
  };
}

export function CoutureUnitEconomicsCard() {
  const { data } = useQuery<CoutureRunwayResponse>({
    queryKey: ["couture-runway"],
    queryFn: async () => {
      const res = await fetch("/api/v1/analytics/couture-runway");
      if (!res.ok) throw new Error("Could not load couture economics");
      return res.json();
    },
  });

  const r = data?.runway;
  if (!r) return null;
  const c = r.currency;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Calculator className="h-4 w-4 text-[#635BFF]" /> Atelier Working Capital, COGS &amp; Reseller Savings
        </CardTitle>
        <CardDescription>
          Tracks client-funded karigar advances, off-season fixed burn runway, COGS &lt;30% MRP ceiling, 25%–45% multi-designer commissions saved, and net GST liability after ITC.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-[#64748B]">
              <Landmark className="h-3.5 w-3.5 text-[#635BFF]" /> Working Capital &amp; Runway
            </div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#172033]">
              {r.runwayMonthsWithReceivables !== null
                ? `${r.runwayMonthsWithReceivables} mo`
                : formatMoney(r.upfrontCollectedMinor + r.pendingReceivablesMinor, c)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Fixed burn: {formatMoney(r.monthlyFixedBurnMinor, c)}/mo · Due:{" "}
              {formatMoney(r.pendingReceivablesMinor, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-[#64748B]">
              <TrendingUp className="h-3.5 w-3.5 text-[#16A36A]" /> Commission Saved vs Resellers
            </div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#16A36A]">
              {formatMoney(r.totalResellerSavingsMinor, c)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Direct studio/WhatsApp vs 35% boutique cut
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-[#64748B]">
              {r.cogsAlertCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 text-[#DC4545]" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-[#16A36A]" />
              )}
              COGS Discipline (&lt;30% Target)
            </div>
            <div
              className={`nyx-num mt-1 text-lg font-semibold ${
                r.averageCogsPercent > 30 ? "text-[#DC4545]" : "text-[#172033]"
              }`}
            >
              {r.averageCogsPercent}% avg COGS
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {r.cogsAlertCount} garment(s) above 30% MRP threshold
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Net GST After Input Credit</div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#172033]">
              {formatMoney(r.netGstPayableMinor, c)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Output {formatMoney(r.outputGstMinor, c)} − ITC{" "}
              {formatMoney(r.inputGstCreditMinor, c)}
            </div>
          </div>
        </div>

        {/* Omnichannel Scale CFO Controls */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Mall Rent / Revenue Ratio</div>
            <div
              className={`nyx-num mt-1 text-base font-semibold ${
                r.storeRentAlert ? "text-[#DC4545]" : "text-[#172033]"
              }`}
            >
              {r.storeRentToRevenuePct}%{" "}
              <span className="text-[11px] font-normal text-[#64748B]">
                ({formatMoney(r.storeRentBurnMinor, c)} lease)
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              {r.storeRentAlert ? "Exceeds 15% healthy retail lease cap" : "Target <= 15% of revenue"}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Export LUT &amp; ITC Refundable</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#16A36A]">
              {formatMoney(r.accumulatedItcRefundableMinor, c)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              Zero-rated export sales: {formatMoney(r.exportZeroRatedRevenueMinor, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Cross-Border FX &amp; Fee Drag</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {r.crossBorderFeePct}%{" "}
              <span className="text-[11px] font-normal text-[#64748B]">
                ({formatMoney(r.crossBorderGatewayFeesMinor, c)})
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              Int&apos;l volume: {formatMoney(r.crossBorderVolumeMinor, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">COD Mix, Contribution &amp; Returns</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {r.trueContributionMarginPct}% CM{" "}
              <span className="text-[11px] font-normal text-[#64748B]">
                ({r.codSharePct}% COD · {r.returnRatePct}% RTO)
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              Ads: {formatMoney(r.marketingBurnMinor, c)} · Pkg: {formatMoney(r.logisticsPackagingBurnMinor, c)}
            </div>
          </div>
        </div>

        {/* COD Remittance Lag, Sunk Fees, Chargeback Freeze & Marketplace Lag */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">COD Cash Hold &amp; RTO Bleed</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {formatMoney(r.unremittedCodMinor ?? 0, c)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              &gt;7d delayed: {formatMoney(r.delayedCodOver7dMinor ?? 0, c)} · {r.codRtoCount ?? 0} RTO (
              {formatMoney(r.estimatedRtoLogisticsBleedMinor ?? 0, c)})
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Sunk Refund Gateway Fees</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#D97706]">
              {formatMoney(r.sunkRefundGatewayFeesMinor ?? 0, c)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#16A36A]">
              Store credit saves ~{formatMoney(r.storeCreditFeeSavingsMinor ?? 0, c)}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Chargebacks &amp; Frozen Liquidity</div>
            <div
              className={`nyx-num mt-1 text-base font-semibold ${
                (r.frozenDisputeMinor ?? 0) > 0 ? "text-[#DC4545]" : "text-[#172033]"
              }`}
            >
              {formatMoney(r.frozenDisputeMinor ?? 0, c)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              {r.openDisputeCount ?? 0} active dispute(s) · {r.ndrAuditCount ?? 0} NDR flag(s)
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-medium text-[#64748B]">Marketplace Cut &amp; 15d+ Hold</div>
            <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
              {formatMoney(r.marketplaceCommissionMinor ?? 0, c)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              15d+ unsettled payouts: {formatMoney(r.delayedMarketplacePayoutsMinor ?? 0, c)} · T+0 Unlock:{" "}
              {formatMoney(r.t0CashUnlockPotentialMinor ?? 0, c)}
            </div>
            {(r.eligibleWorkingCapitalMinor ?? 0) > 0 && (
              <div className="mt-0.5 text-[11px] font-medium text-[#635BFF]">
                WC Credit Capacity: ~{formatMoney(r.eligibleWorkingCapitalMinor ?? 0, c)}
              </div>
            )}
          </div>
        </div>

        {(r.channelBreakdown.length > 0 || r.trunkShowBreakdown.length > 0) && (
          <div className="grid gap-4 lg:grid-cols-2">
            {r.channelBreakdown.length > 0 && (
              <div className="rounded-xl border border-[#E5E7EB] p-4">
                <div className="text-xs font-semibold text-[#172033]">
                  Channel Economics (Direct vs Reseller Cut)
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  {r.channelBreakdown.map((ch) => (
                    <div
                      key={ch.channel}
                      className="flex items-center justify-between rounded-lg bg-[#F7F8FA] px-3 py-2"
                    >
                      <div>
                        <div className="font-medium text-[#172033]">
                          {ch.channel.replace(/_/g, " ")}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {ch.orderCount} order(s) · COGS {formatMoney(ch.cogsMinor, c)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="nyx-num font-semibold text-[#172033]">
                          {formatMoney(ch.bookedMinor, c)}
                        </div>
                        <div className="text-[11px] text-[#16A36A]">
                          {ch.commissionMinor > 0
                            ? `Cut: -${formatMoney(ch.commissionMinor, c)}`
                            : `Saved: +${formatMoney(ch.savingsMinor, c)}`}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {r.trunkShowBreakdown.length > 0 && (
              <div className="rounded-xl border border-[#E5E7EB] p-4">
                <div className="text-xs font-semibold text-[#172033]">
                  Showroom &amp; Trunk Show P&amp;L
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  {r.trunkShowBreakdown.map((tr) => (
                    <div
                      key={tr.eventTag}
                      className="flex items-center justify-between rounded-lg bg-[#F7F8FA] px-3 py-2"
                    >
                      <div>
                        <div className="font-medium text-[#172033]">{tr.eventTag}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {tr.orderCount} order(s) · Rent {formatMoney(tr.rentMinor, c)}
                          {tr.capexMinor > 0 ? ` · CapEx ${formatMoney(tr.capexMinor, c)}` : ""}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="nyx-num font-semibold text-[#172033]">
                          {formatMoney(tr.bookedMinor, c)}
                        </div>
                        <div className="text-[11px] text-[#16A36A]">
                          Margin: {formatMoney(tr.netMarginMinor, c)}
                          {tr.estimatedPaybackMonths !== null
                            ? ` · Payback ${tr.estimatedPaybackMonths}m`
                            : ""}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
