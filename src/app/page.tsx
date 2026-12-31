import React from "react";
import Link from "next/link";
import { SAAS_PLAN_CATALOG, SAAS_PLAN_ORDER } from "@nyx/shared-types";
import { formatMoney } from "@nyx/financial-core";
import {
  ArrowRight,
  CreditCard,
  Link2,
  Repeat,
  Send,
  ShieldCheck,
  Terminal,
  BarChart3,
  CheckCircle2,
  Lock,
  Layers,
  Zap,
  Globe,
  HelpCircle,
} from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const ECOSYSTEM = [
  {
    href: "/dashboard/bridal-orders",
    icon: CreditCard,
    title: "Bridal & Bespoke Milestones",
    desc: "Collect 50% booking advances, 30% fitting installments, and 20% dispatch balances over WhatsApp with automated tracking.",
  },
  {
    href: "/products/payment-links",
    icon: Link2,
    title: "Whitelabel WhatsApp Checkout",
    desc: "Share branded pay.yourbrand.com links accepting zero-fee NEFT/UPI transfers plus NRI global cards via Stripe & PayPal.",
  },
  {
    href: "/dashboard/integrations",
    icon: Layers,
    title: "Shopify D2C + Studio Unification",
    desc: "Auto-sync online Shopify orders & refunds alongside flagship showroom transfers and marketplace settlements.",
  },
  {
    href: "/dashboard/reconciliation",
    icon: Send,
    title: "Bank UTR & Tally / GST Exports",
    desc: "Match customer NEFT/RTGS/UPI UTR numbers against bank feeds and export Tally Prime, Zoho Books, and GSTR-1 ledgers.",
  },
  {
    href: "/portal",
    icon: Repeat,
    title: "VIP Client Receipt Portal",
    desc: "Brides and international buyers view order milestones, download branded GST receipts, and settle dues online.",
  },
  {
    href: "/developers",
    icon: Terminal,
    title: "Non-Custodial Multi-Tenant Security",
    desc: "Your money stays 100% in your own bank, Razorpay, Stripe, and PayPal accounts with AES-256 encryption & 2FA.",
  },
];

