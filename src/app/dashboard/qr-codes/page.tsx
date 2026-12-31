"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { QrCode, Plus, Copy, ExternalLink, Ban, CheckCircle2 } from "lucide-react";
import { formatMoney, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { QrCodeVisual } from "@/components/ui/qr-code-visual";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface QrCodeItem {
  id: string;
  provider: string;
  providerQrId: string | null;
  qrType: string;
  usageMode: string;
  mode: "TEST" | "LIVE";
  title: string;
  description: string | null;
  amountMinor: number | null;
  currency: string;
  status: string;
  qrImageUrl: string | null;
  qrPayload: string | null;
  providerShortUrl: string | null;
  isSimulated: boolean;
  createdAt: string;
  providerConnection: { id: string; displayName: string; provider: string; mode: string } | null;
  customer: { id: string; name: string; email: string } | null;
  _count: { externalTransactions: number };
}

interface IntegrationsSummary {
  connections: Array<{
    id: string;
    provider: string;
    displayName: string;
    mode: string;
    connectionStatus: string;
  }>;
}

export default function QrCodesPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [createOpen, setCreateOpen] = useState(false);
  const [previewQr, setPreviewQr] = useState<QrCodeItem | null>(null);
  const [recordQr, setRecordQr] = useState<QrCodeItem | null>(null);
  const [utrRef, setUtrRef] = useState("");
  const [utrAmountMajor, setUtrAmountMajor] = useState("");
  const [utrMethod, setUtrMethod] = useState<"UPI" | "BANK_TRANSFER">("UPI");
  const [utrPayerName, setUtrPayerName] = useState("");
  const [recordingUtr, setRecordingUtr] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [qrType, setQrType] = useState("FIXED_AMOUNT");
  const [usageMode, setUsageMode] = useState("SINGLE_USE");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);
  const channelInitializedRef = useRef(false);
  const [amountMajor, setAmountMajor] = useState("25.00");
  const [providerConnectionId, setProviderConnectionId] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { data: receivingData } = useQuery<{
    upiReady: boolean;
    bankReady: boolean;
    profile: { upiVpa: string | null; upiPayeeName: string | null };
  }>({
    queryKey: ["receiving-profile"],
    queryFn: async () => {
      const res = await fetch("/api/v1/receiving-accounts");
      if (!res.ok) return { upiReady: false, bankReady: false, profile: { upiVpa: null, upiPayeeName: null } };
      return res.json();
    },
  });

  const { data, isLoading } = useQuery<{ qrCodes: QrCodeItem[] }>({
    queryKey: ["qr-codes"],
    queryFn: async () => {
      const res = await fetch("/api/v1/qr-codes");
      if (!res.ok) throw new Error("Failed to load QR codes");
      return res.json();
    },
  });

  const { data: integrationsData } = useQuery<IntegrationsSummary>({
    queryKey: ["integrations"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations");
      if (!res.ok) return { connections: [] };
      return res.json();
    },
  });

  const activeConnections = (integrationsData?.connections ?? []).filter(
    (c) => c.connectionStatus !== "DISCONNECTED" && c.provider !== "CSV"
  );

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);

  useEffect(() => {
    if (channelInitializedRef.current) return;
    const firstConn = activeConnections[0];
    if (receivingData?.upiReady && (activeOrg?.currency || currency).toUpperCase() === "INR") {
      channelInitializedRef.current = true;
      setProviderConnectionId("__DIRECT_UPI__");
      setCurrency("INR");
    } else if (firstConn) {
      channelInitializedRef.current = true;
      setProviderConnectionId(firstConn.id);
    }
  }, [receivingData?.upiReady, activeConnections, activeOrg?.currency, currency]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const isDirectUpi = providerConnectionId === "__DIRECT_UPI__";
      const effectiveCurrency = isDirectUpi ? "INR" : currency;
      const needsAmount =
        qrType === "FIXED_AMOUNT" ||
        qrType === "INVOICE_LINKED" ||
        qrType === "ORDER_LINKED" ||
        amountMajor.trim().length > 0;
      const amountMinor = needsAmount ? parseMajorToMinor(amountMajor, effectiveCurrency) : undefined;

      const res = await fetch("/api/v1/qr-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          channel: isDirectUpi ? "DIRECT_UPI" : providerConnectionId ? "PROVIDER" : "SANDBOX",
          qrType,
          usageMode,
          amountMinor,
          currency: effectiveCurrency,
          providerConnectionId:
            isDirectUpi || !providerConnectionId ? undefined : providerConnectionId,
          referenceId: referenceId.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to generate QR code");
      toast.success("QR code generated");
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setReferenceId("");
      setPreviewQr(json.qrCode);
      await queryClient.invalidateQueries({ queryKey: ["qr-codes"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not generate QR code");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCloseQr(id: string) {
    const res = await fetch(`/api/v1/qr-codes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "CLOSED" }),
    });
    if (!res.ok) {
      toast.error("Failed to close QR code");
      return;
    }
    toast.success("QR code closed");
    await queryClient.invalidateQueries({ queryKey: ["qr-codes"] });
  }

  function copyUrl(url: string) {
    navigator.clipboard.writeText(url);
    toast.success("QR payment link copied");
  }

  async function handleRecordUtr(e: React.FormEvent) {
    e.preventDefault();
    if (!recordQr) return;
    setRecordingUtr(true);
    try {
      const amountMinor = parseMajorToMinor(utrAmountMajor, recordQr.currency);
      const res = await fetch(`/api/v1/qr-codes/${recordQr.id}/record-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utrReference: utrRef.trim(),
          amountMinor,
          paymentMethod: utrMethod,
          payerName: utrPayerName.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to record payment");
      toast.success("Payment UTR recorded and synced to ledger");
      setRecordQr(null);
      setUtrRef("");
      setUtrPayerName("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["qr-codes"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
        queryClient.invalidateQueries({ queryKey: ["unified-payments"] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record UTR");
    } finally {
      setRecordingUtr(false);
    }
  }

  const qrCodes = data?.qrCodes ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Accept Payments — QR Codes</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Generate Razorpay UPI QRs, Stripe Hosted Checkout QRs, or TEST Sandbox checkout QRs through official provider adapters.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> Generate QR Code
        </Button>
      </div>

      {isLoading ? (
        <div className="h-48 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : qrCodes.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <QrCode className="mx-auto h-7 w-7 text-[#94A3B8]" />
            <div className="mt-2 text-sm font-medium text-[#172033]">No QR codes yet</div>
            <p className="mx-auto mt-1 max-w-md text-xs text-[#64748B]">
              Create a dynamic, fixed-amount, customer, or invoice-linked QR code to collect payments cleanly.
            </p>
            <Button className="mt-4" size="sm" onClick={() => setCreateOpen(true)}>
              Create First QR Code
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {qrCodes.map((qr) => (
            <Card key={qr.id} className="overflow-hidden">
              <CardContent className="space-y-3 pt-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#172033]">{qr.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                      {qr.provider.toUpperCase()} · {qr.qrType.replace("_", " ")} ·{" "}
                      {qr.usageMode === "SINGLE_USE" ? "Single Use" : "Multi Use"}
                    </div>
                  </div>
                  <StatusBadge status={qr.status} />
                </div>

                <div className="flex items-baseline justify-between rounded-lg bg-[#F7F8FA] px-3 py-2 text-xs">
                  <span className="text-[#64748B]">Amount</span>
                  <span className="font-semibold text-[#172033]">
                    {qr.amountMinor ? formatMoney(qr.amountMinor, qr.currency) : `Open (${qr.currency})`}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                  <span>Payments received: {qr._count?.externalTransactions ?? 0}</span>
                  <span>{qr.isSimulated ? "TEST / SANDBOX" : qr.mode}</span>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="secondary" size="sm" onClick={() => setPreviewQr(qr)}>
                    View &amp; Download QR
                  </Button>
                  {(qr.providerShortUrl || qr.qrPayload) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => copyUrl(qr.providerShortUrl || qr.qrPayload || "")}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {qr.status === "ACTIVE" && qr.provider === "direct_upi" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setRecordQr(qr);
                        setUtrAmountMajor(
                          qr.amountMinor ? (qr.amountMinor / 100).toFixed(2) : "100.00"
                        );
                      }}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-[#16A36A]" /> Record UTR
                    </Button>
                  )}
                  {qr.status === "ACTIVE" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleCloseQr(qr.id)}
                      title="Close QR Code"
                    >
                      <Ban className="h-3.5 w-3.5 text-[#DC4545]" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create QR Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generate Payment QR Code</DialogTitle>
            <DialogDescription>
              NYX uses official provider QR endpoints or wraps verified Checkout URLs—never fabricating UPI handles.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="qr-provider">Receiving Channel / Provider</Label>
              <select
                id="qr-provider"
                value={providerConnectionId}
                onChange={(e) => {
                  const val = e.target.value;
                  setProviderConnectionId(val);
                  if (val === "__DIRECT_UPI__") {
                    setCurrency("INR");
                  }
                }}
                className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
              >
                {receivingData?.upiReady && (
                  <option value="__DIRECT_UPI__">
                    Direct Merchant UPI QR ({receivingData.profile.upiVpa} · 0% Fee → Bank)
                  </option>
                )}
                <option value="">NYX TEST Sandbox (Checkout URL QR)</option>
                {activeConnections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName} ({c.provider} · {c.mode})
                  </option>
                ))}
              </select>
              {!receivingData?.upiReady && (
                <p className="text-[11px] text-[#64748B]">
                  Want real 0%-fee GPay/PhonePe QRs directly to your bank?{" "}
                  <Link href="/dashboard/integrations" className="font-medium text-[#635BFF] underline">
                    Add your UPI ID here
                  </Link>
                  .
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="qr-type">QR Type</Label>
                <select
                  id="qr-type"
                  value={qrType}
                  onChange={(e) => setQrType(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="FIXED_AMOUNT">Fixed Amount</option>
                  <option value="DYNAMIC">Dynamic</option>
                  <option value="CUSTOMER_SPECIFIC">Customer Specific</option>
                  <option value="INVOICE_LINKED">Invoice Linked</option>
                  <option value="ORDER_LINKED">Order Linked</option>
                  <option value="STATIC">Static (Razorpay Merchant)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qr-usage">Usage Mode</Label>
                <select
                  id="qr-usage"
                  value={usageMode}
                  onChange={(e) => setUsageMode(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="SINGLE_USE">Single Use</option>
                  <option value="MULTIPLE_USE">Multiple Use</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qr-title">Title / Label</Label>
              <Input
                id="qr-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Table 4 POS or Retainer Fee"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="qr-currency">Currency</Label>
                <select
                  id="qr-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} ({c.symbol.trim()})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="qr-amt">Amount</Label>
                <Input
                  id="qr-amt"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  placeholder="25.00"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qr-desc">Description / Reference (Optional)</Label>
              <Input
                id="qr-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Shown on customer receipt"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Generating..." : "Generate QR"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Preview & Download Modal */}
      <Dialog open={Boolean(previewQr)} onOpenChange={(v) => !v && setPreviewQr(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{previewQr?.title}</DialogTitle>
            <DialogDescription>
              {previewQr?.provider.toUpperCase()} ·{" "}
              {previewQr?.amountMinor
                ? formatMoney(previewQr.amountMinor, previewQr.currency)
                : `Open (${previewQr?.currency})`}
            </DialogDescription>
          </DialogHeader>
          {previewQr && (
            <div className="space-y-4">
              <QrCodeVisual
                title={previewQr.title}
                qrImageUrl={previewQr.qrImageUrl}
                qrPayload={previewQr.qrPayload || previewQr.providerShortUrl}
              />
              {(previewQr.providerShortUrl || previewQr.qrPayload) && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2 text-xs">
                  <span className="truncate font-mono text-[#475569]">
                    {previewQr.providerShortUrl || previewQr.qrPayload}
                  </span>
                  <div className="flex gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        copyUrl(previewQr.providerShortUrl || previewQr.qrPayload || "")
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <a
                      href={previewQr.providerShortUrl || previewQr.qrPayload || "#"}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Button variant="secondary" size="sm">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Record Received UTR Dialog */}
      <Dialog open={Boolean(recordQr)} onOpenChange={(v) => !v && setRecordQr(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Incoming UPI / Bank Payment</DialogTitle>
            <DialogDescription>
              Confirm a real payment received on {recordQr?.title} by entering its 12-digit UTR / reference number.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordUtr} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="utr-ref">UPI / Bank UTR Reference</Label>
              <Input
                id="utr-ref"
                value={utrRef}
                onChange={(e) => setUtrRef(e.target.value)}
                placeholder="e.g. 432198765432"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="utr-amt">Amount Received ({recordQr?.currency})</Label>
                <Input
                  id="utr-amt"
                  value={utrAmountMajor}
                  onChange={(e) => setUtrAmountMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="utr-method">Method</Label>
                <select
                  id="utr-method"
                  value={utrMethod}
                  onChange={(e) => setUtrMethod(e.target.value as "UPI" | "BANK_TRANSFER")}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="utr-payer">Payer Name (Optional)</Label>
              <Input
                id="utr-payer"
                value={utrPayerName}
                onChange={(e) => setUtrPayerName(e.target.value)}
                placeholder="Customer / Sender name"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setRecordQr(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={recordingUtr}>
                {recordingUtr ? "Saving..." : "Confirm Payment"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
