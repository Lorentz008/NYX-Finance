"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { toast } from "sonner";
import { Plus, Copy, ExternalLink, Link2, Ban, QrCode, Share2, Mail, Code2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
import { QrCodeVisual } from "@/components/ui/qr-code-visual";
import { formatMoney, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { formatDate } from "@/lib/utils";

interface PaymentLinkRow {
  id: string;
  shortCode: string;
  provider: string;
  providerUrl: string | null;
  referenceId: string | null;
  title: string;
  description: string | null;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  allowPartial: boolean;
  status: string;
  clicks: number;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  expiresAt: string | null;
  createdAt: string;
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

export default function PaymentLinksPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [cancelTarget, setCancelTarget] = useState<PaymentLinkRow | null>(null);
  const [qrTarget, setQrTarget] = useState<PaymentLinkRow | null>(null);
  const [embedTarget, setEmbedTarget] = useState<PaymentLinkRow | null>(null);
  const [embedBtnLabel, setEmbedBtnLabel] = useState("Pay Securely with NYX");
  const [embedBtnColor, setEmbedBtnColor] = useState("#635BFF");

  const [providerConnectionId, setProviderConnectionId] = useState("");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);
  const channelInitializedRef = useRef(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [amountMajor, setAmountMajor] = useState("49.00");
  const [referenceId, setReferenceId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [allowPartial, setAllowPartial] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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

  const { data: receivingData } = useQuery<{ upiReady: boolean; bankReady: boolean }>({
    queryKey: ["receiving-profile"],
    queryFn: async () => {
      const res = await fetch("/api/v1/receiving-accounts");
      if (!res.ok) return { upiReady: false, bankReady: false };
      return res.json();
    },
  });

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);

  useEffect(() => {
    if (channelInitializedRef.current) return;
    const firstConn = activeConnections[0];
    if (receivingData?.upiReady || receivingData?.bankReady) {
      channelInitializedRef.current = true;
      setProviderConnectionId("__DIRECT_BANK_UPI__");
    } else if (firstConn) {
      channelInitializedRef.current = true;
      setProviderConnectionId(firstConn.id);
    }
  }, [receivingData?.upiReady, receivingData?.bankReady, activeConnections]);

  const { data, isLoading } = useQuery<{ paymentLinks: PaymentLinkRow[] }>({
    queryKey: ["payment-links"],
    queryFn: async () => {
      const res = await fetch("/api/v1/payment-links");
      if (!res.ok) throw new Error("Failed to load payment links");
      return res.json();
    },
  });

  const links = useMemo(
    () =>
      (data?.paymentLinks ?? []).filter(
        (l) => statusFilter === "ALL" || l.status === statusFilter
      ),
    [data?.paymentLinks, statusFilter]
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const isDirect = providerConnectionId === "__DIRECT_BANK_UPI__";
      const amountMinor = parseMajorToMinor(amountMajor, currency);
      const res = await fetch("/api/v1/payment-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description: description || undefined,
          channel: isDirect ? "DIRECT_BANK_UPI" : providerConnectionId ? "PROVIDER" : "SANDBOX",
          amountMinor,
          currency,
          providerConnectionId:
            isDirect || !providerConnectionId ? undefined : providerConnectionId,
          referenceId: referenceId || undefined,
          allowPartial,
          customerName: customerName || undefined,
          customerEmail: customerEmail || undefined,
          customerPhone: customerPhone || undefined,
          expiresAt: expiresAt || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to create link");
      toast.success("Payment link generated");
      setOpen(false);
      setTitle("");
      setDescription("");
      setReferenceId("");
      queryClient.invalidateQueries({ queryKey: ["payment-links"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating link");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/payment-links/${cancelTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      if (!res.ok) throw new Error("Could not cancel link");
      toast.success("Payment link cancelled");
      setCancelTarget(null);
      queryClient.invalidateQueries({ queryKey: ["payment-links"] });
    } catch {
      toast.error("Could not cancel link");
    } finally {
      setSubmitting(false);
    }
  }

  function getShareUrl(link: PaymentLinkRow) {
    if (link.providerUrl) return link.providerUrl;
    if (typeof window !== "undefined") return `${window.location.origin}/pay/${link.shortCode}`;
    return `/pay/${link.shortCode}`;
  }

  function copyLink(link: PaymentLinkRow) {
    navigator.clipboard.writeText(getShareUrl(link));
    toast.success("Checkout URL copied to clipboard");
  }

  function shareWhatsApp(link: PaymentLinkRow) {
    const url = getShareUrl(link);
    const msg = `Hi ${link.customerName || "there"}, please complete your payment for ${link.title} (${formatMoney(link.amountMinor, link.currency)}): ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  }

  function shareEmail(link: PaymentLinkRow) {
    const url = getShareUrl(link);
    const subject = `Payment Request: ${link.title} (${formatMoney(link.amountMinor, link.currency)})`;
    const body = `Hello ${link.customerName || ""},\n\nPlease complete your payment for ${link.title} using this secure link:\n${url}\n\nThank you.`;
    window.location.href = `mailto:${link.customerEmail || ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Payment Links</h1>
          <p className="text-xs text-[#64748B]">
            Generate hosted checkout URLs with partial payment support and expiry rules.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-40">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PARTIALLY_PAID">Partially Paid</option>
              <option value="PAID">Paid</option>
              <option value="EXPIRED">Expired</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Create link
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : links.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="No payment links found"
          description="Create a hosted checkout link to collect simulated payments from customers."
          action={<Button onClick={() => setOpen(true)}>Create payment link</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Title &amp; Path</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Amount / Paid</th>
                  <th className="px-4 py-2.5">Clicks</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Expiry</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {links.map((l) => (
                  <tr key={l.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{l.title}</div>
                      <div className="font-mono text-[11px] text-[#635BFF]">
                        {l.provider.toUpperCase()} · {l.providerUrl ? "Hosted URL" : `/pay/${l.shortCode}`}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-[#172033]">{l.customerName || "Any Customer"}</div>
                      <div className="text-[11px] text-[#64748B]">{l.customerEmail || "—"}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="nyx-num font-semibold text-[#172033]">
                        {formatMoney(l.amountMinor, l.currency)}
                      </div>
                      <div className="nyx-num text-[11px] text-[#16A36A]">
                        Paid: {formatMoney(l.amountPaidMinor, l.currency)}
                      </div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#64748B]">{l.clicks}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={l.status} />
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(l.expiresAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => copyLink(l)}
                          title="Copy link"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setQrTarget(l)}
                          title="Show QR code"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEmbedBtnLabel(`Pay ${formatMoney(l.amountMinor, l.currency)}`);
                            setEmbedTarget(l);
                          }}
                          title="Embed Buy Button HTML"
                        >
                          <Code2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => shareWhatsApp(l)}
                          title="Share on WhatsApp"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => shareEmail(l)}
                          title="Share by email"
                        >
                          <Mail className="h-3.5 w-3.5" />
                        </Button>
                        <Button asChild variant="secondary" size="sm">
                          <Link href={l.providerUrl || `/pay/${l.shortCode}`} target="_blank">
                            <ExternalLink className="h-3.5 w-3.5" /> Open
                          </Link>
                        </Button>
                        {(l.status === "ACTIVE" || l.status === "PARTIALLY_PAID") && (
                          <Button
                            variant="danger-outline"
                            size="sm"
                            onClick={() => setCancelTarget(l)}
                            title="Cancel link"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Payment Link</DialogTitle>
            <DialogDescription>
              Generates a unique public checkout page at /pay/[shortCode].
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  label: "50% Bridal Advance",
                  title: "Bridal Couture — 50% Booking Advance",
                  partial: true,
                },
                {
                  label: "30% Trial Installment",
                  title: "Atelier Fitting — 30% Milestone",
                  partial: true,
                },
                {
                  label: "Partial-COD RTO Guard",
                  title: "Partial-COD Confirmation Deposit (RTO Guard)",
                  partial: true,
                  amount: "500.00",
                  desc: "Prepaid confirmation deposit to verify intent and prevent COD RTO loss; remaining balance due on delivery.",
                },
                {
                  label: ">₹1L UPI Split Milestone",
                  title: "Couture Milestone (NPCI UPI ₹1L Cap Safe)",
                  partial: true,
                  amount: "95000.00",
                  desc: "Split tranche under ₹1,00,000 daily UPI limit (or pay full via 0%-fee NEFT/RTGS).",
                },
                {
                  label: "100% Ready-to-Ship",
                  title: "Pret Collection — Full Payment",
                  partial: false,
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setTitle(preset.title);
                    setAllowPartial(preset.partial);
                    if ("amount" in preset && preset.amount) {
                      setAmountMajor(preset.amount);
                    }
                    if ("desc" in preset && preset.desc) {
                      setDescription(preset.desc);
                    }
                  }}
                  className="rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 text-[11px] font-medium text-[#172033] hover:border-[#635BFF]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lnkProv">Payment Provider</Label>
              <select
                id="lnkProv"
                value={providerConnectionId}
                onChange={(e) => setProviderConnectionId(e.target.value)}
                className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
              >
                {(receivingData?.upiReady || receivingData?.bankReady) && (
                  <option value="__DIRECT_BANK_UPI__">
                    Direct Bank / UPI Link (Real QR &amp; Bank Details)
                  </option>
                )}
                <option value="">NYX TEST Sandbox (/pay/[shortCode])</option>
                {activeConnections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName} ({c.provider} · {c.mode})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="lnkTitle">Link Title</Label>
                <Input
                  id="lnkTitle"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Advisory Retainer"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lnkCurr">Currency</Label>
                <select
                  id="lnkCurr"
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
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="lnkAmt">Amount (Major Units)</Label>
                <Input
                  id="lnkAmt"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lnkRef">Reference ID (Optional)</Label>
                <Input
                  id="lnkRef"
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="ORD-2026-01"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="lnkDesc">Description</Label>
              <Input
                id="lnkDesc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Invoice #NYX-402"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="lnkCust">Customer Name (Optional)</Label>
                <Input
                  id="lnkCust"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lnkEmail">Customer Email (Optional)</Label>
                <Input
                  id="lnkEmail"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="lnkPhone">Customer Phone (Optional)</Label>
                <Input
                  id="lnkPhone"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+1 415 555 0100"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lnkExp">Expiry Date (Optional)</Label>
                <Input
                  id="lnkExp"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={allowPartial}
                onChange={(e) => setAllowPartial(e.target.checked)}
                className="h-4 w-4 accent-[#635BFF]"
              />
              <span>Allow partial payments</span>
            </label>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating..." : "Create Link"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(o) => !o && setCancelTarget(null)}
        title="Cancel Payment Link"
        description={`Disable "${cancelTarget?.title}"? Customers visiting /pay/${cancelTarget?.shortCode} will no longer be able to pay.`}
        confirmLabel="Cancel Link"
        variant="danger"
        loading={submitting}
        onConfirm={handleConfirmCancel}
      />

      <Dialog open={Boolean(qrTarget)} onOpenChange={(v) => !v && setQrTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{qrTarget?.title}</DialogTitle>
            <DialogDescription>
              Scan to open payment link ({qrTarget && formatMoney(qrTarget.amountMinor, qrTarget.currency)})
            </DialogDescription>
          </DialogHeader>
          {qrTarget && (
            <QrCodeVisual title={qrTarget.title} qrPayload={getShareUrl(qrTarget)} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(embedTarget)} onOpenChange={(v) => !v && setEmbedTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Embed Buy Button (No-Code HTML)</DialogTitle>
            <DialogDescription>
              Paste into Shopify, Webflow, WordPress, or any landing page for instant 0%-fee UPI &amp; multi-gateway checkout.
            </DialogDescription>
          </DialogHeader>
          {embedTarget && (() => {
            const shareUrl = getShareUrl(embedTarget);
            const snippet = `<a href="${shareUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:8px;padding:10px 20px;border-radius:8px;background:${embedBtnColor};color:#FFFFFF;font-family:system-ui,-apple-system,sans-serif;font-size:14px;font-weight:600;text-decoration:none;">${embedBtnLabel}</a>`;
            return (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label>Button Label</Label>
                    <Input
                      value={embedBtnLabel}
                      onChange={(e) => setEmbedBtnLabel(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Brand Accent Hex</Label>
                    <Input
                      value={embedBtnColor}
                      onChange={(e) => setEmbedBtnColor(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4">
                  <span
                    style={{ backgroundColor: embedBtnColor }}
                    className="inline-flex items-center rounded-lg px-5 py-2.5 text-sm font-semibold text-white"
                  >
                    {embedBtnLabel}
                  </span>
                </div>
                <div className="space-y-1">
                  <Label>Copy HTML Snippet</Label>
                  <textarea
                    readOnly
                    rows={4}
                    value={snippet}
                    className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 font-mono text-[11px] text-[#172033]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setEmbedTarget(null)}>
                    Close
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(snippet);
                      toast.success("Embed Buy Button HTML copied");
                    }}
                  >
                    <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy HTML
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
