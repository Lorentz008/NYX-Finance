"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, BellRing, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

interface OpsStatusResponse {
  metrics: {
    failedWebhooks24h: number;
    unreconciledTransactions: number;
    pendingCustomerUtrs: number;
    overdueInvoices: number;
  };
  alerting: {
    orgWebhookConfigured: boolean;
    orgWebhookMasked: string | null;
    globalAlertConfigured: boolean;
  };
}

export function OpsDiagnosticsCard() {
  const queryClient = useQueryClient();
  const [alertUrl, setAlertUrl] = useState("");
  const [savingUrl, setSavingUrl] = useState(false);
  const [runningSweep, setRunningSweep] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);

  const { data } = useQuery<OpsStatusResponse>({
    queryKey: ["ops-status"],
    queryFn: async () => {
      const res = await fetch("/api/v1/ops/status");
      if (!res.ok) throw new Error("Failed to load ops metrics");
      return res.json();
    },
  });

  async function handleRunSweep() {
    setRunningSweep(true);
    try {
      const res = await fetch("/api/v1/cron/run-now", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Sync sweep failed");
      const s = json.summary;
      toast.success(
        `Sweep done: ${s.providerSyncs.recordsSynced} synced, ${s.webhookRetries.delivered} webhooks retried, ${s.feeAutomations.remindersSent} reminder(s).`
      );
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not run sync sweep");
    } finally {
      setRunningSweep(false);
    }
  }

  async function handleSaveAlertWebhook(e: React.FormEvent) {
    e.preventDefault();
    setSavingUrl(true);
    try {
      const res = await fetch("/api/v1/ops/status", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertWebhookUrl: alertUrl.trim() || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save alert webhook");
      setAlertUrl("");
      toast.success(json.cleared ? "Ops alert webhook cleared" : "Encrypted ops alert webhook saved");
      await queryClient.invalidateQueries({ queryKey: ["ops-status"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save ops webhook");
    } finally {
      setSavingUrl(false);
    }
  }

  async function handleTestAlert() {
    setTestingAlert(true);
    try {
      const res = await fetch("/api/v1/ops/status", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Alert test failed");
      if (json.sent) {
        toast.success("Live operational alert delivered!");
      } else {
        toast.error(`Alert delivery skipped: ${json.reason || "Check webhook endpoint"}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not test ops alert");
    } finally {
      setTestingAlert(false);
    }
  }

  const m = data?.metrics;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-[#635BFF]" /> Production Sync, Reconciliation &amp; Alerting
          </CardTitle>
          <CardDescription>
            Live operational queue counts, on-demand gateway/UTR sweep, and Slack/Discord failure alerting.
          </CardDescription>
        </div>
        <Button type="button" size="sm" variant="secondary" disabled={runningSweep} onClick={handleRunSweep}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${runningSweep ? "animate-spin" : ""}`} />
          {runningSweep ? "Running Sweep..." : "Run Sync & Sweep Now"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Failed Webhooks (24h)</div>
            <div className={`nyx-num mt-1 text-lg font-semibold ${(m?.failedWebhooks24h ?? 0) > 0 ? "text-[#DC4545]" : "text-[#172033]"}`}>
              {m?.failedWebhooks24h ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Unreconciled Payments</div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#172033]">
              {m?.unreconciledTransactions ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Pending UTR Checks</div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#D97706]">
              {m?.pendingCustomerUtrs ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
            <div className="text-[#64748B]">Overdue Invoices</div>
            <div className="nyx-num mt-1 text-lg font-semibold text-[#172033]">
              {m?.overdueInvoices ?? 0}
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveAlertWebhook} className="space-y-2 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <Label htmlFor="ops-alert-url" className="font-semibold text-[#172033]">
              Workspace Ops Alert Webhook (Slack / Discord / PagerDuty HTTPS)
            </Label>
            <span className="text-[11px] text-[#64748B]">
              {data?.alerting.orgWebhookConfigured
                ? `Active: ${data.alerting.orgWebhookMasked}`
                : data?.alerting.globalAlertConfigured
                  ? "Using server ALERT_WEBHOOK_URL"
                  : "Not configured"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              id="ops-alert-url"
              value={alertUrl}
              onChange={(e) => setAlertUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/... (encrypted at rest)"
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={savingUrl}>
              <Save className="mr-1.5 h-3.5 w-3.5" />
              {savingUrl ? "Saving..." : alertUrl.trim() ? "Save Webhook" : "Clear"}
            </Button>
            {(data?.alerting.orgWebhookConfigured || data?.alerting.globalAlertConfigured) && (
              <Button type="button" size="sm" variant="secondary" disabled={testingAlert} onClick={handleTestAlert}>
                <BellRing className="mr-1.5 h-3.5 w-3.5" />
                {testingAlert ? "Sending..." : "Test Alert"}
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
