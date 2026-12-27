"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Webhook, Send, Trash2, ShieldCheck, RefreshCw, KeyRound } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate } from "@/lib/utils";

interface WebhookEndpoint {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  secretPreview: string;
  active: boolean;
  mode: string;
  maxRetries?: number;
  retryBackoffSeconds?: number;
  lastRotatedAt?: string | null;
}

interface WebhookEventRow {
  id: string;
  webhookId: string;
  eventType: string;
  signature: string;
  deliveryStatus: string;
  httpStatus: number | null;
  attempts: number;
  payload: unknown;
  createdAt: string;
  webhook: { url: string };
}

const ALL_EVENTS = [
  "payment.captured",
  "payment.authorized",
  "payment.failed",
  "payment.cancelled",
  "refund.processed",
  "payout.processed",
  "subscription.renewed",
  "subscription.past_due",
  "reconciliation.discrepancy",
];

export default function WebhooksPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpoint | null>(null);
  const [rotateTarget, setRotateTarget] = useState<WebhookEndpoint | null>(null);
  const [url, setUrl] = useState("https://example.com/webhooks/nyx");
  const [description, setDescription] = useState("Event Handler");
  const [maxRetries, setMaxRetries] = useState("3");
  const [backoffSec, setBackoffSec] = useState("60");
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    "payment.captured",
    "refund.processed",
  ]);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [verifyPayload, setVerifyPayload] = useState("");
  const [verifySig, setVerifySig] = useState("");
  const [verifyWebhookId, setVerifyWebhookId] = useState("");
  const [verifyResult, setVerifyResult] = useState<boolean | null>(null);

  const { data, isLoading } = useQuery<{
    webhooks: WebhookEndpoint[];
    events: WebhookEventRow[];
  }>({
    queryKey: ["webhooks"],
    queryFn: async () => (await fetch("/api/v1/webhooks")).json(),
  });

  function toggleEvent(ev: string) {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          description,
          events: selectedEvents,
          maxRetries: Number.parseInt(maxRetries, 10) || 3,
          retryBackoffSeconds: Number.parseInt(backoffSec, 10) || 60,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to add webhook");
      setRevealedSecret(json.signingSecret);
      setOpen(false);
      toast.success("Webhook endpoint registered");
      queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error adding webhook");
    } finally {
      setBusy(false);
    }
  }

  async function sendTestPing(id: string) {
    const res = await fetch(`/api/v1/webhooks/${id}`, { method: "POST" });
    if (res.ok) {
      toast.success("Signed test event dispatched");
      queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    } else {
      toast.error("Dispatch failed");
    }
  }

  async function redeliverEvent(eventId: string) {
    const res = await fetch(`/api/v1/webhooks/events/${eventId}/retry`, { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      toast.success(
        `Redelivery #${json.event.attempts}: ${json.event.deliveryStatus} (HTTP ${json.event.httpStatus})`
      );
      queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    } else {
      toast.error(json?.error?.message || "Redelivery failed");
    }
  }

  async function confirmRotateSecret() {
    if (!rotateTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/webhooks/${rotateTarget.id}/rotate-secret`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Rotation failed");
      setRevealedSecret(json.signingSecret);
      setRotateTarget(null);
      toast.success("Webhook signing secret rotated");
      queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rotation error");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteWebhook() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/webhooks/${deleteTarget.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("Webhook removed");
        setDeleteTarget(null);
        queryClient.invalidateQueries({ queryKey: ["webhooks"] });
      }
    } finally {
      setBusy(false);
    }
  }

  async function runVerify(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/webhooks/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhookId: verifyWebhookId || webhooks[0]?.id,
        payload: verifyPayload,
        signatureHeader: verifySig,
      }),
    });
    const json = await res.json();
    setVerifyResult(Boolean(json.verified));
  }

  const webhooks = data?.webhooks ?? [];
  const events = data?.events ?? [];

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Webhooks</h1>
          <p className="text-xs text-[#64748B]">
            Configure endpoints, retry policies, secret rotation, and inspect HMAC-SHA256 deliveries.
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Add endpoint
        </Button>
      </div>

      {revealedSecret && (
        <div className="rounded-xl border border-slate-800 bg-[#0F172A] p-4 text-xs text-slate-100">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-emerald-400">
              Webhook Signing Secret (save securely — shown once):
            </span>
            <button
              type="button"
              onClick={() => setRevealedSecret(null)}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
          <div className="mt-1.5 font-mono text-white">{revealedSecret}</div>
        </div>
      )}

      {isLoading ? (
        <div className="h-48 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : webhooks.length === 0 ? (
        <EmptyState
          icon={Webhook}
          title="No webhook endpoints configured"
          description="Register an endpoint to receive real-time signed payment and refund events."
          action={<Button onClick={() => setOpen(true)}>Add endpoint</Button>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {webhooks.map((w) => (
            <Card key={w.id}>
              <CardContent className="p-5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono font-semibold text-[#172033]">{w.url}</div>
                    <div className="mt-1 text-[#64748B]">
                      {w.description || "Endpoint"} · Retries: {w.maxRetries ?? 3} (
                      {w.retryBackoffSeconds ?? 60}s backoff)
                    </div>
                  </div>
                  <Badge variant={w.active ? "success" : "secondary"}>
                    {w.active ? "Active" : "Paused"}
                  </Badge>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {w.events.map((ev) => (
                    <span
                      key={ev}
                      className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 font-mono text-[10px] text-[#475569]"
                    >
                      {ev}
                    </span>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3">
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Secret: {w.secretPreview}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => sendTestPing(w.id)}>
                      <Send className="h-3 w-3" /> Test
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setRotateTarget(w)}>
                      <KeyRound className="h-3 w-3" /> Rotate secret
                    </Button>
                    <Button size="sm" variant="danger-outline" onClick={() => setDeleteTarget(w)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Delivery Logs + Verifier */}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Delivery History &amp; Redelivery</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {events.length === 0 ? (
              <p className="text-[#64748B]">No deliveries recorded yet.</p>
            ) : (
              events.slice(0, 12).map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0F172A] p-3 text-slate-100"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-indigo-300">
                      {ev.eventType}{" "}
                      <span className="text-[10px] font-normal text-slate-400">
                        (Attempt #{ev.attempts})
                      </span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-400">
                      Sig: {ev.signature.slice(0, 40)}...
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="text-[11px] font-medium text-indigo-300 hover:underline"
                      onClick={() => {
                        setVerifyWebhookId(ev.webhookId);
                        setVerifyPayload(JSON.stringify(ev.payload));
                        setVerifySig(ev.signature);
                        setVerifyResult(null);
                      }}
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                      onClick={() => redeliverEvent(ev.id)}
                    >
                      <RefreshCw className="h-3 w-3" /> Redeliver
                    </button>
                    <StatusBadge status={ev.deliveryStatus} />
                    <span className="text-[10px] text-slate-400">{formatDate(ev.createdAt, true)}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#16A36A]" /> HMAC Verifier
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={runVerify} className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label>Raw JSON Payload</Label>
                <Textarea
                  value={verifyPayload}
                  onChange={(e) => setVerifyPayload(e.target.value)}
                  placeholder='{"id":"evt_..."}'
                  className="font-mono text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label>X-Nyx-Signature Header</Label>
                <Input
                  value={verifySig}
                  onChange={(e) => setVerifySig(e.target.value)}
                  placeholder="t=1700000000,v1=..."
                  className="font-mono text-xs"
                  required
                />
              </div>
              <Button type="submit" size="sm" className="w-full">
                Verify Signature
              </Button>
              {verifyResult !== null && (
                <div
                  className={
                    verifyResult
                      ? "rounded-lg border border-[#16A36A]/30 bg-[#ECFDF5] p-2.5 text-[#15803D]"
                      : "rounded-lg border border-[#DC4545]/30 bg-[#FEF2F2] p-2.5 text-[#B91C1C]"
                  }
                >
                  {verifyResult ? "Valid HMAC-SHA256 signature" : "Invalid or expired signature"}
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Register Webhook Endpoint</DialogTitle>
            <DialogDescription>Subscribe to NYX financial events with configurable retry policy.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Endpoint URL</Label>
              <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Max Retries</Label>
                <Input type="number" min={1} max={10} value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Backoff (seconds)</Label>
                <Input type="number" min={10} max={3600} value={backoffSec} onChange={(e) => setBackoffSec(e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Subscribed Events</Label>
              <div className="grid grid-cols-2 gap-2">
                {ALL_EVENTS.map((ev) => (
                  <label key={ev} className="flex items-center gap-2 text-xs text-[#475569]">
                    <input
                      type="checkbox"
                      checked={selectedEvents.includes(ev)}
                      onChange={() => toggleEvent(ev)}
                      className="accent-[#635BFF]"
                    />
                    <span className="font-mono text-[11px]">{ev}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || selectedEvents.length === 0}>
                Create Endpoint
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onOpenChange={(o) => !o && setRotateTarget(null)}
        title="Rotate Webhook Signing Secret"
        description={`Generate a new signing secret for "${rotateTarget?.url}"? Update your server verification secret immediately after rotating.`}
        confirmLabel="Rotate Secret"
        variant="default"
        loading={busy}
        onConfirm={confirmRotateSecret}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Webhook Endpoint"
        description={`Remove webhook "${deleteTarget?.url}"? Events will stop dispatching to this endpoint.`}
        confirmLabel="Delete Endpoint"
        variant="danger"
        loading={busy}
        onConfirm={confirmDeleteWebhook}
      />
    </div>
  );
}
