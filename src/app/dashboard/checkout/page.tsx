"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { ShieldCheck, Plus, ExternalLink, Copy } from "lucide-react";
import { formatMoney, parseMajorToMinor, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface PaymentRequestItem {
  id: string;
  provider: string;
  providerSessionId: string | null;
  checkoutUrl: string | null;
  amountMinor: number;
  currency: string;
  status: string;
  description: string | null;
  mode: string;
  isSimulated: boolean;
  createdAt: string;
  customer: { name: string; email: string } | null;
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

export default function CheckoutPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [open, setOpen] = useState(false);
  const [providerConnectionId, setProviderConnectionId] = useState("");
  const [currency, setCurrency] = useState("USD");
  const currencyInitializedRef = useRef(false);
  const channelInitializedRef = useRef(false);
  const [amountMajor, setAmountMajor] = useState("99.00");
  const [description, setDescription] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { data, isLoading } = useQuery<{ paymentRequests: PaymentRequestItem[] }>({
    queryKey: ["checkout-requests"],
    queryFn: async () => {
      const res = await fetch("/api/v1/checkout");
      if (!res.ok) throw new Error("Failed to load checkout requests");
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

  const { data: receivingData } = useQuery<{ upiReady: boolean; bankReady: boolean }>({
    queryKey: ["receiving-profile"],
    queryFn: async () => {
      const res = await fetch("/api/v1/receiving-accounts");
      if (!res.ok) return { upiReady: false, bankReady: false };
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
    if (receivingData?.upiReady || receivingData?.bankReady) {
      channelInitializedRef.current = true;
      setProviderConnectionId("__DIRECT_BANK_UPI__");
    } else if (firstConn) {
      channelInitializedRef.current = true;
      setProviderConnectionId(firstConn.id);
    }
  }, [receivingData?.upiReady, receivingData?.bankReady, activeConnections]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const isDirect = providerConnectionId === "__DIRECT_BANK_UPI__";
      const amountMinor = parseMajorToMinor(amountMajor, currency);
      const res = await fetch("/api/v1/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMinor,
          currency,
          channel: isDirect ? "DIRECT_BANK_UPI" : providerConnectionId ? "PROVIDER" : "SANDBOX",
          description: description.trim() || undefined,
          customerEmail: customerEmail.trim() || undefined,
          referenceId: referenceId.trim() || undefined,
          providerConnectionId:
            isDirect || !providerConnectionId ? undefined : providerConnectionId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to create checkout session");
      toast.success("Hosted checkout session created");
      setOpen(false);
      setDescription("");
      setCustomerEmail("");
      setReferenceId("");
      await queryClient.invalidateQueries({ queryKey: ["checkout-requests"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create checkout session");
    } finally {
      setSubmitting(false);
    }
  }

  const requests = data?.paymentRequests ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Accept Payments — Hosted Checkout</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Route customers through Stripe Checkout, Razorpay Orders, or NYX Sandbox without storing sensitive card data.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> New Checkout Session
        </Button>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Session / Provider</th>
                <th className="px-4 py-3">Description / Customer</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-[#64748B]">
                    Loading checkout sessions...
                  </td>
                </tr>
              ) : requests.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center">
                    <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No hosted checkout requests yet</div>
                    <p className="mt-1 text-[#64748B]">
                      Generate a provider-hosted checkout session to share with a customer.
                    </p>
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] font-semibold text-[#172033]">
                        {r.providerSessionId || r.id}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {r.provider.toUpperCase()} · {r.isSimulated ? "TEST" : r.mode}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">
                        {r.description || "Hosted Checkout"}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {r.customer?.email || "No customer email"}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#172033]">
                      {formatMoney(r.amountMinor, r.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.checkoutUrl && (
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              navigator.clipboard.writeText(r.checkoutUrl!);
                              toast.success("Checkout URL copied");
                            }}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <a href={r.checkoutUrl} target="_blank" rel="noreferrer">
                            <Button variant="secondary" size="sm">
                              Open <ExternalLink className="ml-1 h-3 w-3" />
                            </Button>
                          </a>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Hosted Checkout Request</DialogTitle>
            <DialogDescription>
              Customer payment entry stays completely inside authorized provider checkout pages.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="chk-provider">Provider</Label>
              <select
                id="chk-provider"
                value={providerConnectionId}
                onChange={(e) => setProviderConnectionId(e.target.value)}
                className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
              >
                {(receivingData?.upiReady || receivingData?.bankReady) && (
                  <option value="__DIRECT_BANK_UPI__">
                    Direct Bank / UPI Link (0% Fee → Bank)
                  </option>
                )}
                <option value="">NYX TEST Sandbox Checkout</option>
                {activeConnections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName} ({c.provider} · {c.mode})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="chk-currency">Currency</Label>
                <select
                  id="chk-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs"
                >
                  {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="chk-amount">Amount</Label>
                <Input
                  id="chk-amount"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="chk-desc">Description</Label>
              <Input
                id="chk-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Annual SaaS Retainer"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="chk-email">Customer Email (Optional)</Label>
              <Input
                id="chk-email"
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating..." : "Create Checkout"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
