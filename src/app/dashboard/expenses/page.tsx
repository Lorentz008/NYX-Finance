"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { Wallet, Plus, Upload, Paperclip, FileSpreadsheet } from "lucide-react";
import { formatMoney, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ExpenseRow {
  id: string;
  vendor: string;
  category: string;
  amountMinor: number;
  taxMinor: number;
  currency: string;
  expenseDate: string;
  paymentMethod: string | null;
  description: string | null;
  sourceType: "MANUAL" | "CSV_IMPORT";
  isRecurring: boolean;
  recurringInterval: string | null;
  attachments: Array<{ id: string; fileName: string; mimeType: string }>;
}

interface ExpensesResponse {
  expenses: ExpenseRow[];
  summary: {
    count: number;
    totalsByCurrency: Record<string, number>;
    byCategory: Record<string, Record<string, number>>;
  };
}

const CATEGORIES = [
  "SALARIES",
  "MARKETING",
  "SOFTWARE",
  "RENT",
  "UTILITIES",
  "TRAVEL",
  "EQUIPMENT",
  "OPERATIONS",
  "OTHER",
];

export default function ExpensesPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [category, setCategory] = useState("ALL");
  const [month, setMonth] = useState("");
  const [open, setOpen] = useState(false);

  const [vendor, setVendor] = useState("");
  const [newCategory, setNewCategory] = useState("SOFTWARE");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);
  const [amountMajor, setAmountMajor] = useState("49.00");
  const [taxMajor, setTaxMajor] = useState("0.00");
  const [storeLocationTag, setStoreLocationTag] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState("Corporate Card");
  const [description, setDescription] = useState("");
  const [isRecurring, setIsRecurring] = useState(false);
  const [saving, setSaving] = useState(false);

  const qs = new URLSearchParams({
    category,
    ...(month ? { month } : {}),
  }).toString();

  const { data, isLoading } = useQuery<ExpensesResponse>({
    queryKey: ["expenses", qs],
    queryFn: async () => {
      const res = await fetch(`/api/v1/expenses?${qs}`);
      if (!res.ok) throw new Error("Failed to load expenses");
      return res.json();
    },
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const amountMinor = parseMajorToMinor(amountMajor, currency);
      const taxMinor = taxMajor.trim()
        ? parseMajorToMinor(taxMajor, currency, { allowZero: true })
        : 0;
      const res = await fetch("/api/v1/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendor: vendor.trim(),
          category: newCategory,
          amountMinor,
          taxMinor,
          currency,
          expenseDate,
          paymentMethod,
          description:
            [
              storeLocationTag.trim() ? `[Store: ${storeLocationTag.trim()}]` : null,
              description.trim() || null,
            ]
              .filter(Boolean)
              .join(" ") || undefined,
          isRecurring,
          recurringInterval: isRecurring ? "MONTHLY" : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to record expense");
      toast.success("Expense recorded");
      setOpen(false);
      setVendor("");
      setStoreLocationTag("");
      setDescription("");
      await queryClient.invalidateQueries({ queryKey: ["expenses"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record expense");
    } finally {
      setSaving(false);
    }
  }

  async function handleReceiptUpload(expenseId: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/v1/expenses/${expenseId}/attachments`, {
      method: "POST",
      body: form,
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error?.message || "Receipt upload failed");
      return;
    }
    toast.success("Receipt uploaded");
    await queryClient.invalidateQueries({ queryKey: ["expenses"] });
  }

  const expenses = data?.expenses ?? [];
  const totalsByCurrency = Object.entries(data?.summary.totalsByCurrency ?? {});

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Expense Management</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Track recorded business expenses and receipts. Manual and CSV entries remain labeled separately from verified bank feeds.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard/integrations">
            <Button variant="secondary" size="sm">
              <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" /> Import Expense CSV
            </Button>
          </Link>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Record Expense
          </Button>
        </div>
      </div>

      {/* Summary & Filters */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="pt-4">
            <div className="text-xs text-[#64748B]">Recorded Expenses (Filtered)</div>
            <div className="mt-1 space-y-0.5">
              {totalsByCurrency.length === 0 ? (
                <div className="text-xl font-semibold text-[#172033]">0</div>
              ) : (
                totalsByCurrency.map(([curr, amt]) => (
                  <div key={curr} className="text-lg font-bold text-[#172033]">
                    {formatMoney(amt, curr)} <span className="text-xs text-[#64748B]">{curr}</span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 space-y-1.5">
            <Label htmlFor="exp-cat-filter" className="text-xs text-[#64748B]">
              Filter by Category
            </Label>
            <select
              id="exp-cat-filter"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
            >
              <option value="ALL">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 space-y-1.5">
            <Label htmlFor="exp-month-filter" className="text-xs text-[#64748B]">
              Filter by Month
            </Label>
            <Input
              id="exp-month-filter"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Vendor &amp; Description</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Amount (Tax)</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Receipts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                    Loading expenses...
                  </td>
                </tr>
              ) : expenses.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <Wallet className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No recorded expenses</div>
                    <p className="mt-1 text-[#64748B]">
                      Record vendor expenses manually or import a CSV ledger.
                    </p>
                  </td>
                </tr>
              ) : (
                expenses.map((exp) => (
                  <tr key={exp.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#172033]">
                        {exp.vendor}
                        {exp.isRecurring && (
                          <span className="ml-1.5 rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-medium text-[#635BFF]">
                            Recurring
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {exp.description || exp.paymentMethod || "—"}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">{exp.category}</td>
                    <td className="px-4 py-3 font-semibold text-[#172033]">
                      {formatMoney(exp.amountMinor, exp.currency)}
                      {exp.taxMinor > 0 && (
                        <div className="text-[11px] font-normal text-[#64748B]">
                          Tax: {formatMoney(exp.taxMinor, exp.currency)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-[#F1F3F6] px-2 py-0.5 text-[10px] font-medium text-[#475569]">
                        {exp.sourceType === "MANUAL" ? "Manual Entry" : "CSV Import"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">{exp.expenseDate.slice(0, 10)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {exp.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={`/api/v1/expenses/${exp.id}/attachments/${att.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] px-2 py-1 text-[11px] text-[#635BFF] hover:bg-[#F7F8FA]"
                          >
                            <Paperclip className="h-3 w-3" /> {att.fileName.slice(0, 12)}
                          </a>
                        ))}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#E5E7EB] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#F7F8FA]">
                          <Upload className="h-3 w-3" /> Attach
                          <input
                            type="file"
                            className="hidden"
                            accept="image/png,image/jpeg,image/webp,application/pdf"
                            onChange={(e) => handleReceiptUpload(exp.id, e.target.files?.[0])}
                          />
                        </label>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Business Expense</DialogTitle>
            <DialogDescription>
              Logged as a manual entry (distinct from bank-verified outflows).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "Mall Lease (18% GST)", cat: "RENT", curr: "INR", pct: 0.18, recurring: true, descPrefix: "" },
                { label: "Store Fit-Out CapEx (18% GST)", cat: "EQUIPMENT", curr: "INR", pct: 0.18, recurring: false, descPrefix: "[CapEx] Store interior & fixtures" },
                { label: "Karigar Job-Work (5% GST)", cat: "OPERATIONS", curr: "INR", pct: 0.05, recurring: false, descPrefix: "" },
                { label: "Packaging & Shipping (18% GST)", cat: "OPERATIONS", curr: "INR", pct: 0.18, recurring: false, descPrefix: "[Packaging & Logistics]" },
                { label: "Meta / D2C Ads (18% GST)", cat: "MARKETING", curr: "INR", pct: 0.18, recurring: false, descPrefix: "" },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setNewCategory(p.cat);
                    setCurrency(p.curr);
                    setIsRecurring(p.recurring);
                    if (p.descPrefix) setDescription(p.descPrefix);
                    const amt = Number.parseFloat(amountMajor);
                    if (Number.isFinite(amt) && amt > 0) {
                      setTaxMajor(((amt * p.pct) / (1 + p.pct)).toFixed(2));
                    }
                  }}
                  className="rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 text-[10px] font-medium text-[#172033] hover:border-[#635BFF]"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exp-vendor">Vendor / Payee</Label>
                <Input
                  id="exp-vendor"
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  placeholder="AWS, Figma, Landlord..."
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exp-cat">Category</Label>
                <select
                  id="exp-cat"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>Currency</Label>
                <select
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
              <div className="space-y-1.5">
                <Label htmlFor="exp-amt">Amount</Label>
                <Input
                  id="exp-amt"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exp-tax">Tax (Optional)</Label>
                <Input
                  id="exp-tax"
                  value={taxMajor}
                  onChange={(e) => setTaxMajor(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exp-date">Date</Label>
                <Input
                  id="exp-date"
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exp-method">Payment Method</Label>
                <Input
                  id="exp-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exp-store">Store / Showroom Tag (Optional)</Label>
                <Input
                  id="exp-store"
                  value={storeLocationTag}
                  onChange={(e) => setStoreLocationTag(e.target.value)}
                  placeholder="e.g. Kala Ghoda Flagship"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exp-desc">Description</Label>
                <Input
                  id="exp-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={isRecurring}
                onChange={(e) => setIsRecurring(e.target.checked)}
                className="accent-[#635BFF]"
              />
              <span>Monthly recurring expense</span>
            </label>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Expense"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
