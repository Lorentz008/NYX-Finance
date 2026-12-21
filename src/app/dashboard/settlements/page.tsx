"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Landmark, Play } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatMoney } from "@nyx/financial-core";
import { formatDate } from "@/lib/utils";

interface SettlementResponse {
  currency?: string;
  externalPayouts?: Array<{
    id: string;
    provider: string;
    externalPayoutId: string;
    grossAmountMinor: number;
    feeMinor: number;
    taxMinor: number;
    refundDeductionMinor: number;
    adjustmentMinor: number;
    netAmountMinor: number;
    currency: string;
    payoutStatus: string;
    settlementStage: string;
    initiatedAt: string | null;
    expectedArrivalDate: string | null;
    actualArrivalDate: string | null;
    bankVerifiedAt: string | null;
    bankReference: string | null;
    reconciliationStatus: string;
    isSimulated: boolean;
  }>;
  settlements: Array<{
    id: string;
    utr: string | null;
    providerSettlementRef: string | null;
    grossMinor: number;
    feeMinor: number;
    taxMinor: number;
    refundDeductionsMinor: number;
    netMinor: number;
    currency: string;
    status: string;
    paymentCount: number;
    expectedSettledAt: string | null;
    settledAt: string | null;
    createdAt: string;
  }>;
  pendingBatch: {
    paymentCount: number;
    grossMinor: number;
    feeMinor: number;
    taxMinor: number;
    refundDeductionsMinor: number;
    netMinor: number;
  };
}

export default function SettlementsPage() {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<SettlementResponse>({
    queryKey: ["settlements"],
    queryFn: async () => {
      const res = await fetch("/api/v1/settlements");
      if (!res.ok) throw new Error("Failed to load settlements");
      return res.json();
    },
  });

  async function triggerSettlement() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/settlements", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Settlement failed");
      toast.success(`Settled ${json.settlement.paymentCount} payments`);
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ["settlements"] });
      queryClient.invalidateQueries({ queryKey: ["overview"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No pending payments");
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.pendingBatch;
  const settlements = data?.settlements ?? [];
  const externalPayouts = data?.externalPayouts ?? [];
  const orgCurrency = data?.currency || "USD";

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Settlements</h1>
          <p className="text-xs text-[#64748B]">
            Reconcile captured payments into net settlement batches accounting for fees, GST, and refund deductions. Actual bank transfers require an authorized PSP/banking partner.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=settlement_reconciliation">
              <Download className="h-3.5 w-3.5" /> Reconciliation CSV
            </a>
          </Button>
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=settlement_reconciliation&format=excel">
              <Download className="h-3.5 w-3.5" /> Excel CSV
            </a>
          </Button>
          <Button
            size="sm"
            onClick={() => setConfirmOpen(true)}
            disabled={busy || !pending || pending.paymentCount === 0}
          >
            <Play className="h-3.5 w-3.5" /> Run settlement batch
          </Button>
        </div>
      </div>

      {pending && (
        <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-5 sm:divide-y-0 sm:divide-x">
          <div className="p-4">
            <div className="text-xs text-[#64748B]">Unsettled Payments</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
              {pending.paymentCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[#64748B]">Pending Gross</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
              {formatMoney(pending.grossMinor, orgCurrency)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[#64748B]">Fees + Tax</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#D97706]">
              {formatMoney(pending.feeMinor + pending.taxMinor, orgCurrency)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[#64748B]">Refund Deductions</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#DC4545]">
              {formatMoney(pending.refundDeductionsMinor, orgCurrency)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[#64748B]">Net Pending</div>
            <div className="nyx-num mt-1 text-xl font-semibold text-[#16A36A]">
              {formatMoney(pending.netMinor, orgCurrency)}
            </div>
          </div>
        </div>
      )}

      {/* Provider Synced & CSV Payouts (5-Stage Transparency) */}
      {externalPayouts.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <div className="border-b border-[#E5E7EB] px-4 py-3">
              <div className="text-xs font-semibold text-[#172033]">
                Synced Provider Payouts &amp; Bank Verification
              </div>
              <div className="mt-0.5 text-[11px] text-[#64748B]">
                Bank Receipt Verified appears only when confirmed by an imported bank statement matching reference and net amount.
              </div>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Provider / Payout Ref</th>
                  <th className="px-4 py-2.5">Gross</th>
                  <th className="px-4 py-2.5">Fees + Tax</th>
                  <th className="px-4 py-2.5">Net Payout</th>
                  <th className="px-4 py-2.5">Lifecycle Stage</th>
                  <th className="px-4 py-2.5">Recon</th>
                  <th className="px-4 py-2.5 text-right">Expected / Arrival</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {externalPayouts.map((ep) => (
                  <tr key={ep.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-medium text-[#172033]">{ep.externalPayoutId}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {ep.provider.toUpperCase()}
                        {ep.bankReference ? ` · Bank Ref: ${ep.bankReference}` : ""}
                      </div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#172033]">
                      {formatMoney(ep.grossAmountMinor, ep.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#D97706]">
                      {formatMoney(ep.feeMinor + ep.taxMinor, ep.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#16A36A]">
                      {formatMoney(ep.netAmountMinor, ep.currency)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex rounded px-2 py-0.5 text-[10px] font-semibold ${
                          ep.settlementStage === "BANK_VERIFIED"
                            ? "bg-[#ECFDF5] text-[#15803D]"
                            : ep.settlementStage === "SETTLEMENT_COMPLETED"
                              ? "bg-[#EEF2FF] text-[#4338CA]"
                              : "bg-[#FFFBEB] text-[#B45309]"
                        }`}
                      >
                        {ep.settlementStage.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={ep.reconciliationStatus} />
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#64748B]">
                      {formatDate(
                        ep.bankVerifiedAt ||
                          ep.actualArrivalDate ||
                          ep.expectedArrivalDate ||
                          ep.initiatedAt,
                        false
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : settlements.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title="No settlement batches yet"
          description="Run a simulated settlement batch to group captured payments."
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">UTR / Ref</th>
                  <th className="px-4 py-2.5">Payments</th>
                  <th className="px-4 py-2.5">Gross</th>
                  <th className="px-4 py-2.5">Fees + Tax</th>
                  <th className="px-4 py-2.5">Refund Ded.</th>
                  <th className="px-4 py-2.5">Net Settled</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Settled Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {settlements.map((s) => (
                  <tr key={s.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-medium text-[#172033]">
                      <div>{s.utr || s.id}</div>
                      {s.providerSettlementRef && (
                        <div className="text-[10px] text-[#64748B]">{s.providerSettlementRef}</div>
                      )}
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#172033]">{s.paymentCount}</td>
                    <td className="nyx-num px-4 py-2.5 text-[#172033]">
                      {formatMoney(s.grossMinor, s.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#D97706]">
                      {formatMoney(s.feeMinor + s.taxMinor, s.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#DC4545]">
                      {formatMoney(s.refundDeductionsMinor, s.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#16A36A]">
                      {formatMoney(s.netMinor, s.currency)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={s.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#64748B]">
                      {formatDate(s.settledAt || s.expectedSettledAt || s.createdAt, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Settlement Batch"
        description={`Settle ${pending?.paymentCount ?? 0} captured payment(s) for ${formatMoney(
          pending?.netMinor ?? 0,
          orgCurrency
        )} net (after fees, taxes, and refund deductions)?`}
        confirmLabel="Run Settlement"
        variant="default"
        loading={busy}
        onConfirm={triggerSettlement}
      />
    </div>
  );
}
