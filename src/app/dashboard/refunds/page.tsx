"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Download, RotateCcw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { formatDate, formatPaymentMethod } from "@/lib/utils";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";

interface RefundRow {
  id: string;
  paymentId: string;
  amountMinor: number;
  currency: string;
  reason: string | null;
  status: string;
  speed: string;
  providerRefundId: string | null;
  processedAt: string | null;
  createdAt: string;
  payment: {
    id: string;
    amountMinor: number;
    method: string;
    customer: { name: string; email: string } | null;
  };
}

interface RefundablePayment {
  id: string;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
  method?: string;
  status: string;
  customer: { name: string } | null;
}

interface UnifiedRefundableTx {
  id: string;
  provider: string;
  transactionType: string;
  externalTransactionId: string;
  grossAmountMinor: number;
  currency: string;
  paymentMethod: string;
  providerConnectionId: string | null;
  customer: { name: string } | null;
}

type UnifiedRefundOption = {
  key: string;
  kind: "payment" | "external";
  targetId: string;
  label: string;
  balanceMinor: number;
  currency: string;
  method: string;
};

export default function RefundsPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [amountMajor, setAmountMajor] = useState("");
  const [reason, setReason] = useState("Requested by customer");
  const [speed, setSpeed] = useState<"normal" | "instant">("normal");
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<{
    refunds: RefundRow[];
    externalRefunds?: Array<{
      id: string;
      provider: string;
      externalTransactionId: string;
      externalPaymentId: string | null;
      grossAmountMinor: number;
      currency: string;
      status: string;
      transactionDate: string;
      customer: { name: string; email: string } | null;
    }>;
  }>({
    queryKey: ["refunds"],
    queryFn: async () => (await fetch("/api/v1/refunds")).json(),
  });

  const { data: paymentsData } = useQuery<{ payments: RefundablePayment[] }>({
    queryKey: ["refundable-payments"],
    queryFn: async () => (await fetch("/api/v1/payments?status=CAPTURED&limit=50")).json(),
  });

  const { data: unifiedData } = useQuery<{ transactions: UnifiedRefundableTx[] }>({
    queryKey: ["refundable-unified-payments"],
    queryFn: async () => (await fetch("/api/v1/payments/unified?status=SUCCESSFUL&limit=50")).json(),
  });

  const refunds = data?.refunds ?? [];
  const refundOptions: UnifiedRefundOption[] = [
    ...(paymentsData?.payments ?? [])
      .filter((p) => p.amountMinor - p.refundedMinor > 0)
      .map((p) => ({
        key: `pmt:${p.id}`,
        kind: "payment" as const,
        targetId: p.id,
        label: `${p.customer?.name || "Guest"} — Balance ${formatMoney(p.amountMinor - p.refundedMinor, p.currency)} (${p.id.slice(0, 8)})`,
        balanceMinor: p.amountMinor - p.refundedMinor,
        currency: p.currency,
        method: p.method || "CARD_CREDIT",
      })),
    ...(unifiedData?.transactions ?? [])
      .filter((t) => t.transactionType === "PAYMENT" && Boolean(t.providerConnectionId))
      .map((t) => ({
        key: `ext:${t.id}`,
        kind: "external" as const,
        targetId: t.id,
        label: `${t.customer?.name || t.provider.toUpperCase()} — ${formatMoney(t.grossAmountMinor, t.currency)} (${t.externalTransactionId.slice(0, 12)})`,
        balanceMinor: t.grossAmountMinor,
        currency: t.currency,
        method: t.paymentMethod || "CARD_CREDIT",
      })),
  ];

  const selectedOption = refundOptions.find((o) => o.key === (selectedKey || refundOptions[0]?.key));
  const selectedRefundMinor = (() => {
    if (!selectedOption) return 0;
    if (!amountMajor.trim()) return Math.max(0, selectedOption.balanceMinor);
    try {
      return parseMajorToMinor(amountMajor, selectedOption.currency);
    } catch {
      return 0;
    }
  })();
  const estimatedSunkFeeMinor =
    selectedOption && selectedOption.method !== "UPI"
      ? Math.round(selectedRefundMinor * 0.0236)
      : 0;

  async function executeRefund() {
    if (!selectedOption) return;
    setBusy(true);
    try {
      const amountMinor = amountMajor
        ? parseMajorToMinor(amountMajor, selectedOption.currency || "INR")
        : undefined;
      const res = await fetch("/api/v1/refunds", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `rfnd_${Date.now()}`,
        },
        body: JSON.stringify({
          ...(selectedOption.kind === "payment"
            ? { paymentId: selectedOption.targetId }
            : { externalTransactionId: selectedOption.targetId }),
          amountMinor,
          reason,
          speed,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Refund failed");
      toast.success(
        selectedOption.kind === "external" || activeOrg?.mode === "LIVE"
          ? "Refund processed"
          : "Simulated refund processed"
      );
      setConfirmOpen(false);
      setOpen(false);
      setAmountMajor("");
      queryClient.invalidateQueries({ queryKey: ["refunds"] });
      queryClient.invalidateQueries({ queryKey: ["refundable-payments"] });
      queryClient.invalidateQueries({ queryKey: ["refundable-unified-payments"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error issuing refund");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Refunds</h1>
          <p className="text-xs text-[#64748B]">
            Process full or partial refunds across connected gateways and checkout payments with idempotency protection.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=refunds">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          </Button>
          <Button size="sm" onClick={() => setOpen(true)} disabled={refundOptions.length === 0}>
            <Plus className="h-3.5 w-3.5" /> Issue refund
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : refunds.length === 0 ? (
        <EmptyState
          icon={RotateCcw}
          title="No refunds yet"
          description="Issue a full or partial refund from any captured payment."
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Refund ID</th>
                  <th className="px-4 py-2.5">Payment &amp; Customer</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Speed</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {refunds.map((r) => (
                  <tr key={r.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono text-[#172033]">
                      {r.providerRefundId || r.id.slice(0, 14)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/dashboard/payments/${r.paymentId}`}
                        className="font-medium text-[#635BFF] hover:underline"
                      >
                        {r.payment.customer?.name || r.paymentId.slice(0, 12)}
                      </Link>
                      <div className="text-[11px] text-[#64748B]">
                        {formatPaymentMethod(r.payment.method)}
                      </div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#D97706]">
                      {formatMoney(r.amountMinor, r.currency)}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-[#64748B]">{r.speed}</td>
                    <td className="px-4 py-2.5 text-[#64748B]">{r.reason || "—"}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#64748B]">
                      {formatDate(r.processedAt || r.createdAt, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {(data?.externalRefunds ?? []).length > 0 && (
        <Card>
          <CardContent className="p-0">
            <div className="border-b border-[#E5E7EB] px-4 py-3 text-xs font-semibold text-[#172033]">
              External Provider &amp; Unified Inbox Refunds
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2.5">Provider Refund ID</th>
                    <th className="px-4 py-2.5">Provider</th>
                    <th className="px-4 py-2.5">Customer / Payment</th>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {(data?.externalRefunds ?? []).map((er) => (
                    <tr key={er.id}>
                      <td className="px-4 py-2.5 font-mono text-[#172033]">
                        {er.externalTransactionId}
                      </td>
                      <td className="px-4 py-2.5 uppercase text-[#475569]">{er.provider}</td>
                      <td className="px-4 py-2.5 text-[#475569]">
                        {er.customer?.name || er.externalPaymentId || "—"}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-[#D97706]">
                        {formatMoney(er.grossAmountMinor, er.currency)}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={er.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#64748B]">
                        {formatDate(er.transactionDate, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selectedOption?.kind === "external" || activeOrg?.mode === "LIVE"
                ? "Issue Gateway Refund"
                : "Issue Refund"}
            </DialogTitle>
            <DialogDescription>
              Leave amount blank for a full refund, or specify a partial amount.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setConfirmOpen(true);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label>Captured Payment</Label>
              <Select
                value={selectedKey || refundOptions[0]?.key || ""}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {refundOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Amount (Optional Partial)</Label>
                <Input
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  placeholder="Full remaining balance"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Refund Speed</Label>
                <Select
                  value={speed}
                  onChange={(e) => setSpeed(e.target.value as "normal" | "instant")}
                >
                  <option value="normal">Normal</option>
                  <option value="instant">Instant</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            {selectedOption && selectedRefundMinor > 0 && (
              <div className="rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] p-3 text-[11px] text-[#92400E]">
                <strong>Non-Refundable Gateway Fee Alert:</strong> Refunding{" "}
                {formatMoney(selectedRefundMinor, selectedOption.currency)} via{" "}
                {formatPaymentMethod(selectedOption.method)} permanently loses{" "}
                <strong>~{formatMoney(estimatedSunkFeeMinor, selectedOption.currency)}</strong> in payment gateway fees + GST. For sizing/fit exchanges,{" "}
                <Link href="/dashboard/bridal-orders" className="font-semibold underline">
                  convert to Bespoke Store Credit
                </Link>{" "}
                to keep 100% liquidity.
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit">Review Refund</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Refund"
        description={`Issue ${amountMajor ? amountMajor : "full remaining"} refund (${speed})? This action updates the ledger and triggers refund webhooks.`}
        confirmLabel="Process Refund"
        variant="danger"
        loading={busy}
        onConfirm={executeRefund}
      />
    </div>
  );
}
