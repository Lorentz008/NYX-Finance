import React from "react";
import Link from "next/link";
import { CheckCircle2, ArrowRight, Sparkles } from "lucide-react";
import { SAAS_PLAN_CATALOG, SAAS_PLAN_ORDER } from "@nyx/shared-types";
import { formatMoney } from "@nyx/financial-core";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function PricingPage() {
  const plans = SAAS_PLAN_ORDER.map((tier) => SAAS_PLAN_CATALOG[tier]);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            NYX Finance Pricing
          </span>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Predictable B2B SaaS plans. Zero percentage cut on your revenue.
          </h1>
          <p className="mt-3 text-sm text-[#64748B]">
            NYX Finance is payment reconciliation and financial operations software — not a payment processor or bank. Keep your existing Stripe or Razorpay merchant rates and pay one flat monthly subscription.
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((tier) => (
            <Card key={tier.tier} className={tier.featured ? "border-[#635BFF] shadow-sm" : ""}>
              <CardContent className="flex h-full flex-col justify-between p-6">
                <div>
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-[#172033]">{tier.name}</div>
                    {tier.featured && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#635BFF]/10 px-2 py-0.5 text-[10px] font-semibold text-[#635BFF]">
                        <Sparkles className="h-3 w-3" /> Recommended
                      </span>
                    )}
                  </div>
                  <div className="nyx-num mt-3 text-3xl font-semibold text-[#172033]">
                    {tier.monthlyPriceUsdMinor === 0
                      ? "$0"
                      : formatMoney(tier.monthlyPriceUsdMinor, "USD").replace(/\.00$/, "")}
                    <span className="text-xs font-normal text-[#64748B]"> / month</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{tier.tagline}</p>
                  <ul className="mt-6 space-y-2.5 text-xs text-[#475569]">
                    {tier.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <Button
                  asChild
                  variant={tier.featured ? "default" : "secondary"}
                  className="mt-8 w-full"
                >
                  <Link href="/signup">
                    {tier.tier === "FREE" ? "Start free" : `Choose ${tier.name}`}{" "}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-10 rounded-xl border border-[#635BFF]/30 bg-[#EEF2FF]/60 p-6">
          <h2 className="text-sm font-semibold text-[#172033]">
            Why Fashion &amp; Couture Studios Switch to Flat Monthly Pricing
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#475569]">
            On a single ₹3,00,000 custom bridal lehenga, traditional card gateways charge ₹6,000–₹7,500 (2%–2.5% MDR). Collecting high-ticket advances and trial milestones via NYX Direct Bank NEFT/UPI + automated UTR matching saves ₹60,000–₹1,50,000+ every month — while unifying NRI Stripe/PayPal and Shopify orders into Tally &amp; GST.
          </p>
        </div>

        <div className="mt-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6">
          <h2 className="text-sm font-semibold text-[#172033]">
            Need custom volume limits or multiple subsidiaries?
          </h2>
          <p className="mt-1 text-xs text-[#64748B]">
            Plans and entitlements are configurable per organization. Contact our team for multi-entity workspaces or custom CSV/API retention policies.
          </p>
          <Button asChild size="sm" variant="secondary" className="mt-4">
            <Link href="/contact">
              Contact sales <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
