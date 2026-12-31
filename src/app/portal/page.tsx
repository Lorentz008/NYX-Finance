"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Download, ExternalLink, FileText, Mail, Receipt, ShieldCheck } from "lucide-react";
import { formatMoney } from "@nyx/financial-core";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

interface PortalLedgerData {
  organization: {
    name: string;
    slug: string;
    supportEmail: string | null;
    branding: {
      primaryColorHex: string;
      logoUrl: string | null;
      receiptFooterNote: string | null;
    };
  };
  customer: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    rollNumber: string | null;
    program: string | null;
    batch: string | null;
  };
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    currency: string;
    amountMinor: number;
    amountPaidMinor: number;
    pendingMinor: number;
    discountMinor: number;
    storeCreditMinor?: number;
    invoiceStatus: string;
    issueDate: string;
    dueAt: string | null;
    payShortCode: string | null;
    pdfUrl: string;
    items: Array<{ description: string; lineTotalMinor: number }>;
  }>;
  transactions: Array<{
    id: string;
    externalTransactionId: string;
    provider: string;
    paymentMethod: string | null;
    grossAmountMinor: number;
    currency: string;
    status: string;
    transactionDate: string;
  }>;
}

function PortalContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";
  const orgParam = searchParams.get("org")?.trim() || "";

  const [slug, setSlug] = useState(orgParam);
  const [resolvedBrand, setResolvedBrand] = useState<{
    name: string;
    slug: string;
    branding: { primaryColorHex: string; logoUrl: string | null; brandDisplayName: string };
  } | null>(null);
  const [email, setEmail] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [requestSentMsg, setRequestSentMsg] = useState<string | null>(null);

  const [ledger, setLedger] = useState<PortalLedgerData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (token) return;
    const qs = orgParam ? `?org=${encodeURIComponent(orgParam)}` : "";
    fetch(`/api/branding/resolve${qs}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.resolved) {
          setResolvedBrand(json.resolved);
          setSlug((prev) => prev || json.resolved.slug);
        }
      })
      .catch(() => {});
  }, [orgParam, token]);

  useEffect(() => {
    if (!token) {
      setLedger(null);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetch(`/api/portal/ledger?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || "Invalid or expired portal link.");
        if (!cancelled) setLedger(json as PortalLedgerData);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Could not open portal.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleRequestLink(e: React.FormEvent) {
    e.preventDefault();
    setRequesting(true);
    setRequestSentMsg(null);
    try {
      const res = await fetch("/api/portal/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationSlug: slug.trim(),
          email: email.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not process request.");
      setRequestSentMsg(json.message);
      toast.success("Portal link request processed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error requesting portal access");
    } finally {
      setRequesting(false);
    }
  }

  const accent =
    ledger?.organization.branding.primaryColorHex ||
    resolvedBrand?.branding.primaryColorHex ||
    "#635BFF";

  if (!token || loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F8FA] px-4 py-12">
        <div className="mb-6 flex items-center gap-2.5">
          {resolvedBrand?.branding.logoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedBrand.branding.logoUrl}
                alt={resolvedBrand.name}
                className="h-9 w-9 rounded-lg object-contain"
              />
              <span className="text-base font-bold text-[#172033]">{resolvedBrand.name}</span>
            </>
          ) : (
            <NyxLogo size="md" />
          )}
        </div>
        <Card className="w-full max-w-md shadow-nyx-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldCheck className="h-5 w-5" style={{ color: accent }} />{" "}
              {resolvedBrand ? `${resolvedBrand.name} Client Portal` : "VIP Client & Customer Portal"}
            </CardTitle>
            <CardDescription>
              View your order milestones, invoices, and payment links, pay securely via NEFT / UPI / Card, and download verified PDF receipts.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loadError && (
              <div className="rounded-lg border border-[#DC4545]/30 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {loadError}
              </div>
            )}
            {requestSentMsg && (
              <div className="rounded-lg border border-[#16A36A]/30 bg-[#ECFDF5] p-3 text-xs text-[#166534]">
                {requestSentMsg}
              </div>
            )}
            <form onSubmit={handleRequestLink} className="space-y-3">
              <div>
                <Label>Brand / Workspace Slug</Label>
                <Input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="e.g. atelier-couture"
                  required
                />
              </div>
              <div>
                <Label>Registered Email Address</Label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="client@example.com"
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={requesting}>
                <Mail className="mr-1.5 h-4 w-4" />
                {requesting ? "Sending Secure Link..." : "Email Me Secure Portal Link"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loading || !ledger) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-sm text-[#64748B]">
        Loading your financial ledger...
      </div>
    );
  }

  const totalPendingByCurrency = new Map<string, number>();
  const totalPaidByCurrency = new Map<string, number>();
  for (const inv of ledger.invoices) {
    totalPendingByCurrency.set(
      inv.currency,
      (totalPendingByCurrency.get(inv.currency) || 0) + inv.pendingMinor
    );
    totalPaidByCurrency.set(
      inv.currency,
      (totalPaidByCurrency.get(inv.currency) || 0) + inv.amountPaidMinor
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] px-4 py-10">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-nyx">
          <div className="flex items-center gap-3">
            {ledger.organization.branding.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={ledger.organization.branding.logoUrl}
                alt={ledger.organization.name}
                className="h-10 w-10 rounded-lg object-contain"
              />
            ) : (
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold text-white"
                style={{ backgroundColor: accent }}
              >
                {ledger.organization.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <h1 className="text-lg font-bold text-[#172033]">{ledger.organization.name}</h1>
              <div className="text-xs text-[#64748B]">
                {ledger.customer.name} · {ledger.customer.email}
                {ledger.customer.rollNumber ? ` · ID: ${ledger.customer.rollNumber}` : ""}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 text-right text-xs">
            {Array.from(totalPaidByCurrency.entries()).map(([curr, amt]) => (
              <div key={`paid-${curr}`}>
                <div className="text-[#64748B]">Total Paid ({curr})</div>
                <div className="nyx-num font-bold text-[#16A36A]">{formatMoney(amt, curr)}</div>
              </div>
            ))}
            {Array.from(totalPendingByCurrency.entries()).map(([curr, amt]) => (
              <div key={`due-${curr}`}>
                <div className="text-[#64748B]">Balance Due ({curr})</div>
                <div className="nyx-num font-bold text-[#D97706]">{formatMoney(amt, curr)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Invoices */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4" style={{ color: accent }} /> Invoices &amp; Fee Statements
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {ledger.invoices.length === 0 ? (
              <p className="text-xs text-[#64748B]">No invoices recorded on this account yet.</p>
            ) : (
              ledger.invoices.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#172033]">
                        {inv.invoiceNumber}
                      </span>
                      <StatusBadge status={inv.invoiceStatus} />
                    </div>
                    <div className="mt-1 text-xs text-[#475569]">
                      Total: <strong className="nyx-num">{formatMoney(inv.amountMinor, inv.currency)}</strong> · Paid:{" "}
                      <span className="nyx-num text-[#16A36A]">{formatMoney(inv.amountPaidMinor, inv.currency)}</span>
                      {inv.pendingMinor > 0 && (
                        <>
                          {" "}· Due:{" "}
                          <span className="nyx-num font-semibold text-[#D97706]">
                            {formatMoney(inv.pendingMinor, inv.currency)}
                          </span>
                        </>
                      )}
                      {(inv.storeCreditMinor ?? 0) > 0 && (
                        <>
                          {" "}· Store Credit:{" "}
                          <span className="nyx-num font-semibold text-[#635BFF]">
                            {formatMoney(inv.storeCreditMinor!, inv.currency)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={inv.pdfUrl}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#172033] hover:bg-[#F1F5F9]"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF Receipt
                    </a>
                    {inv.pendingMinor > 0 && inv.payShortCode && (
                      <Button asChild size="sm" style={{ backgroundColor: accent }}>
                        <Link href={`/pay/${inv.payShortCode}`}>
                          Pay Now <ExternalLink className="ml-1 h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Payment & UTR History */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Receipt className="h-4 w-4" style={{ color: accent }} /> Payment &amp; UTR Submissions
            </CardTitle>
          </CardHeader>
          <CardContent>
            {ledger.transactions.length === 0 ? (
              <p className="text-xs text-[#64748B]">No payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E7EB] text-xs">
                {ledger.transactions.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-mono font-semibold text-[#172033]">
                        {t.externalTransactionId}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {t.provider.toUpperCase()} · {t.paymentMethod || "PAYMENT"} ·{" "}
                        {new Date(t.transactionDate).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="nyx-num font-semibold text-[#172033]">
                        {formatMoney(t.grossAmountMinor, t.currency)}
                      </span>
                      <StatusBadge status={t.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {ledger.organization.branding.receiptFooterNote && (
          <p className="text-center text-xs text-[#64748B]">
            {ledger.organization.branding.receiptFooterNote}
          </p>
        )}
      </div>
    </div>
  );
}

export default function CustomerPortalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-sm text-[#64748B]">
          Loading Portal...
        </div>
      }
    >
      <PortalContent />
    </Suspense>
  );
}
