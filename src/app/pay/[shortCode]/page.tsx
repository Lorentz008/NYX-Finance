"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, FlaskConical, Lock, XCircle } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney, getCurrencyDecimals, parseMajorToMinor } from "@/lib/money";

interface PublicLinkData {
  id: string;
  shortCode: string;
  title: string;
  description: string | null;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  allowPartial: boolean;
  status: string;
  customerName: string | null;
  customerEmail: string | null;
  expiresAt: string | null;
  organization: {
    name: string;
    supportEmail: string | null;
    mode: string;
    isDemo: boolean;
  };
}

export default function PublicPaymentLinkPage() {
  const params = useParams<{ shortCode: string }>();
  const shortCode = params.shortCode;

  const [link, setLink] = useState<PublicLinkData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [method, setMethod] = useState("UPI");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [partialMajor, setPartialMajor] = useState("");
  const [outcome, setOutcome] = useState<"captured" | "failed">("captured");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ id: string; status: string; amountMinor: number } | null>(null);

  async function loadLink() {
    setLoading(true);
    try {
      const res = await fetch(`/api/pay/${shortCode}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Payment link unavailable");
      setLink(json.paymentLink);
      setCustomerName(json.paymentLink.customerName || "");
      setCustomerEmail(json.paymentLink.customerEmail || "");
      const remaining = Math.max(0, json.paymentLink.amountMinor - json.paymentLink.amountPaidMinor);
      const dec = getCurrencyDecimals(json.paymentLink.currency);
      setPartialMajor((remaining / 10 ** dec).toFixed(dec));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load link");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (shortCode) loadLink();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortCode]);

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!link) return;
    setSubmitting(true);
    try {
      const amountMinor = link.allowPartial ? parseMajorToMinor(partialMajor, link.currency) : undefined;
      const res = await fetch(`/api/pay/${shortCode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method,
          amountMinor,
          customerName: customerName || undefined,
          customerEmail: customerEmail || undefined,
          simulateOutcome: outcome,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Payment failed");
      setReceipt(json.payment);
      setLink((prev) => (prev ? { ...prev, ...json.paymentLink } : prev));
      if (json.payment.status === "CAPTURED") {
        toast.success("Simulated payment captured");
      } else {
        toast.error("Simulated payment declined");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error processing payment");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-sm text-[#64748B]">
        Loading NYX Checkout...
      </div>
    );
  }

  if (error || !link) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 text-center">
        <NyxLogo size="md" />
        <h1 className="mt-6 text-xl font-semibold text-[#172033]">Payment Link Not Found</h1>
        <p className="mt-2 text-xs text-[#64748B]">{error}</p>
      </div>
    );
  }

  const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
  const payable = link.status === "ACTIVE" || link.status === "PARTIALLY_PAID";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
      <div className="mb-6 flex items-center gap-3">
        <NyxLogo size="md" />
      </div>

      <Card className="w-full max-w-lg shadow-nyx-md">
        <CardContent className="p-6 sm:p-8">
          <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] pb-4">
            <div>
              <div className="text-xs font-medium text-[#64748B]">{link.organization.name}</div>
              <h1 className="mt-1 text-xl font-semibold text-[#172033]">{link.title}</h1>
              {link.description && (
                <p className="mt-1 text-xs text-[#64748B]">{link.description}</p>
              )}
            </div>
            <StatusBadge status={link.status} />
          </div>

          <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
            <FlaskConical className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              <strong>TEST CHECKOUT</strong> — Simulated payment using MockPaymentProvider. Never enter real card or PIN data.
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs">
            <div>
              <div className="text-[#64748B]">Total Amount</div>
              <div className="nyx-num mt-0.5 text-lg font-semibold text-[#172033]">
                {formatMoney(link.amountMinor, link.currency)}
              </div>
            </div>
            <div>
              <div className="text-[#64748B]">Balance Remaining</div>
              <div className="nyx-num mt-0.5 text-lg font-semibold text-[#16A36A]">
                {formatMoney(remainingMinor, link.currency)}
              </div>
            </div>
          </div>

          {receipt && (
            <div
              className={
                receipt.status === "CAPTURED"
                  ? "mt-4 flex items-center gap-3 rounded-xl border border-[#16A36A]/30 bg-[#ECFDF5] p-4 text-xs"
                  : "mt-4 flex items-center gap-3 rounded-xl border border-[#DC4545]/30 bg-[#FEF2F2] p-4 text-xs"
              }
            >
              {receipt.status === "CAPTURED" ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#16A36A]" />
              ) : (
                <XCircle className="h-5 w-5 shrink-0 text-[#DC4545]" />
              )}
              <div>
                <div className="font-semibold text-[#172033]">
                  {receipt.status === "CAPTURED"
                    ? "Simulated Payment Succeeded"
                    : "Simulated Payment Failed"}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                  ID: {receipt.id} · {formatMoney(receipt.amountMinor, link.currency)}
                </div>
              </div>
            </div>
          )}

          {payable ? (
            <form onSubmit={handlePay} className="mt-5 space-y-4">
              {link.allowPartial && (
                <div className="space-y-1.5">
                  <Label htmlFor="partialAmt">Payment Amount ({link.currency})</Label>
                  <Input
                    id="partialAmt"
                    value={partialMajor}
                    onChange={(e) => setPartialMajor(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cName">Your Name</Label>
                  <Input
                    id="cName"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Alex Morgan"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cEmail">Email for Receipt</Label>
                  <Input
                    id="cEmail"
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="alex@example.com"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="method">Payment Method</Label>
                  <Select id="method" value={method} onChange={(e) => setMethod(e.target.value)}>
                    <option value="UPI">UPI (Simulated)</option>
                    <option value="CARD_CREDIT">Credit Card (Simulated)</option>
                    <option value="CARD_DEBIT">Debit Card (Simulated)</option>
                    <option value="NET_BANKING">Net Banking (Simulated)</option>
                    <option value="WALLET">Wallet (Simulated)</option>
                    <option value="INTERNATIONAL">International (Simulated)</option>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="outcome">Sandbox Outcome</Label>
                  <Select
                    id="outcome"
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value as "captured" | "failed")}
                  >
                    <option value="captured">Simulate Success (Captured)</option>
                    <option value="failed">Simulate Failure (Declined)</option>
                  </Select>
                </div>
              </div>

              <Button type="submit" className="w-full" size="lg" disabled={submitting}>
                {submitting
                  ? "Processing..."
                  : `Pay ${link.allowPartial ? `${partialMajor} ${link.currency}` : formatMoney(remainingMinor, link.currency)} (Test Mode)`}
              </Button>
            </form>
          ) : (
            <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-center text-xs text-[#64748B]">
              This payment link is currently <strong className="text-[#172033]">{link.status}</strong> and no longer accepts payments.
            </div>
          )}

          <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-[#64748B]">
            <Lock className="h-3.5 w-3.5 text-[#16A36A]" />
            <span>Powered by NYX Checkout · Server-verified mock sandbox</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
