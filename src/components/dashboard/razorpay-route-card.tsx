"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Split, CheckCircle2, Info } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { RouteSplitConfig } from "@/lib/integrations/razorpay/route-splits";

export function RazorpayRouteCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [linkedAccountId, setLinkedAccountId] = useState("");
  const [recipientLabel, setRecipientLabel] = useState("");
  const [splitPercent, setSplitPercent] = useState("1.00");
  const [splitMode, setSplitMode] = useState<
    "RETAIN_PLATFORM_COMMISSION" | "TRANSFER_PERCENT_TO_ACCOUNT"
  >("RETAIN_PLATFORM_COMMISSION");
  const [onHold, setOnHold] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<{ config: RouteSplitConfig }>({
    queryKey: ["razorpay-route-splits"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/razorpay/route-splits");
      if (!res.ok) throw new Error("Failed to load Route split configuration");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setLinkedAccountId(data.config.linkedAccountId || "");
    setRecipientLabel(data.config.recipientLabel || "");
    setSplitPercent((data.config.splitBps / 100).toFixed(2));
    setSplitMode(data.config.splitMode);
    setOnHold(data.config.onHoldUntilSettlement);
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const pctNum = Number.parseFloat(splitPercent || "1");
      if (Number.isNaN(pctNum) || pctNum < 0 || pctNum > 99) {
        throw new Error("Enter a valid percentage between 0% and 99%.");
      }
      const splitBps = Math.round(pctNum * 100);

      const res = await fetch("/api/v1/integrations/razorpay/route-splits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          linkedAccountId: linkedAccountId.trim() || null,
          recipientLabel: recipientLabel.trim() || null,
          splitBps,
          splitMode,
          onHoldUntilSettlement: onHold,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Failed to update Route settings");
      }
      toast.success("Razorpay Route split rule saved");
      await queryClient.invalidateQueries({ queryKey: ["razorpay-route-splits"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save Route rule");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Split className="h-4 w-4 text-[#635BFF]" /> Razorpay Route Marketplace Splits
            </CardTitle>
            <CardDescription>
              Automatically split Razorpay Checkout payments between a partner institute Linked Account (<code>acc_...</code>) and your platform commission under RBI-licensed nodal settlement.
            </CardDescription>
          </div>
          {data?.config?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Active ({(data.config.splitBps / 100).toFixed(2)}%)
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1]"
            />
            Enable automatic Razorpay Route split on Checkout orders
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Razorpay Linked Account ID</Label>
              <Input
                value={linkedAccountId}
                onChange={(e) => setLinkedAccountId(e.target.value)}
                placeholder="acc_NyxCampus001"
              />
            </div>
            <div>
              <Label>Recipient / Institute Label</Label>
              <Input
                value={recipientLabel}
                onChange={(e) => setRecipientLabel(e.target.value)}
                placeholder="Partner College / Merchant Escrow"
              />
            </div>
            <div>
              <Label>Split Mode</Label>
              <Select
                value={splitMode}
                onChange={(e) =>
                  setSplitMode(
                    e.target.value as
                      | "RETAIN_PLATFORM_COMMISSION"
                      | "TRANSFER_PERCENT_TO_ACCOUNT"
                  )
                }
              >
                <option value="RETAIN_PLATFORM_COMMISSION">
                  Settle (100% − Fee) to Linked Account (Retain Platform %)
                </option>
                <option value="TRANSFER_PERCENT_TO_ACCOUNT">
                  Transfer Exact % to Linked Account
                </option>
              </Select>
            </div>
            <div>
              <Label>Commission / Split Percentage (%)</Label>
              <Input
                value={splitPercent}
                onChange={(e) => setSplitPercent(e.target.value)}
                placeholder="1.00"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#475569]">
            <input
              type="checkbox"
              checked={onHold}
              onChange={(e) => setOnHold(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1]"
            />
            Put Route transfer on settlement hold (`on_hold: 1`) until dispute window clears
          </label>

          <div className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-[11px] text-[#64748B]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#635BFF]" />
            <span>
              Requires Razorpay Route activation on your connected Razorpay merchant account. Splits run inside Razorpay&apos;s nodal escrow account; NYX never holds customer funds directly.
            </span>
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Rule..." : "Save Route Split Rule"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
