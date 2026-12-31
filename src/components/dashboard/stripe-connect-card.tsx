"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CheckCircle2, Info } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { StripeConnectSplitConfig } from "@/lib/integrations/stripe/connect-splits";

export function StripeConnectSplitCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [destinationAccountId, setDestinationAccountId] = useState("");
  const [recipientLabel, setRecipientLabel] = useState("");
  const [commissionPercent, setCommissionPercent] = useState("1.00");
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<{ config: StripeConnectSplitConfig }>({
    queryKey: ["stripe-connect-splits"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/stripe/connect-splits");
      if (!res.ok) throw new Error("Failed to load Stripe Connect split config");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setDestinationAccountId(data.config.destinationAccountId || "");
    setRecipientLabel(data.config.recipientLabel || "");
    setCommissionPercent((data.config.platformFeeBps / 100).toFixed(2));
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const pctNum = Number.parseFloat(commissionPercent || "1");
      if (Number.isNaN(pctNum) || pctNum < 0 || pctNum > 99) {
        throw new Error("Enter a valid commission percentage between 0% and 99%.");
      }
      const platformFeeBps = Math.round(pctNum * 100);

      const res = await fetch("/api/v1/integrations/stripe/connect-splits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          destinationAccountId: destinationAccountId.trim() || null,
          recipientLabel: recipientLabel.trim() || null,
          platformFeeBps,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save Stripe split rule");
      toast.success("Stripe Connect commission split saved");
      await queryClient.invalidateQueries({ queryKey: ["stripe-connect-splits"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save rule");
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
              <ArrowLeftRight className="h-4 w-4 text-[#635BFF]" /> Stripe Connect Marketplace Splits
            </CardTitle>
            <CardDescription>
              Automatically apply <code>application_fee_amount</code> + <code>transfer_data[destination]</code> on global Stripe PaymentIntents and Checkout sessions.
            </CardDescription>
          </div>
          {data?.config?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Active ({(data.config.platformFeeBps / 100).toFixed(2)}% Fee)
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
            Enable automatic Stripe Connect destination split (`transfer_data`)
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>Connected Account ID (`acct_...`)</Label>
              <Input
                value={destinationAccountId}
                onChange={(e) => setDestinationAccountId(e.target.value)}
                placeholder="acct_1NyxCampus01"
              />
            </div>
            <div>
              <Label>Recipient Label</Label>
              <Input
                value={recipientLabel}
                onChange={(e) => setRecipientLabel(e.target.value)}
                placeholder="Global Partner Merchant"
              />
            </div>
            <div>
              <Label>Platform Fee (% retained)</Label>
              <Input
                value={commissionPercent}
                onChange={(e) => setCommissionPercent(e.target.value)}
                placeholder="1.00"
              />
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-[11px] text-[#64748B]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#635BFF]" />
            <span>
              Stripe automatically routes (100% − platform fee) to the destination connected account (`acct_...`) and credits the retained application fee directly to your Stripe platform balance.
            </span>
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Rule..." : "Save Stripe Split Rule"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