const FAQS = [
  {
    q: "Does NYX process real money out of the box?",
    a: "NYX ships with a complete MockPaymentProvider sandbox for safe development and testing. To process live transactions, configure an authorized payment service provider adapter with valid merchant credentials.",
  },
  {
    q: "How are monetary values stored and calculated?",
    a: "All amounts, fees, taxes, refunds, and settlements are stored and computed in integer minor units (such as paise or cents) to eliminate floating-point rounding drift.",
  },
  {
    q: "How does NYX enforce multi-tenant security?",
    a: "Every API route validates session or API key credentials, verifies active organization membership and RBAC permissions, and scopes every database query strictly to the tenant organization.",
  },
  {
    q: "Can I test webhooks and idempotency locally?",
    a: "Yes. You can create webhook endpoints, dispatch signed HMAC-SHA256 test events, verify signatures in the developer portal, and replay requests with Idempotency-Key headers.",
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />

      {/* 1. Hero Section */}
      <section className="border-b border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-16 sm:px-6 lg:px-8 lg:pt-20">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-3.5 py-1 text-xs font-medium text-[#475569]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#16A36A]" />
              0% Commission FinOps · Built for Luxury Fashion, Couture Studios &amp; D2C Brands
            </div>

            <h1 className="mt-5 text-4xl font-semibold tracking-tight text-[#172033] sm:text-5xl lg:text-6xl">
              Couture Payments &amp; Financial Ops. Unified.
            </h1>

            <p className="mt-4 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Collect 50% bridal advances on WhatsApp, save 2.5% gateway fees via NEFT/UPI UTR matching, accept global NRI cards (Stripe &amp; PayPal), and reconcile Shopify + Studio orders directly into Tally &amp; GST.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Button asChild size="lg">
                <Link href="/signup">
                  Launch Your Atelier <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="secondary" size="lg">
                <Link href="/pricing">See Flat Pricing (0% Cut)</Link>
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link href="/login">Launch Demo Dashboard</Link>
              </Button>
            </div>
          </div>

          {/* Clean Light Dashboard Preview */}
          <div className="mx-auto mt-12 max-w-5xl overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] shadow-nyx-md">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#FFFFFF] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#E5E7EB]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#E5E7EB]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#E5E7EB]" />
                <span className="ml-2 font-mono text-[11px] text-[#64748B]">
                  nyx / dashboard / bridal-orders · STUDIO &amp; D2C CONSOLE
                </span>
              </div>
              <span className="rounded border border-[#16A36A]/30 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#16A36A]">
                0% NYX COMMISSION
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
                {[
                  { label: "Bespoke Booked (30d)", value: "₹48,50,000", note: "INR · USD · GBP" },
                  { label: "Gateway MDR Saved", value: "₹1,12,400", note: "Zero-fee NEFT & UPI UTR" },
                  { label: "NRI Global Receipts", value: "$18,900", note: "Stripe & PayPal Synced" },
                  { label: "Pending Fitting Balances", value: "₹9,40,000", note: "WhatsApp Auto-Remind" },
                ].map((stat) => (
                  <div key={stat.label} className="p-4">
                    <div className="text-[11px] text-[#64748B]">{stat.label}</div>
                    <div className="nyx-num mt-1 text-lg font-semibold text-[#172033]">
                      {stat.value}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#16A36A]">{stat.note}</div>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 lg:col-span-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#172033]">Payment Volume</span>
                    <span className="text-[#64748B]">Last 30 days</span>
                  </div>
                  <div className="mt-4 flex h-24 items-end gap-2">
                    {[38, 52, 46, 68, 61, 79, 73, 88, 82, 95, 91, 100].map((h, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-t bg-[#635BFF]/80"
                        style={{ height: `${h}%` }}
                      />
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                  <div className="text-xs font-semibold text-[#172033]">Recent Activity</div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    {[
                      { id: "pay_mock_91a", method: "UPI", amt: "₹21,500", ok: true },
                      { id: "pay_mock_91b", method: "Card", amt: "₹14,900", ok: true },
                      { id: "pay_mock_91c", method: "NetBank", amt: "₹5,400", ok: false },
                    ].map((tx) => (
                      <div key={tx.id} className="flex items-center justify-between">
                        <div>
                          <div className="font-mono text-[11px] text-[#172033]">{tx.id}</div>
                          <div className="text-[10px] text-[#64748B]">{tx.method}</div>
                        </div>
                        <div className="text-right">
                          <div className="nyx-num font-medium text-[#172033]">{tx.amt}</div>
                          <div
                            className={
                              tx.ok ? "text-[10px] text-[#16A36A]" : "text-[10px] text-[#DC4545]"
                            }
                          >
                            {tx.ok ? "Captured" : "Failed"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Luxury Fashion Workflow Highlights */}
      <section className="border-b border-[#E5E7EB] bg-[#F7F8FA] py-10">
        <div className="mx-auto max-w-7xl px-4 text-center sm:px-6 lg:px-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#64748B]">
            Engineered For Every Fashion &amp; Couture Finance Rail
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              "WHATSAPP CONCIERGE",
              "SHOPIFY SYNC",
              "ZERO-FEE NEFT / UTR",
              "NRI STRIPE & PAYPAL",
              "RAZORPAY INDIA",
              "TALLY & GSTR-1",
            ].map((rail) => (
              <div
                key={rail}
                className="flex h-11 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] font-mono text-[11px] font-semibold text-[#172033]"
              >
                {rail}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Product Ecosystem */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            Product Ecosystem
          </span>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] sm:text-3xl">
            Every financial primitive in one cohesive stack.
          </h2>
          <p className="mt-2 text-sm text-[#64748B]">
            Move from accepting your first payment to automating payouts, subscriptions, and analytics without stitching together fragmented tools.
          </p>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ECOSYSTEM.map((item) => (
            <Link key={item.href} href={item.href} className="group">
              <Card className="h-full transition-colors group-hover:border-[#635BFF]/50">
                <CardContent className="p-5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] text-[#635BFF]">
                    <item.icon className="h-4 w-4" />
                  </div>
                  <h3 className="mt-3.5 text-sm font-semibold text-[#172033] group-hover:text-[#635BFF]">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
                  <div className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#635BFF]">
                    Explore <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      {/* 4 & 5. Payment Acceptance + Business Automation */}
      <section className="border-y border-[#E5E7EB] bg-[#FFFFFF] py-16">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
          <Card className="bg-[#F7F8FA]">
            <CardContent className="p-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#16A36A]">
                <Globe className="h-4 w-4" /> Payment Acceptance
              </div>
              <h3 className="mt-2.5 text-xl font-semibold text-[#172033]">
                Every preferred checkout method, unified.
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                Represent UPI, Credit Cards, Debit Cards, Net Banking, Wallets, and International rails behind a single order &amp; verification lifecycle.
              </p>
              <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs">
                {[
                  "UPI Intent & VPA",
                  "Credit & Debit Cards",
                  "Net Banking Rails",
                  "Digital Wallets",
                  "International Checkout",
                  "Two-Step Auth & Capture",
                ].map((m) => (
                  <div
                    key={m}
                    className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[#172033]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#16A36A]" />
                    <span>{m}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="bg-[#F7F8FA]">
            <CardContent className="p-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
                <Zap className="h-4 w-4" /> Business Automation
              </div>
              <h3 className="mt-2.5 text-xl font-semibold text-[#172033]">
                Automate refunds, payouts, and settlements.
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                Eliminate manual spreadsheet reconciliation with deterministic minor-unit accounting, automated batch settlements, and dispute tracking.
              </p>
              <div className="mt-5 space-y-2.5 text-xs text-[#172033]">
                {[
                  "Full & partial refunds with idempotency protection",
                  "Beneficiary directory with masked account storage",
                  "Queued-to-processed payout state machine",
                  "Formula-safe CSV exports across all ledgers",
                ].map((item) => (
                  <div key={item} className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#635BFF]" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* 6. Developer-First Infrastructure (Dark Code Panel) */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid items-center gap-8 lg:grid-cols-2">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
              Developer-First Infrastructure
            </span>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] sm:text-3xl">
              Clean REST APIs, signed webhooks, and strict idempotency.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Integrate NYX in minutes with SHA-256 hashed API keys, HMAC-SHA256 webhook verification, structured error payloads, and full request telemetry.
            </p>
            <div className="mt-6 flex gap-2.5">
              <Button asChild>
                <Link href="/docs">Explore API Reference</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/developers">Developer Hub</Link>
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0F172A] p-5 text-slate-100 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 text-xs text-slate-400">
              <span className="font-mono">POST /api/v1/payments</span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-400">
                201 CREATED
              </span>
            </div>
            <pre className="mt-4 overflow-x-auto font-mono text-xs leading-relaxed text-slate-100">
{`const res = await fetch("https://your-nyx-host/api/v1/payments", {
  method: "POST",
  headers: {
    "Authorization": "Bearer nyx_test_...",
    "Idempotency-Key": "idem_2026_001",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    amountMinor: 149900,
    currency: "INR",
    method: "UPI",
    customerEmail: "buyer@company.in",
  }),
});`}
            </pre>
          </div>
        </div>
      </section>

      {/* 7 & 8. Analytics + Security & Compliance */}
      <section className="border-y border-[#E5E7EB] bg-[#FFFFFF] py-16">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
          <Card>
            <CardContent className="p-6">
              <BarChart3 className="h-5 w-5 text-[#635BFF]" />
              <h3 className="mt-3 text-lg font-semibold text-[#172033]">
                Analytics &amp; Financial Reporting
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                Distinguish gross payment volume from net collected funds, fees, refunds, and repeat customer velocity across daily, weekly, monthly, and yearly windows.
              </p>
              <Button asChild variant="secondary" size="sm" className="mt-4">
                <Link href="/dashboard/analytics">View Analytics Suite</Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <ShieldCheck className="h-5 w-5 text-[#16A36A]" />
              <h3 className="mt-3 text-lg font-semibold text-[#172033]">
                Security-First Architecture
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                Built with bcrypt password hashing, RBAC enforcement, tenant-isolated database queries, rate limiting, sensitive-data redaction, and HMAC webhook verification.
              </p>
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2 text-xs text-[#475569]">
                <Lock className="h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  Transparent posture: NYX never stores raw PAN/CVV/PIN data and does not claim PCI DSS or RBI certification in sandbox mode.
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* 9. Pricing Preview */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="text-center">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            Transparent B2B SaaS Pricing
          </span>
          <h2 className="mt-2 text-2xl font-semibold text-[#172033] sm:text-3xl">
            Flat monthly plans. Zero percentage cut on your revenue.
          </h2>
        </div>

        <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {SAAS_PLAN_ORDER.map((tierKey) => {
            const plan = SAAS_PLAN_CATALOG[tierKey];
            const priceLabel =
              plan.monthlyPriceUsdMinor === 0
                ? "$0"
                : formatMoney(plan.monthlyPriceUsdMinor, "USD").replace(/\.00$/, "");
            return (
              <Card key={plan.tier} className={plan.featured ? "border-[#635BFF]" : ""}>
                <CardContent className="flex h-full flex-col justify-between p-6">
                  <div>
                    <div className="text-sm font-semibold text-[#172033]">{plan.name}</div>
                    <div className="nyx-num mt-2.5 text-3xl font-semibold text-[#172033]">
                      {priceLabel}
                      <span className="text-xs font-normal text-[#64748B]"> / mo</span>
                    </div>
                    <div className="mt-1 text-xs text-[#64748B]">{plan.tagline}</div>
                    <ul className="mt-5 space-y-2 text-xs text-[#475569]">
                      {plan.highlights.map((f) => (
                        <li key={f} className="flex items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Button asChild variant={plan.featured ? "default" : "secondary"} className="mt-6 w-full">
                    <Link href="/signup">{plan.tier === "FREE" ? "Start free" : `Choose ${plan.name}`}</Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* 10. FAQ */}
      <section className="border-t border-[#E5E7EB] bg-[#FFFFFF] py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            <HelpCircle className="h-4 w-4" /> Frequently Asked Questions
          </div>
          <h2 className="mt-2 text-2xl font-semibold text-[#172033]">Everything you need to know.</h2>
          <div className="mt-6 grid gap-3">
            {FAQS.map((item) => (
              <Card key={item.q}>
                <CardContent className="p-5">
                  <h3 className="text-sm font-semibold text-[#172033]">{item.q}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{item.a}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}
