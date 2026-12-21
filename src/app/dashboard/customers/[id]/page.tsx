"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Edit3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney } from "@/lib/money";
import { formatDate, formatPaymentMethod } from "@/lib/utils";

interface CustomerProfileResponse {
  customer: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    segment: string;
    notes: string | null;
    taxId: string | null;
    taxCountry: string | null;
    billingAddress: {
      line1?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    } | null;
    createdAt: string;
    payments: Array<{
      id: string;
      amountMinor: number;
      currency: string;
      status: string;
      method: string;
      createdAt: string;
    }>;
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      amountMinor: number;
      amountPaidMinor: number;
      currency: string;
      invoiceStatus: string;
      dueAt: string | null;
    }>;
    paymentLinks: Array<{
      id: string;
      title: string;
      shortCode: string;
      amountMinor: number;
      currency: string;
      status: string;
    }>;
    subscriptions: Array<{
      id: string;
      status: string;
      plan: { name: string; amountMinor: number; currency: string; interval: string };
    }>;
  };
  refunds: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    reason: string | null;
    createdAt: string;
  }>;
  summary: {
    totalSpentMinor: number;
    totalOutstandingMinor: number;
    transactionCount: number;
    invoiceCount: number;
    paymentLinkCount: number;
    refundCount: number;
  };
}

export default function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [segment, setSegment] = useState("Standard");
  const [notes, setNotes] = useState("");
  const [taxId, setTaxId] = useState("");
  const [taxCountry, setTaxCountry] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isLoading } = useQuery<CustomerProfileResponse>({
    queryKey: ["customer", id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/customers/${id}`);
      if (!res.ok) throw new Error("Failed to load customer");
      return res.json();
    },
  });

  function openEdit() {
    if (!data) return;
    setName(data.customer.name);
    setPhone(data.customer.phone || "");
    setSegment(data.customer.segment);
    setNotes(data.customer.notes || "");
    setTaxId(data.customer.taxId || "");
    setTaxCountry(data.customer.taxCountry || "");
    setEditOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/customers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, segment, notes, taxId, taxCountry }),
      });
      if (!res.ok) throw new Error("Update failed");
      toast.success("Customer updated");
      setEditOpen(false);
      queryClient.invalidateQueries({ queryKey: ["customer", id] });
    } catch {
      toast.error("Could not update customer");
    } finally {
      setSaving(false);
    }
  }

  if (isLoading || !data) {
    return <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />;
  }

  const { customer, refunds, summary } = data;
  const displayCurrency =
    customer.payments[0]?.currency || customer.invoices[0]?.currency || "USD";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button asChild variant="secondary" size="icon">
            <Link href="/dashboard/customers" aria-label="Back to customers">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-[#172033]">{customer.name}</h1>
              <Badge>{customer.segment}</Badge>
            </div>
            <p className="text-xs text-[#64748B]">
              {customer.email} {customer.phone ? `· ${customer.phone}` : ""}
              {customer.taxId ? ` · Tax ID: ${customer.taxId}` : ""}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={openEdit}>
          <Edit3 className="h-3.5 w-3.5" /> Edit profile
        </Button>
      </div>

      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Total Amount Paid</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#16A36A]">
            {formatMoney(summary.totalSpentMinor, displayCurrency)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Outstanding Invoices</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#635BFF]">
            {formatMoney(summary.totalOutstandingMinor ?? 0, displayCurrency)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Total Transactions</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#172033]">
            {summary.transactionCount}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#64748B]">Refunds Issued</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#D97706]">
            {summary.refundCount}
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Payment History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {customer.payments.length === 0 ? (
              <p className="text-xs text-[#64748B]">No payments recorded.</p>
            ) : (
              customer.payments.map((p) => (
                <Link
                  key={p.id}
                  href={`/dashboard/payments/${p.id}`}
                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs hover:border-[#635BFF]/40"
                >
                  <div>
                    <div className="nyx-num font-semibold text-[#172033]">
                      {formatMoney(p.amountMinor, p.currency)} · {formatPaymentMethod(p.method)}
                    </div>
                    <div className="text-[11px] text-[#64748B]">{formatDate(p.createdAt, true)}</div>
                  </div>
                  <StatusBadge status={p.status} />
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Refunds &amp; Subscriptions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div>
              <div className="mb-2 font-semibold text-[#64748B]">Subscriptions</div>
              {customer.subscriptions.length === 0 ? (
                <p className="text-[#64748B]">No active subscriptions.</p>
              ) : (
                customer.subscriptions.map((s) => (
                  <Link
                    key={s.id}
                    href={`/dashboard/subscriptions/${s.id}`}
                    className="mb-2 flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 hover:border-[#635BFF]/40"
                  >
                    <div>
                      <div className="font-medium text-[#172033]">{s.plan.name}</div>
                      <div className="nyx-num text-[11px] text-[#64748B]">
                        {formatMoney(s.plan.amountMinor, s.plan.currency || displayCurrency)} /{" "}
                        {s.plan.interval}
                      </div>
                    </div>
                    <StatusBadge status={s.status} />
                  </Link>
                ))
              )}
            </div>

            <div>
              <div className="mb-2 font-semibold text-[#64748B]">Refund History</div>
              {refunds.length === 0 ? (
                <p className="text-[#64748B]">No refunds for this customer.</p>
              ) : (
                refunds.map((r) => (
                  <div
                    key={r.id}
                    className="mb-2 flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3"
                  >
                    <div>
                      <div className="nyx-num font-semibold text-[#172033]">
                        {formatMoney(r.amountMinor, r.currency)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">{r.reason || "Refund"}</div>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                ))
              )}
            </div>
            <div>
              <div className="mb-2 font-semibold text-[#64748B]">Invoices ({customer.invoices?.length ?? 0})</div>
              {(customer.invoices ?? []).length === 0 ? (
                <p className="text-[#64748B]">No invoices issued to this customer.</p>
              ) : (
                customer.invoices.map((inv) => (
                  <Link
                    key={inv.id}
                    href={`/dashboard/invoices/${inv.id}`}
                    className="mb-2 flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 hover:border-[#635BFF]/40"
                  >
                    <div>
                      <div className="font-medium text-[#172033]">{inv.invoiceNumber}</div>
                      <div className="nyx-num text-[11px] text-[#64748B]">
                        Paid {formatMoney(inv.amountPaidMinor, inv.currency)} of{" "}
                        {formatMoney(inv.amountMinor, inv.currency)}
                      </div>
                    </div>
                    <StatusBadge status={inv.invoiceStatus} />
                  </Link>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Customer Profile</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Segment</Label>
              <Select value={segment} onChange={(e) => setSegment(e.target.value)}>
                <option value="Enterprise">Enterprise</option>
                <option value="Growth">Growth</option>
                <option value="Startup">Startup</option>
                <option value="Standard">Standard</option>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tax ID (Optional)</Label>
                <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="GSTIN / VAT / EIN" />
              </div>
              <div className="space-y-1.5">
                <Label>Tax Country (Optional)</Label>
                <Input value={taxCountry} onChange={(e) => setTaxCountry(e.target.value.toUpperCase())} maxLength={4} placeholder="US / IN / GB" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
