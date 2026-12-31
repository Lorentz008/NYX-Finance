"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { Package, Plus, Search, Archive } from "lucide-react";
import { formatMoney, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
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

interface ProductRow {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  type: "SERVICE" | "PRODUCT";
  unitPriceMinor: number;
  currency: string;
  taxRateBps: number;
  taxCode: string | null;
  inventoryQuantity: number | null;
  active: boolean;
}

export default function ProductsPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sku, setSku] = useState("");
  const [type, setType] = useState<"SERVICE" | "PRODUCT">("SERVICE");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);
  const [priceMajor, setPriceMajor] = useState("99.00");
  const [taxPercent, setTaxPercent] = useState("0");
  const [taxCode, setTaxCode] = useState("");
  const [inventoryQty, setInventoryQty] = useState("");
  const [saving, setSaving] = useState(false);

  const { data, isLoading } = useQuery<{ products: ProductRow[] }>({
    queryKey: ["products", search],
    queryFn: async () => {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
      const res = await fetch(`/api/v1/products${qs}`);
      if (!res.ok) throw new Error("Failed to load products");
      return res.json();
    },
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const unitPriceMinor = parseMajorToMinor(priceMajor, currency, { allowZero: true });
      const taxBps = Math.round((Number(taxPercent) || 0) * 100);
      const res = await fetch("/api/v1/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          sku: sku.trim() || undefined,
          type,
          unitPriceMinor,
          currency,
          taxRateBps: taxBps,
          taxCode: taxCode.trim() || undefined,
          inventoryQuantity:
            type === "PRODUCT" && inventoryQty.trim() !== ""
              ? Number.parseInt(inventoryQty, 10)
              : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to save product");
      toast.success("Catalogue item created");
      setOpen(false);
      setName("");
      setDescription("");
      setSku("");
      setTaxCode("");
      await queryClient.invalidateQueries({ queryKey: ["products"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create item");
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(id: string) {
    const res = await fetch(`/api/v1/products/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Could not archive item");
      return;
    }
    toast.success("Item archived");
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  const products = data?.products ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Products &amp; Services</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Reusable catalog items with integer pricing and configurable tax rates for Invoices and Payment Requests.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-56">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, SKU, tax code..."
              className="pl-8 text-xs"
            />
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Item
          </Button>
        </div>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Item / SKU</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Unit Price</th>
                <th className="px-4 py-3">Tax Rate / Code</th>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#64748B]">
                    Loading catalogue...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <Package className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No products or services yet</div>
                    <p className="mt-1 text-[#64748B]">
                      Add items to speed up invoice line-item creation.
                    </p>
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">{p.name}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {p.sku ? `SKU: ${p.sku}` : p.description || "—"}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">{p.type}</td>
                    <td className="px-4 py-3 font-semibold text-[#172033]">
                      {formatMoney(p.unitPriceMinor, p.currency)}
                    </td>
                    <td className="px-4 py-3 text-[#475569]">
                      {(p.taxRateBps / 100).toFixed(2)}% {p.taxCode ? `(${p.taxCode})` : ""}
                    </td>
                    <td className="px-4 py-3 text-[#64748B]">
                      {p.inventoryQuantity !== null ? p.inventoryQuantity : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.active ? "ACTIVE" : "CLOSED"} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleArchive(p.id)}
                        title="Archive item"
                      >
                        <Archive className="h-3.5 w-3.5 text-[#64748B]" />
                      </Button>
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
            <DialogTitle>New Product or Service</DialogTitle>
            <DialogDescription>
              Saved with exact minor-unit pricing and configurable tax rate.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="prod-name">Name</Label>
                <Input
                  id="prod-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Advisory Retainer"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prod-type">Category</Label>
                <select
                  id="prod-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as "SERVICE" | "PRODUCT")}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="SERVICE">Service</option>
                  <option value="PRODUCT">Product</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="prod-curr">Currency</Label>
                <select
                  id="prod-curr"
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
                <Label htmlFor="prod-price">Unit Price</Label>
                <Input
                  id="prod-price"
                  value={priceMajor}
                  onChange={(e) => setPriceMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prod-tax">Tax %</Label>
                <Input
                  id="prod-tax"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="prod-sku">SKU (Optional)</Label>
                <Input id="prod-sku" value={sku} onChange={(e) => setSku(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prod-taxcode">Tax / HSN Code (Optional)</Label>
                <Input
                  id="prod-taxcode"
                  value={taxCode}
                  onChange={(e) => setTaxCode(e.target.value)}
                />
              </div>
            </div>
            {type === "PRODUCT" && (
              <div className="space-y-1.5">
                <Label htmlFor="prod-inv">Inventory Quantity (Optional)</Label>
                <Input
                  id="prod-inv"
                  type="number"
                  min={0}
                  value={inventoryQty}
                  onChange={(e) => setInventoryQty(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="prod-desc">Description</Label>
              <Input
                id="prod-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Item"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
