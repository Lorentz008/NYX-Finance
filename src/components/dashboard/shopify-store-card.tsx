"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, ShoppingBag } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

interface ShopifyResponse {
  shopify: {
    enabled: boolean;
    storeDomain: string | null;
    hasSecret: boolean;
    updatedAt: string | null;
    webhookUrl: string;
  };
}

export function ShopifyStoreCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(true);
  const [storeDomain, setStoreDomain] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<ShopifyResponse>({
    queryKey: ["shopify-integration"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/shopify");
      if (!res.ok) throw new Error("Could not load Shopify sync settings");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.shopify) return;
    setEnabled(data.shopify.enabled || !data.shopify.hasSecret);
    setStoreDomain(data.shopify.storeDomain || "");
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/integrations/shopify", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          storeDomain: storeDomain.trim() || undefined,
          webhookSecret: webhookSecret.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save Shopify config");
      setWebhookSecret("");
      toast.success("Shopify store order & refund webhook saved");
      await queryClient.invalidateQueries({ queryKey: ["shopify-integration"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update Shopify settings");
    } finally {
      setSaving(false);
    }
  }

  const webhookUrl = data?.shopify.webhookUrl || "";

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShoppingBag className="h-4 w-4 text-[#16A36A]" /> Shopify D2C Storefront Sync
          </CardTitle>
          <CardDescription>
            Auto-sync paid Shopify orders (<code>orders/paid</code>) and refunds (<code>refunds/create</code>) into NYX for unified Tally/GST reconciliation alongside studio bridal orders.
          </CardDescription>
        </div>
        <StatusBadge status={data?.shopify.enabled ? "ACTIVE" : "PENDING"} />
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-3.5">
          {webhookUrl && (
            <div className="space-y-1">
              <Label>Shopify Webhook Destination URL</Label>
              <div className="flex items-center gap-2">
                <Input readOnly value={webhookUrl} className="font-mono text-xs bg-[#F7F8FA]" />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    navigator.clipboard?.writeText(webhookUrl);
                    toast.success("Shopify webhook URL copied");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </Button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                In Shopify Admin → Settings → Notifications → Webhooks, subscribe <code>Order payment</code> and <code>Refund creation</code> to this URL.
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Shopify Store Domain (Optional)</Label>
              <Input
                value={storeDomain}
                onChange={(e) => setStoreDomain(e.target.value)}
                placeholder="yourbrand.myshopify.com"
              />
            </div>
            <div className="space-y-1">
              <Label>
                Shopify Webhook Signing Secret{" "}
                {data?.shopify.hasSecret ? "(Saved — paste to rotate)" : "(Required to enable)"}
              </Label>
              <Input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="shpss_..."
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#334155]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Enable Shopify order &amp; refund ingestion</span>
          </label>

          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Saving..." : "Save Shopify Sync"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
