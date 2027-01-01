"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plug, Plus, ShieldCheck, AlertCircle, CheckCircle2, RefreshCw, Copy } from "lucide-react";
import type { ProviderCapabilities } from "@nyx/shared-types";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { CsvImportPanel } from "@/components/dashboard/csv-import-panel";
import { ReceivingBankCard } from "@/components/dashboard/receiving-bank-card";
import { RazorpayRouteCard } from "@/components/dashboard/razorpay-route-card";
import { StripeConnectSplitCard } from "@/components/dashboard/stripe-connect-card";
import { WhatsAppBusinessCard } from "@/components/dashboard/whatsapp-business-card";
import { BankFeedWebhookCard } from "@/components/dashboard/bank-feed-card";
import { ShopifyStoreCard } from "@/components/dashboard/shopify-store-card";
import { CourierIntegrationCard } from "@/components/dashboard/courier-integration-card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ConnectionItem {
  id: string;
  provider: string;
  displayName: string;
  mode: "TEST" | "LIVE";
  providerAccountId: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  capabilities: ProviderCapabilities;
  connectionStatus: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

interface IntegrationsResponse {
  connections: ConnectionItem[];
  catalog: Array<{ provider: string; capabilities: ProviderCapabilities }>;
}

export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [provider, setProvider] = useState<"RAZORPAY" | "STRIPE" | "PAYPAL" | "CSV" | "MOCK">("RAZORPAY");
  const [displayName, setDisplayName] = useState("");
  const [mode, setMode] = useState<"TEST" | "LIVE">("TEST");
  const [accountId, setAccountId] = useState("");
  const [apiKeyId, setApiKeyId] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [verifyImmediately, setVerifyImmediately] = useState(true);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { data, isLoading } = useQuery<IntegrationsResponse>({
    queryKey: ["integrations"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations");
      if (!res.ok) throw new Error("Failed to load provider connections");
      return res.json();
    },
  });

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          displayName: displayName.trim() || `${provider} (${mode})`,
          mode,
          providerAccountId: accountId.trim(),
          verifyImmediately:
            provider === "STRIPE" || provider === "RAZORPAY" || provider === "PAYPAL"
              ? verifyImmediately
              : false,
          credentials:
            provider === "CSV" || provider === "MOCK"
              ? undefined
              : {
                  apiKeyId: apiKeyId.trim(),
                  apiSecret: apiSecret.trim(),
                  webhookSecret: webhookSecret.trim(),
                },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error?.message || "Failed to connect provider");
      }
      await queryClient.invalidateQueries({ queryKey: ["integrations"] });
      toast.success("Provider connection saved (credentials encrypted at rest)");
      setModalOpen(false);
      setDisplayName("");
      setAccountId("");
      setApiKeyId("");
      setApiSecret("");
      setWebhookSecret("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle(conn: ConnectionItem) {
    const action = conn.connectionStatus === "DISCONNECTED" ? "reconnect" : "disconnect";
    const res = await fetch(`/api/v1/integrations/${conn.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      toast.error("Could not update provider connection");
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["integrations"] });
    toast.success(action === "disconnect" ? "Provider disconnected" : "Provider reconnected");
  }

  async function handleSync(conn: ConnectionItem) {
    try {
      const res = await fetch(`/api/v1/integrations/${conn.id}/sync`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Sync failed");
      await queryClient.invalidateQueries({ queryKey: ["integrations"] });
      await queryClient.invalidateQueries({ queryKey: ["unified-payments"] });
      toast.success(`Synced ${json.syncedCount} payment record(s) from ${conn.displayName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sync provider");
    }
  }

  async function handleVerify(conn: ConnectionItem) {
    setVerifyingId(conn.id);
    try {
      const res = await fetch(`/api/v1/integrations/${conn.id}/verify`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Verification failed");
      await queryClient.invalidateQueries({ queryKey: ["integrations"] });
      toast.success(
        `Verified ${conn.displayName}${json.accountId ? ` (${json.accountId})` : ""}`
      );
    } catch (err) {
      await queryClient.invalidateQueries({ queryKey: ["integrations"] });
      toast.error(err instanceof Error ? err.message : "Credential verification failed");
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleStripeOAuth() {
    try {
      const res = await fetch("/api/v1/integrations/stripe/oauth/start");
      const json = await res.json();
      if (!res.ok || !json.authorizeUrl) {
        throw new Error(json.error?.message || "Stripe OAuth unavailable");
      }
      window.location.href = json.authorizeUrl;
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Stripe OAuth is not configured on this server; paste an API key instead."
      );
    }
  }

  const connections = data?.connections ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Payment Provider Integrations</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Connect multiple providers per organization. Credentials are encrypted server-side with AES-256-GCM and never exposed to web or mobile clients.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={handleStripeOAuth}>
            Connect with Stripe (OAuth)
          </Button>
          <Button onClick={() => setModalOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Connect Provider
          </Button>
        </div>
      </div>

      {/* Connected Accounts */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Connected Workspace Providers</CardTitle>
          <CardDescription>
            Capabilities are gated per merchant account—NYX only enables operations supported by each provider.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              <div className="h-16 animate-pulse rounded-lg bg-[#F1F3F6]" />
              <div className="h-16 animate-pulse rounded-lg bg-[#F1F3F6]" />
            </div>
          ) : connections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E5E7EB] p-8 text-center">
              <Plug className="mx-auto h-7 w-7 text-[#94A3B8]" />
              <div className="mt-2 text-sm font-medium text-[#172033]">
                No external payment providers connected yet
              </div>
              <p className="mx-auto mt-1 max-w-md text-xs text-[#64748B]">
                Add Razorpay (Test or Live), Stripe, or a CSV Import source to begin collecting payments and syncing transactions.
              </p>
              <Button className="mt-4" size="sm" onClick={() => setModalOpen(true)}>
                Connect First Provider
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {connections.map((conn) => (
                <div
                  key={conn.id}
                  className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#172033]">{conn.displayName}</span>
                      <StatusBadge status={conn.connectionStatus} />
                      <span className="rounded bg-[#F1F3F6] px-2 py-0.5 text-[10px] font-semibold text-[#475569]">
                        {conn.provider} · {conn.mode}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                      {conn.providerAccountId && <span>Account: {conn.providerAccountId}</span>}
                      <span className="inline-flex items-center gap-1">
                        {conn.hasCredentials ? (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5 text-[#16A36A]" />
                            Encrypted credentials stored
                          </>
                        ) : (
                          <>
                            <AlertCircle className="h-3.5 w-3.5 text-[#D97706]" />
                            Keyless / Import source
                          </>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {conn.capabilities?.supportsUpiQr && (
                        <span className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#475569]">
                          UPI QR
                        </span>
                      )}
                      {conn.capabilities?.supportsPaymentLinks && (
                        <span className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#475569]">
                          Payment Links
                        </span>
                      )}
                      {conn.capabilities?.supportsHostedCheckout && (
                        <span className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#475569]">
                          Hosted Checkout
                        </span>
                      )}
                      {conn.capabilities?.supportsSettlementFetch && (
                        <span className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#475569]">
                          Settlement Sync
                        </span>
                      )}
                    </div>
                    {(conn.provider === "STRIPE" || conn.provider === "RAZORPAY") && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1.5 text-[11px]">
                        <span className="font-medium text-[#475569]">Webhook URL:</span>
                        <code className="truncate font-mono text-[10px] text-[#172033]">
                          {`${typeof window !== "undefined" ? window.location.origin : ""}/api/webhooks/${conn.provider.toLowerCase()}/${conn.id}`}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/api/webhooks/${conn.provider.toLowerCase()}/${conn.id}`;
                            void navigator.clipboard.writeText(url);
                            toast.success("Provider webhook URL copied");
                          }}
                          className="ml-auto inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#FFFFFF] px-2 py-0.5 text-[10px] font-medium text-[#475569] hover:text-[#172033]"
                        >
                          <Copy className="h-3 w-3" /> Copy
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(conn.provider === "STRIPE" || conn.provider === "RAZORPAY") && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={verifyingId === conn.id}
                        onClick={() => handleVerify(conn)}
                      >
                        <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                        {verifyingId === conn.id ? "Verifying..." : "Verify"}
                      </Button>
                    )}
                    {conn.provider !== "CSV" && conn.connectionStatus !== "DISCONNECTED" && (
                      <Button variant="secondary" size="sm" onClick={() => handleSync(conn)}>
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Sync Now
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleToggle(conn)}
                    >
                      {conn.connectionStatus === "DISCONNECTED" ? "Reconnect" : "Disconnect"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Capability Catalog */}
      <ReceivingBankCard />
      <ShopifyStoreCard />
      <CourierIntegrationCard />
      <WhatsAppBusinessCard />
      <BankFeedWebhookCard />
      <RazorpayRouteCard />
      <StripeConnectSplitCard />
      <CsvImportPanel />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Supported Adapter Capabilities</CardTitle>
          <CardDescription>
            NYX displays real provider limitations instead of fabricating unsupported methods.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(data?.catalog ?? []).map((item) => (
            <div key={item.provider} className="rounded-xl border border-[#E5E7EB] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#172033]">{item.provider}</span>
                <CheckCircle2 className="h-4 w-4 text-[#635BFF]" />
              </div>
              <p className="mt-1 text-[11px] text-[#64748B]">{item.capabilities.limitationsNote}</p>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Connect Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect Payment Provider</DialogTitle>
            <DialogDescription>
              Use TEST sandbox keys before enabling LIVE mode. Keys are encrypted before storage.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConnect} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="conn-provider">Provider</Label>
                <select
                  id="conn-provider"
                  value={provider}
                  onChange={(e) =>
                    setProvider(e.target.value as "RAZORPAY" | "STRIPE" | "PAYPAL" | "CSV" | "MOCK")
                  }
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="RAZORPAY">Razorpay</option>
                  <option value="STRIPE">Stripe</option>
                  <option value="PAYPAL">PayPal Checkout</option>
                  <option value="CSV">CSV Imports</option>
                  <option value="MOCK">NYX Test Sandbox</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-mode">Environment</Label>
                <select
                  id="conn-mode"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as "TEST" | "LIVE")}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="TEST">TEST (Sandbox)</option>
                  <option value="LIVE">LIVE (Production)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="conn-label">Connection Display Name</Label>
              <Input
                id="conn-label"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={`e.g. Primary ${provider} (${mode})`}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="conn-acc">Merchant / Account ID (Optional)</Label>
              <Input
                id="conn-acc"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="e.g. acct_... or acc_..."
              />
            </div>

            {provider !== "CSV" && provider !== "MOCK" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-key">
                    {provider === "RAZORPAY"
                      ? "Razorpay Key ID"
                      : provider === "PAYPAL"
                        ? "PayPal Client ID"
                        : "Stripe Publishable / Key ID"}
                  </Label>
                  <Input
                    id="conn-key"
                    value={apiKeyId}
                    onChange={(e) => setApiKeyId(e.target.value)}
                    placeholder={
                      provider === "RAZORPAY"
                        ? "rzp_test_..."
                        : provider === "PAYPAL"
                          ? "A..."
                          : "pk_test_..."
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-sec">
                    {provider === "RAZORPAY"
                      ? "Razorpay Key Secret"
                      : provider === "PAYPAL"
                        ? "PayPal Client Secret"
                        : "Stripe Restricted / Secret Key"}
                  </Label>
                  <Input
                    id="conn-sec"
                    type="password"
                    value={apiSecret}
                    onChange={(e) => setApiSecret(e.target.value)}
                    placeholder="Stored encrypted with AES-256-GCM"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-wh">Webhook Signing Secret (Optional)</Label>
                  <Input
                    id="conn-wh"
                    type="password"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                  />
                </div>
                <label className="flex items-center gap-2 pt-1 text-xs text-[#475569]">
                  <input
                    type="checkbox"
                    checked={verifyImmediately}
                    onChange={(e) => setVerifyImmediately(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
                  />
                  Verify credentials with {provider === "RAZORPAY" ? "Razorpay" : provider === "PAYPAL" ? "PayPal" : "Stripe"} before saving
                </label>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Encrypting & Saving..." : "Save Connection"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
