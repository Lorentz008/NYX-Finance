"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Tag, Trash2, Plus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney } from "@/lib/money";

interface PromoRuleItem {
  code: string;
  discountBps: number;
  flatMinor?: number;
  maxDiscountMinor?: number;
  minOrderMinor?: number;
  prepaidOnly?: boolean;
  active?: boolean;
}

export function PromoRulesCard() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [discountPercent, setDiscountPercent] = useState("2");
  const [flatMajor, setFlatMajor] = useState("");
  const [maxDiscountMajor, setMaxDiscountMajor] = useState("");
  const [minOrderMajor, setMinOrderMajor] = useState("");
  const [prepaidOnly, setPrepaidOnly] = useState(true);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<{ promos: PromoRuleItem[] }>({
    queryKey: ["org-promos"],
    queryFn: async () => {
      const res = await fetch("/api/v1/promos");
      if (!res.ok) throw new Error("Failed to load promo codes");
      return res.json();
    },
  });

  async function handleSavePromo(e: React.FormEvent) {
    e.preventDefault();
    const pct = Number(discountPercent || "0");
    const flat = Number(flatMajor || "0");
    const maxCap = Number(maxDiscountMajor || "0");
    const minOrder = Number(minOrderMajor || "0");

    if (!code.trim()) {
      toast.error("Enter a promo code (e.g. UPI2 or BRIDAL5)");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/v1/promos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          discountBps: Number.isFinite(pct) ? Math.round(pct * 100) : 0,
          flatMinor: Number.isFinite(flat) && flat > 0 ? Math.round(flat * 100) : undefined,
          maxDiscountMinor:
            Number.isFinite(maxCap) && maxCap > 0 ? Math.round(maxCap * 100) : undefined,
          minOrderMinor:
            Number.isFinite(minOrder) && minOrder > 0 ? Math.round(minOrder * 100) : undefined,
          prepaidOnly,
          active: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not save promo code");
      toast.success(`Promo rule ${json.promo.code} saved for hosted checkout`);
      setCode("");
      setFlatMajor("");
      setMaxDiscountMajor("");
      setMinOrderMajor("");
      await queryClient.invalidateQueries({ queryKey: ["org-promos"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save promo rule");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(targetCode: string) {
    const res = await fetch(`/api/v1/promos?code=${encodeURIComponent(targetCode)}`, {
      method: "DELETE",
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json?.error?.message || "Failed to delete promo rule");
      return;
    }
    toast.success(`Deleted promo code ${targetCode}`);
    await queryClient.invalidateQueries({ queryKey: ["org-promos"] });
  }

  const promos = data?.promos ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Tag className="h-4 w-4 text-violet-600" />
          Checkout Promo &amp; Prepaid Nudge Rules
        </CardTitle>
        <CardDescription>
          Create server-validated discount codes (`UPI2`, `PREPAID5`, etc.) enforced live on hosted
          payment links to convert COD buyers to prepaid UPI/Cards.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleSavePromo} className="grid grid-cols-1 gap-3 sm:grid-cols-6">
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="promo-code">Code</Label>
            <Input
              id="promo-code"
              placeholder="UPI2"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              required
            />
          </div>
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="promo-pct">% Off</Label>
            <Input
              id="promo-pct"
              type="number"
              min="0"
              max="50"
              step="0.5"
              value={discountPercent}
              onChange={(e) => setDiscountPercent(e.target.value)}
            />
          </div>
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="promo-flat">Flat ₹ Off</Label>
            <Input
              id="promo-flat"
              type="number"
              min="0"
              placeholder="0"
              value={flatMajor}
              onChange={(e) => setFlatMajor(e.target.value)}
            />
          </div>
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="promo-cap">Max Cap (₹)</Label>
            <Input
              id="promo-cap"
              type="number"
              min="0"
              placeholder="None"
              value={maxDiscountMajor}
              onChange={(e) => setMaxDiscountMajor(e.target.value)}
            />
          </div>
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="promo-min">Min Order (₹)</Label>
            <Input
              id="promo-min"
              type="number"
              min="0"
              placeholder="0"
              value={minOrderMajor}
              onChange={(e) => setMinOrderMajor(e.target.value)}
            />
          </div>
          <div className="flex flex-col justify-end gap-1.5 sm:col-span-1">
            <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={prepaidOnly}
                onChange={(e) => setPrepaidOnly(e.target.checked)}
              />
              Prepaid only
            </label>
            <Button type="submit" size="sm" disabled={saving}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save Rule"}
            </Button>
          </div>
        </form>

        {promos.length === 0 ? (
          <p className="text-xs text-slate-500">
            No custom promo codes configured yet. Default system offers remain available until you
            add rules above.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {promos.map((rule) => (
              <div key={rule.code} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {rule.code}
                  </span>
                  <StatusBadge status={rule.active === false ? "INACTIVE" : "ACTIVE"} />
                  <span className="text-slate-600 dark:text-slate-300">
                    {rule.discountBps > 0 ? `${(rule.discountBps / 100).toFixed(1)}% off` : ""}
                    {rule.flatMinor ? ` + ${formatMoney(rule.flatMinor, "INR")} flat` : ""}
                    {rule.maxDiscountMinor
                      ? ` (cap ${formatMoney(rule.maxDiscountMinor, "INR")})`
                      : ""}
                    {rule.minOrderMinor
                      ? ` · min ${formatMoney(rule.minOrderMinor, "INR")}`
                      : ""}
                    {rule.prepaidOnly ? " · Prepaid Only" : ""}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => handleDelete(rule.code)}
                  aria-label={`Delete ${rule.code}`}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
