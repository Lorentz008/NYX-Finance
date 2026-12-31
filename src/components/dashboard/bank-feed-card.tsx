"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Landmark, Copy, RefreshCw, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

interface BankFeedResponse {
  config: {
    enabled: boolean;
    providerLabel: string | null;
    hasSecret: boolean;
    webhookUrl: string;
  };
}

export function BankFeedWebhookCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [providerLabel, setProviderLabel] = useState("Account Aggregator / Bank Webhook");
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<BankFeedResponse>({
    queryKey: ["bank-feed-config"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/bank-feed");
      if (!res.ok) throw new Error("Failed to load Bank Feed config");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setProviderLabel(data.config.providerLabel || "Account Aggregator / Bank Webhook");
  }, [data]);

  async function save(rotateSecret: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/integrations/bank-feed", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          providerLabel,
          rotateSecret,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save bank feed");
      if (json.signingSecretOnce) {
        setRevealedSecret(json.signingSecretOnce);
      }
      toast.success("Live Bank Feed webhook configuration updated");
      await queryClient.invalidateQueries({ queryKey: ["bank-feed-config"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save bank feed");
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
              <Landmark className="h-4 w-4 text-[#635BFF]" /> Live Bank Feed / Account Aggregator Webhook
            </CardTitle>
            <CardDescription>
              Connect your bank alert forwarder, Finvu/Setu Account Aggregator, or ERP webhook to auto-confirm pending UTRs &amp; Roll Numbers in real time without manual CSV uploads.
            </CardDescription>
          </div>
          {data?.config?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Enabled
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-[#CBD5E1]"
          />
          Enable signed real-time bank credit webhook (`X-Nyx-Bank-Signature`)
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Webhook Endpoint URL</Label>
            <div className="flex gap-1.5">
              <Input readOnly value={data?.config?.webhookUrl || ""} className="font-mono text-[11px]" />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (data?.config?.webhookUrl) {
                    void navigator.clipboard.writeText(data.config.webhookUrl);
                    toast.success("Copied Bank Feed URL");
                  }
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div>
            <Label>Bank Feed Source Label</Label>
            <Input
              value={providerLabel}
              onChange={(e) => setProviderLabel(e.target.value)}
            />
          </div>
        </div>

        {revealedSecret && (
          <div className="rounded-lg border border-[#D97706]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
            <div className="font-semibold">One-Time HMAC Signing Secret (copy now):</div>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="break-all">{revealedSecret}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(revealedSecret);
                  toast.success("Copied signing secret");
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => save(true)}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Save &amp; Rotate Secret
          </Button>
          <Button type="button" disabled={saving} onClick={() => save(false)}>
            Save Bank Feed Settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
