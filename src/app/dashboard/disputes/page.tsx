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
  const [saving, setSaving] = useState(false);

  const { data, isLoading } = useQuery<{ disputes: DisputeRow[] }>({
    queryKey: ["disputes"],
    queryFn: async () => (await fetch("/api/v1/disputes")).json(),
  });

  function openManage(d: DisputeRow) {
    setSelected(d);
    setStatus(d.status);
    setEvidence(d.evidenceSummary || "");
    setNotes(d.internalNotes || "");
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
        }),
      });
      if (!res.ok) throw new Error("Update failed");
      toast.success("Dispute record updated");
      setSelected(null);
      queryClient.invalidateQueries({ queryKey: ["disputes"] });
    } catch {
      toast.error("Error updating dispute");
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
