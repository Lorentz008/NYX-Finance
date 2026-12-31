"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitCompareArrows, Play, Download, Check, X, EyeOff } from "lucide-react";
import { formatMoney } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Input, Label } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ReconMatchRow {
  id: string;
  matchStatus: string;
  matchStage: string;
  matchConfidence: number;
  matchReason: string;
  differenceMinor: number;
  discrepancyType: string | null;
  reviewNote: string | null;
  externalTransaction: {
    id: string;
    provider: string;
    externalTransactionId: string;
    grossAmountMinor: number;
    netAmountMinor: number;
    currency: string;
    status: string;
    transactionDate: string;
  };
  externalPayout: {
    id: string;
    externalPayoutId: string;
    netAmountMinor: number;
    currency: string;
    settlementStage: string;
  } | null;
}

interface ReconResponse {
  latestRun: {
    id: string;
    startedAt: string;
    totalTransactions: number;
    matchedCount: number;
    partialCount: number;
    unmatchedCount: number;
    discrepancyCount: number;
  } | null;
  matchPercentage: number;
  matches: ReconMatchRow[];
}

export default function ReconciliationPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [running, setRunning] = useState(false);
  const [matchingUtrs, setMatchingUtrs] = useState(false);
  const [reviewModal, setReviewModal] = useState<{
    matchId: string;
    action: "reject" | "ignore";
  } | null>(null);
  const [reviewNote, setReviewNote] = useState("");

  const { data, isLoading } = useQuery<ReconResponse>({
    queryKey: ["reconciliation", statusFilter],
    queryFn: async () => {
      const res = await fetch(`/api/v1/reconciliation?status=${statusFilter}`);
      if (!res.ok) throw new Error("Failed to load reconciliation status");
      return res.json();
    },
  });

  async function handleRun() {
    setRunning(true);
    try {
      const res = await fetch("/api/v1/reconciliation", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Reconciliation failed");
      toast.success(
        `Matched ${json.run.matchedCount}/${json.run.totalTransactions} transactions`
      );
      await queryClient.invalidateQueries({ queryKey: ["reconciliation"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not run reconciliation");
    } finally {
      setRunning(false);
    }
  }

  async function handleMatchUtrs() {
    setMatchingUtrs(true);
    try {
      const res = await fetch("/api/v1/reconciliation/utr-match", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "UTR matching failed");
      toast.success(
        `Scanned ${json.scannedCsvRows} bank CSV rows: ${json.matchedUtrCount} UTR verified, ${json.allocatedLinkCount} fee link(s) settled.`
      );
      await queryClient.invalidateQueries({ queryKey: ["reconciliation"] });
      await queryClient.invalidateQueries({ queryKey: ["campus-fees"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not match bank UTRs");
    } finally {
      setMatchingUtrs(false);
    }
  }

  async function submitReview(
    matchId: string,
    action: "confirm" | "reject" | "ignore",
    note?: string
  ) {
    const res = await fetch(`/api/v1/reconciliation/${matchId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reviewNote: note }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error?.message || "Could not update match");
      return;
    }
    toast.success(`Match marked as ${action}ed`);
    setReviewModal(null);
    setReviewNote("");
    await queryClient.invalidateQueries({ queryKey: ["reconciliation"] });
  }

  const run = data?.latestRun;
  const matches = data?.matches ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Reconciliation Engine</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Deterministic multi-stage matching comparing payments against provider settlements with full match explainability and audit trails.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={matchingUtrs}
            onClick={handleMatchUtrs}
          >
            <Check className="mr-1.5 h-3.5 w-3.5" />
            {matchingUtrs ? "Matching UTRs..." : "Match Bank UTRs"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              window.location.href = "/api/v1/reconciliation/export";
            }}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> Export Report
          </Button>
          <Button size="sm" disabled={running} onClick={handleRun}>
            <Play className="mr-1.5 h-3.5 w-3.5" />
            {running ? "Running..." : "Run Reconciliation"}
          </Button>
        </div>
      </div>

      {/* Metrics Bar */}
      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Records Evaluated</div>
          <div className="mt-1 text-xl font-semibold text-[#172033]">
            {run?.totalTransactions ?? 0}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Matched</div>
          <div className="mt-1 text-xl font-semibold text-[#16A36A]">{run?.matchedCount ?? 0}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Under Review</div>
          <div className="mt-1 text-xl font-semibold text-[#635BFF]">{run?.partialCount ?? 0}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Unreconciled</div>
          <div className="mt-1 text-xl font-semibold text-[#D97706]">
            {run?.unmatchedCount ?? 0}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Discrepancies ({data?.matchPercentage ?? 0}% match)</div>
          <div className="mt-1 text-xl font-semibold text-[#DC4545]">
            {run?.discrepancyCount ?? 0}
          </div>
        </div>
      </div>

      {/* Status Filter */}
      <div className="flex flex-wrap gap-2">
        {["ALL", "MATCHED", "UNDER_REVIEW", "UNRECONCILED", "DISCREPANCY", "IGNORED"].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              statusFilter === s
                ? "bg-[#635BFF] text-white"
                : "border border-[#E5E7EB] bg-[#FFFFFF] text-[#475569]"
            }`}
          >
            {s === "ALL" ? "All" : s.replace("_", " ")}
          </button>
        ))}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Transaction</th>
                <th className="px-4 py-3">Matched Payout</th>
                <th className="px-4 py-3">Status &amp; Stage</th>
                <th className="px-4 py-3">Explanation</th>
                <th className="px-4 py-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-[#64748B]">
                    Loading reconciliation matches...
                  </td>
                </tr>
              ) : matches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center">
                    <GitCompareArrows className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No reconciliation results yet</div>
                    <p className="mt-1 text-[#64748B]">
                      Import payments/settlements or sync providers, then click &quot;Run Reconciliation&quot;.
                    </p>
                  </td>
                </tr>
              ) : (
                matches.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-[#172033]">
                        {m.externalTransaction.externalTransactionId}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {m.externalTransaction.provider.toUpperCase()} · Net{" "}
                        {formatMoney(
                          m.externalTransaction.netAmountMinor,
                          m.externalTransaction.currency
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {m.externalPayout ? (
                        <div>
                          <div className="font-mono text-[#172033]">
                            {m.externalPayout.externalPayoutId}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {formatMoney(m.externalPayout.netAmountMinor, m.externalPayout.currency)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#94A3B8]">None linked</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1">
                        <StatusBadge status={m.matchStatus} />
                        <span className="text-[10px] text-[#64748B]">
                          {m.matchStage} · {m.matchConfidence}%
                        </span>
                      </div>
                    </td>
                    <td className="max-w-md px-4 py-3 text-[#475569]">
                      <div>{m.matchReason}</div>
                      {m.reviewNote && (
                        <div className="mt-0.5 text-[11px] italic text-[#635BFF]">
                          Note: {m.reviewNote}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1">
                        {m.externalPayout && m.matchStatus !== "MATCHED" && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void submitReview(m.id, "confirm", "Confirmed manually")}
                            title="Confirm Match"
                          >
                            <Check className="h-3.5 w-3.5 text-[#16A36A]" />
                          </Button>
                        )}
                        {m.externalPayout && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setReviewModal({ matchId: m.id, action: "reject" })}
                            title="Reject Proposed Match"
                          >
                            <X className="h-3.5 w-3.5 text-[#DC4545]" />
                          </Button>
                        )}
                        {m.matchStatus !== "IGNORED" && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setReviewModal({ matchId: m.id, action: "ignore" })}
                            title="Ignore with Reason"
                          >
                            <EyeOff className="h-3.5 w-3.5 text-[#64748B]" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog open={Boolean(reviewModal)} onOpenChange={(v) => !v && setReviewModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {reviewModal?.action === "reject" ? "Reject Proposed Match" : "Ignore Exception"}
            </DialogTitle>
            <DialogDescription>
              All manual reconciliation decisions require a reason and are recorded in the Audit Log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="rec-note">Audit Reason</Label>
              <Input
                id="rec-note"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="e.g. Fee settled in next batch / Internal test transfer"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReviewModal(null)}>
                Cancel
              </Button>
              <Button
                onClick={() =>
                  reviewModal && submitReview(reviewModal.matchId, reviewModal.action, reviewNote)
                }
              >
                Save Audit Decision
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
