import React from "react";
import Link from "next/link";
import { CheckCircle2, MinusCircle, ArrowRight } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const PROVIDERS = [
  {
    name: "Stripe",
    role: "Global Cards, Payment Links, Payouts & Balance Sync",
    capabilities: {
      paymentLinks: true,
      hostedCheckout: true,
      upiQr: false,
      refunds: true,
      payoutSync: true,
      webhooks: true,
    },
    notes: "Connect per-organization credentials with read/write or restricted API keys, incremental payout/transaction sync, and tenant-scoped HMAC webhooks.",
  },
  {
    name: "Razorpay",
    role: "UPI QR Codes, Payment Links, Orders & Settlements",
    capabilities: {
      paymentLinks: true,
      hostedCheckout: true,
      upiQr: true,
      refunds: true,
      payoutSync: true,
      webhooks: true,
    },
    notes: "Supports official Razorpay Orders, Payment Links, UPI QR generation (when enabled on the merchant account), settlement sync, and verified HMAC signatures.",
  },
  {
    name: "CSV & Bank Imports",
    role: "Universal Transaction, Settlement, Expense & Bank Feeds",
    capabilities: {
      paymentLinks: false,
      hostedCheckout: false,
      upiQr: false,
      refunds: true,
      payoutSync: true,
      webhooks: false,
    },
    notes: "RFC-4180 parser with UTF-8 BOM support, dry-run column mapping preview, row-level validation, duplicate detection, and downloadable error CSV reports.",
  },
  {
    name: "NYX Sandbox (TEST)",
    role: "Safe End-to-End Testing & Development Mode",
    capabilities: {
      paymentLinks: true,
      hostedCheckout: true,
      upiQr: false,
      refunds: true,
      payoutSync: true,
      webhooks: true,
    },
    notes: "Simulates payment capture, issuer declines, partial/full refunds, and webhook retries cleanly labeled TEST without moving money.",
  },
];

function CapBadge({ supported, label }: { supported: boolean; label: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs">
      {supported ? (
        <CheckCircle2 className="h-3.5 w-3.5 text-[#16A36A]" />
      ) : (
        <MinusCircle className="h-3.5 w-3.5 text-[#94A3B8]" />
      )}
      <span className={supported ? "text-[#172033]" : "text-[#94A3B8]"}>{label}</span>
    </div>
  );
}

export default function ProvidersPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            Connected Providers
          </span>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Capability-aware provider integrations.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
            Each organization connects its own authorized provider accounts using encrypted credentials. NYX adapts UI workflows to each provider&apos;s verified capabilities rather than fabricating unsupported payment rails.
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          {PROVIDERS.map((p) => (
            <Card key={p.name}>
              <CardHeader className="pb-3">
                <CardTitle>{p.name}</CardTitle>
                <CardDescription>{p.role}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-xs leading-relaxed text-[#475569]">{p.notes}</p>
                <div className="grid grid-cols-2 gap-2 border-t border-[#E5E7EB] pt-3">
                  <CapBadge supported={p.capabilities.paymentLinks} label="Payment Links" />
                  <CapBadge supported={p.capabilities.hostedCheckout} label="Hosted Checkout" />
                  <CapBadge supported={p.capabilities.upiQr} label="Official UPI QR" />
                  <CapBadge supported={p.capabilities.refunds} label="Refund Tracking" />
                  <CapBadge supported={p.capabilities.payoutSync} label="Settlement Sync" />
                  <CapBadge supported={p.capabilities.webhooks} label="Signed Webhooks" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">
              Ready to unify your payment accounts?
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Connect multiple providers per workspace or start immediately with CSV uploads and Sandbox mode.
            </p>
          </div>
          <Button asChild size="sm">
            <Link href="/signup">
              Connect workspace <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
