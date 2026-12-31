"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { FileText, Plus, Search, Download, Trash2 } from "lucide-react";
import { formatMoney, getCurrencyDecimals, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  amountMinor: number;
  amountPaidMinor: number;
  taxMinor: number;
  currency: string;
  invoiceStatus: string;
  issueDate: string;
  dueAt: string | null;
  customer: { id: string; name: string; email: string } | null;
  _count: { items: number; invoicePayments: number };
}

interface CustomerOption {
  id: string;
  name: string;
  email: string;
}

interface ProductOption {
  id: string;
  name: string;
  unitPriceMinor: number;
  currency: string;
  taxRateBps: number;
}

interface DraftLine {
  productId: string;
  description: string;
  quantity: string;
  unitPriceMajor: string;
  taxPercent: string;
}

export default function InvoicesPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [open, setOpen] = useState(false);

  const [customerId, setCustomerId] = useState("");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);
  const [dueAt, setDueAt] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("Net 15");
  const [notes, setNotes] = useState("");
  const [issueImmediately, setIssueImmediately] = useState(true);
  const [attachPaymentLink, setAttachPaymentLink] = useState(true);
  const [lines, setLines] = useState<DraftLine[]>([
    { productId: "", description: "", quantity: "1", unitPriceMajor: "100.00", taxPercent: "0" },
  ]);
  const [saving, setSaving] = useState(false);

  const qs = new URLSearchParams({ status, ...(search.trim() ? { search: search.trim() } : {}) }).toString();
  const { data, isLoading } = useQuery<{ invoices: InvoiceRow[] }>({
    queryKey: ["invoices", qs],
    queryFn: async () => {
      const res = await fetch(`/api/v1/invoices?${qs}`);
      if (!res.ok) throw new Error("Failed to load invoices");
      return res.json();
    },
  });

  const { data: custData } = useQuery<{ customers: CustomerOption[] }>({
    queryKey: ["customers-select"],
    queryFn: async () => (await fetch("/api/v1/customers")).json(),
  });

  const { data: prodData } = useQuery<{ products: ProductOption[] }>({
    queryKey: ["products-select"],
    queryFn: async () => (await fetch("/api/v1/products?activeOnly=true")).json(),
  });

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);

  function updateLine(idx: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function applyProduct(idx: number, productId: string) {
    const prod = (prodData?.products ?? []).find((p) => p.id === productId);
    if (!prod) {
      updateLine(idx, { productId: "" });
      return;
    }
    const dec = getCurrencyDecimals(prod.currency || currency);
    updateLine(idx, {
      productId,
      description: prod.name,
      unitPriceMajor: (prod.unitPriceMinor / 10 ** dec).toFixed(dec),
      taxPercent: (prod.taxRateBps / 100).toFixed(2),
    });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const targetCust = customerId || custData?.customers?.[0]?.id;
    if (!targetCust) {
      toast.error("Please create a customer first before creating an invoice.");
      return;
    }
    setSaving(true);
    try {
      const payloadItems = lines.map((l) => ({
        productId: l.productId || undefined,
        description: l.description.trim() || "Professional Services",
        quantityMilli: Math.max(1, Math.round((Number(l.quantity) || 1) * 1000)),
        unitPriceMinor: parseMajorToMinor(l.unitPriceMajor || "0", currency, { allowZero: true }),
        taxRateBps: Math.max(0, Math.round((Number(l.taxPercent) || 0) * 100)),
      }));

      const res = await fetch("/api/v1/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: targetCust,
          currency,
          dueAt: dueAt || undefined,
          paymentTerms,
          notes: notes || undefined,
          issueImmediately,
          attachPaymentLink,
          items: payloadItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to create invoice");
      toast.success(`Invoice ${json.invoice.invoiceNumber} created`);
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create invoice");
    } finally {
      setSaving(false);
    }
  }

  const invoices = data?.invoices ?? [];
  const customers = custData?.customers ?? [];
  const products = prodData?.products ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Accept Payments — Invoices</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Create multi-currency itemized invoices with PDF download, email delivery, attached payment links, QR codes, and partial payment tracking.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> Create Invoice
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-64">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice # or customer..."
            className="pl-8 text-xs"
          />
        </div>
        {["ALL", "DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              status === s
                ? "bg-[#635BFF] text-white"
                : "border border-[#E5E7EB] bg-[#FFFFFF] text-[#475569] hover:text-[#172033]"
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
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Total / Paid / Due</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                    Loading invoices...
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <FileText className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No invoices found</div>
                    <p className="mt-1 text-[#64748B]">
                      Create an invoice to bill customers and collect verified payments.
                    </p>
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const dueMinor = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
                  return (
                    <tr key={inv.id} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/invoices/${inv.id}`}
                          className="font-mono font-semibold text-[#635BFF] hover:underline"
                        >
                          {inv.invoiceNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#172033]">
                          {inv.customer?.name || "Customer"}
                        </div>
                        <div className="text-[11px] text-[#64748B]">{inv.customer?.email || "—"}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#172033]">
                          {formatMoney(inv.amountMinor, inv.currency)}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Paid {formatMoney(inv.amountPaidMinor, inv.currency)} · Due{" "}
                          {formatMoney(dueMinor, inv.currency)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={inv.invoiceStatus} />
                      </td>
                      <td className="px-4 py-3 text-[#475569]">
                        {inv.dueAt ? inv.dueAt.slice(0, 10) : "On receipt"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <Link href={`/dashboard/invoices/${inv.id}`}>
                            <Button variant="secondary" size="sm">
                              Manage
                            </Button>
                          </Link>
                          <a href={`/api/v1/invoices/${inv.id}/pdf`}>
                            <Button variant="secondary" size="sm" title="Download PDF">
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Create Invoice Modal */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Business Invoice</DialogTitle>
            <DialogDescription>
              Totals and taxes are verified server-side using integer minor units.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="inv-cust">Customer</Label>
                <select
                  id="inv-cust"
                  value={customerId || customers[0]?.id || ""}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  {customers.length === 0 ? (
                    <option value="">No customers found — add one first</option>
                  ) : (
                    customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.email})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-curr">Currency</Label>
                <select
                  id="inv-curr"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2 text-xs"
                >
                  {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Line Items</Label>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setLines((prev) => [
                      ...prev,
                      { productId: "", description: "", quantity: "1", unitPriceMajor: "0.00", taxPercent: "0" },
                    ])
                  }
                >
                  <Plus className="mr-1 h-3 w-3" /> Add Line
                </Button>
              </div>
              {lines.map((line, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-[#E5E7EB] p-2.5 sm:grid-cols-12"
                >
                  {products.length > 0 && (
                    <div className="sm:col-span-3">
                      <select
                        value={line.productId}
                        onChange={(e) => applyProduct(idx, e.target.value)}
                        className="h-8 w-full rounded border border-[#E5E7EB] bg-[#FFFFFF] px-2 text-xs"
                      >
                        <option value="">Custom item</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className={products.length > 0 ? "sm:col-span-4" : "sm:col-span-6"}>
                    <Input
                      placeholder="Description"
                      value={line.description}
                      onChange={(e) => updateLine(idx, { description: e.target.value })}
                      className="h-8 text-xs"
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      placeholder="Unit price"
                      value={line.unitPriceMajor}
                      onChange={(e) => updateLine(idx, { unitPriceMajor: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1 sm:col-span-1">
                    <Input
                      placeholder="Tax%"
                      value={line.taxPercent}
                      onChange={(e) => updateLine(idx, { taxPercent: e.target.value })}
                      className="h-8 text-xs"
                      title="Tax percentage"
                    />
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-[#DC4545]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-due">Due Date (Optional)</Label>
                <Input
                  id="inv-due"
                  type="date"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-terms">Payment Terms</Label>
                <Input
                  id="inv-terms"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="inv-notes">Customer Notes (Optional)</Label>
              <Input
                id="inv-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Thank you for your business."
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-[#475569]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={issueImmediately}
                  onChange={(e) => setIssueImmediately(e.target.checked)}
                  className="accent-[#635BFF]"
                />
                <span>Issue immediately (otherwise Draft)</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={attachPaymentLink}
                  onChange={(e) => setAttachPaymentLink(e.target.checked)}
                  className="accent-[#635BFF]"
                />
                <span>Attach online payment link</span>
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || customers.length === 0}>
                {saving ? "Creating..." : "Create Invoice"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
