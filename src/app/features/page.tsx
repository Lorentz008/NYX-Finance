import React from "react";
import Link from "next/link";
import {
  QrCode,
  Link2,
  Inbox,
  FileText,
  GitCompare,
  Wallet,
  Globe,
  Smartphone,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const FEATURE_MODULES = [
  {
    icon: QrCode,
    title: "Provider-Backed QR Codes",
    desc: "Generate dynamic or fixed-amount QR codes via connected providers like Razorpay UPI QR when enabled on your merchant account, download PNGs, and track incoming settlements.",
  },
  {
    icon: Link2,
    title: "Multi-Provider Payment Links",
    desc: "Create shareable checkout links with currency-safe minor-unit totals, expiry timestamps, partial payment toggles, and instant WhatsApp, Email, or mobile Share Sheet delivery.",
  },
  {
    icon: Inbox,
    title: "Unified All-Payments Inbox",
    desc: "Aggregate Razorpay, Stripe, CSV exports, and sandbox payments into one ledger with webhook + API deduplication so the same charge is never double-counted.",
  },
  {
    icon: GitCompare,
    title: "5-Stage Settlement & Reconciliation",
    desc: "Track money distinctly across Provider Received, Captured, Settlement Initiated, Settlement Completed, and Bank Verified — never labeling unverified funds as received cash.",
  },
  {
    icon: FileText,
    title: "Customer Invoicing & CRM",
    desc: "Build customer profiles, manage product & service catalogs with basis-point tax rates, generate PDF invoices, email customers, and track partial invoice balances.",
  },
  {
    icon: Wallet,
    title: "Expenses & Profit Visibility",
    desc: "Record manual or CSV-imported operating expenses with receipt attachments and inspect recognized revenue, net collected cash, fees, and estimated operating profit.",
  },
  {
    icon: Globe,
    title: "Global Multi-Currency Architecture",
    desc: "Built for US, UK, India, Canada, Australia, EU, Singapore, and UAE with 0/2/3-decimal ISO-4217 integer minor units and isolated per-currency metrics.",
  },
  {
    icon: Smartphone,
    title: "Native iOS & Android Companion",
    desc: "Accept payments, inspect unified transactions, review reconciliation exceptions, issue invoices, and unlock with Face ID / biometrics via Expo SecureStore.",
  },
];

export default function FeaturesPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            Platform Features
          </span>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Every workflow needed to collect, reconcile, and understand business money.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
            NYX Finance pairs multi-provider payment collection orchestration with automated ledger reconciliation, invoicing, and multi-currency financial intelligence.
          </p>
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {FEATURE_MODULES.map((item) => (
            <Card key={item.title}>
              <CardContent className="p-6">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] text-[#635BFF]">
                  <item.icon className="h-4 w-4" />
                </div>
                <h2 className="mt-4 text-sm font-semibold text-[#172033]">{item.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-12 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-8">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
            <div>
              <h2 className="text-lg font-semibold text-[#172033]">
                Built for strict financial accuracy
              </h2>
              <ul className="mt-3 grid gap-2 text-xs text-[#475569] sm:grid-cols-2">
                {[
                  "Integer minor-unit accounting (zero floating-point math)",
                  "Separate currencies unless explicitly FX converted",
                  "Real-time signed webhook signature validation",
                  "Role-based access across 8 workspace roles",
                ].map((bullet) => (
                  <li key={bullet} className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex shrink-0 gap-3">
              <Button asChild>
                <Link href="/signup">
                  Start free workspace <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/pricing">View pricing</Link>
              </Button>
            </div>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
