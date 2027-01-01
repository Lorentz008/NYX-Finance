"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldAlert, FileCheck2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";

interface DisputeRow {
  id: string;
  paymentId: string;
  amountMinor: number;
  currency: string;
  reasonCode: string;
  reasonDescription: string;
  status: string;
  evidenceSummary: string | null;
  internalNotes: string | null;
  dueBy: string;
  resolvedAt: string | null;
  payment: {
    id: string;
    method: string;
    customer: { name: string; email: string } | null;
  };
}

export default function DisputesPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DisputeRow | null>(null);
  const [status, setStatus] = useState("EVIDENCE_SUBMITTED");
  const [evidence, setEvidence] = useState("");
  const [notes, setNotes] = useState("");
  const [pushToProvider, setPushToProvider] = useState(false);
  const [providerConnId, setProviderConnId] = useState("");
  const [providerDisputeId, setProviderDisputeId] = useState("");
  const [sealTagId, setSealTagId] = useState("");
  const [courierPodRef, setCourierPodRef] = useState("");
  const [trialSignedDate, setTrialSignedDate] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isLoading } = useQuery<{ disputes: DisputeRow[] }>({
    queryKey: ["disputes"],
    queryFn: async () => (await fetch("/api/v1/disputes")).json(),
  });

  const { data: intData } = useQuery<{
    connections: Array<{ id: string; provider: string; displayName: string; mode: string; connectionStatus: string }>;
  }>({
    queryKey: ["integrations-disputes"],
    queryFn: async () => (await fetch("/api/v1/integrations")).json(),
  });
  const disputeConns = (intData?.connections ?? []).filter(
    (c) => (c.provider === "STRIPE" || c.provider === "RAZORPAY") && c.connectionStatus !== "DISCONNECTED"
  );

  function openManage(d: DisputeRow) {
    setSelected(d);
    setStatus(d.status);
    setEvidence(d.evidenceSummary || "");
    setNotes(d.internalNotes || "");
    setPushToProvider(false);
    setProviderDisputeId("");
    setSealTagId("");
    setCourierPodRef("");
    setTrialSignedDate("");
  }

  function applyWardrobingRebuttal() {
    if (!selected) return;
    const customerLabel = selected.payment.customer?.name || "Cardholder";
    const lines = [
      `BESPOKE & TAMPER-SEAL ANTI-WARDROBING REBUTTAL (${formatMoney(selected.amountMinor, selected.currency)}):`,
      `1. Customer ${customerLabel} authorized payment ${selected.paymentId} for bespoke / luxury apparel.`,
      sealTagId.trim()
        ? `2. Dispatched with serialized tamper-evident security seal ID: ${sealTagId.trim()} (return ineligible once seal broken/worn).`
        : "2. Dispatched with serialized tamper-evident security seal & photographic QC dispatch log.",
      trialSignedDate
        ? `3. Custom sizing / studio fitting approved by client on ${trialSignedDate}. Made-to-order goods are final sale per checkout terms.`
        : "3. Custom made-to-order / altered apparel acknowledged in checkout return policy.",
      courierPodRef.trim()
        ? `4. Signed Courier Proof of Delivery (POD / AWB): ${courierPodRef.trim()}.`
        : "4. Tracked insured courier delivery confirmed at billing/shipping address.",
    ];
    setEvidence(lines.join("\n"));
    toast.success("Wardrobing & bespoke rebuttal generated");
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/disputes/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          evidenceSummary: evidence,
          internalNotes: notes,
          pushToProvider,
          providerConnectionId: pushToProvider ? providerConnId || disputeConns[0]?.id : undefined,
          providerDisputeId: pushToProvider ? providerDisputeId.trim() : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Update failed");
      toast.success(
        json.providerSubmission
          ? "Dispute updated & evidence pushed to payment gateway"
          : "Dispute record updated"
      );
      setSelected(null);
      queryClient.invalidateQueries({ queryKey: ["disputes"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error updating dispute");
    } finally {
      setSaving(false);
    }
  }

  const disputes = data?.disputes ?? [];

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
          Disputes &amp; Chargebacks
        </h1>
        <p className="text-xs text-[#64748B]">
          Simulated dispute workflow: track reason codes, submit evidence summaries, and log resolution history.
        </p>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : disputes.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title="No open disputes"
          description="Disputes and simulated chargebacks will appear here when raised."
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Reason Code</th>
                  <th className="px-4 py-2.5">Payment / Customer</th>
                  <th className="px-4 py-2.5">Disputed Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Due By</th>
                  <th className="px-4 py-2.5 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {disputes.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-semibold text-[#D97706]">Code {d.reasonCode}</div>
                      <div className="text-[11px] text-[#64748B]">{d.reasonDescription}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/dashboard/payments/${d.paymentId}`}
                        className="font-medium text-[#635BFF] hover:underline"
                      >
                        {d.payment.customer?.name || d.paymentId.slice(0, 12)}
                      </Link>
                      <div className="text-[11px] text-[#64748B]">
                        {d.internalNotes || "No internal notes"}
                      </div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#172033]">
                      {formatMoney(d.amountMinor, d.currency)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={d.status} />
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(d.dueBy)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Button size="sm" variant="secondary" onClick={() => openManage(d)}>
                        <FileCheck2 className="h-3.5 w-3.5" /> Review
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manage Dispute (Code {selected?.reasonCode})</DialogTitle>
            <DialogDescription>{selected?.reasonDescription}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Dispute Status</Label>
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="OPEN">Open</option>
                <option value="UNDER_REVIEW">Under Review</option>
                <option value="EVIDENCE_SUBMITTED">Evidence Submitted</option>
                <option value="WON">Won (Resolved in Merchant Favor)</option>
                <option value="LOST">Lost</option>
              </Select>
            </div>
            <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#172033]">
                  Wardrobing &amp; Bespoke Chargeback Shield
                </span>
                <Button type="button" size="sm" variant="secondary" onClick={applyWardrobingRebuttal}>
                  Generate Rebuttal
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input
                  value={sealTagId}
                  onChange={(e) => setSealTagId(e.target.value)}
                  placeholder="Tamper Seal # (e.g. SEAL-409)"
                  className="bg-white"
                />
                <Input
                  value={courierPodRef}
                  onChange={(e) => setCourierPodRef(e.target.value)}
                  placeholder="AWB / Courier POD #"
                  className="bg-white"
                />
                <Input
                  type="date"
                  value={trialSignedDate}
                  onChange={(e) => setTrialSignedDate(e.target.value)}
                  title="Fitting / alteration sign-off date"
                  className="bg-white"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Evidence Summary</Label>
              <Textarea
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder="Order invoice, delivery tracking, IP telemetry..."
              />
            </div>
            <div className="space-y-1.5">
              <Label>Internal Notes</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {disputeConns.length > 0 && (
              <div className="space-y-2.5 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
                  <input
                    type="checkbox"
                    checked={pushToProvider}
                    onChange={(e) => setPushToProvider(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  Push evidence directly to connected Stripe / Razorpay Dispute API
                </label>
                {pushToProvider && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <Label>Gateway Connection</Label>
                      <Select
                        value={providerConnId || disputeConns[0]?.id || ""}
                        onChange={(e) => setProviderConnId(e.target.value)}
                      >
                        {disputeConns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.displayName} ({c.provider})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Provider Dispute ID</Label>
                      <Input
                        value={providerDisputeId}
                        onChange={(e) => setProviderDisputeId(e.target.value)}
                        placeholder="dp_... or disp_..."
                        required={pushToProvider}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Save Resolution</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
