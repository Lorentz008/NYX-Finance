"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Receipt,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import type { PlanTierName, SaasPlanConfig } from "@nyx/shared-types";
import { formatMoney as formatIsoMoney } from "@nyx/financial-core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner } from "@/components/ui/empty-state";
import { formatMoney } from "@/lib/money";

interface BillingSubscriptionResponse {
  organizationId: string;
  planTier: PlanTierName;
  plan: SaasPlanConfig;
  mode: "TEST" | "LIVE";
  subscription: {
    id: string;
    planTier: PlanTierName;
    status: string;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  };
  periodKey: string;
  usage: {
    providerConnections: number;
    teamMembers: number;
    monthlyTransactions: number;
    reconciliationRuns: number;
    csvExports: number;
  };
  catalog: SaasPlanConfig[];
  stripeBilling: {
    stripeSecretConfigured: boolean;
    configuredPriceTiers: PlanTierName[];
    webhookConfigured: boolean;
    liveBillingReady: boolean;
  };
  razorpayBilling?: {
    configured: boolean;
    keyId: string | null;
  };
  platformFeeSummary?: {
    feeRateBps: number;
    currency: string;
    last30DaysGrossMinor: number;
    last30DaysCommissionMinor: number;
    allTimeGrossMinor: number;
    allTimeCommissionMinor: number;
    capturedCount30d: number;
    capturedCountAllTime: number;
    estimatedCommissionSplitCollectedMinor: number;
    netCommissionPayableMinor: number;
  };
}

interface OverviewFeeView {
  organization: { currency: string };
  metrics: {
    successfulVolumeMinor: number;
    netCollectedMinor: number;
    totalRefundsMinor: number;
  };
}

const FEE_SCHEDULE = [
  { method: "UPI (Demo Rail)", rate: "0.00%", gst: "18% on fee", notes: "Simulated zero-fee UPI tier" },
  { method: "Debit Cards", rate: "1.50%", gst: "18% on fee", notes: "Calculated in minor units" },
  { method: "Net Banking", rate: "1.75%", gst: "18% on fee", notes: "Domestic bank rails" },
  { method: "Wallets", rate: "1.90%", gst: "18% on fee", notes: "Digital wallet checkout" },
  { method: "Credit Cards", rate: "2.00%", gst: "18% on fee", notes: "Domestic credit cards" },
  { method: "International", rate: "3.00%", gst: "18% on fee", notes: "Cross-border cards" },
];

function UsageMeter({
  label,
  current,
  limit,
}: {
  label: string;
  current: number;
  limit: number | null;
}) {
  const pct = limit ? Math.min(100, Math.round((current / limit) * 100)) : 12;
  const nearLimit = limit !== null && current >= limit;

  return (
    <div className="space-y-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-[#172033]">{label}</span>
        <span className={`nyx-num font-semibold ${nearLimit ? "text-[#D97706]" : "text-[#172033]"}`}>
          {current.toLocaleString()} / {limit === null ? "Unlimited" : limit.toLocaleString()}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
        <div
          className={`h-full rounded-full ${nearLimit ? "bg-[#D97706]" : "bg-[#635BFF]"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function BillingPage() {
  const queryClient = useQueryClient();
  const [busyTier, setBusyTier] = useState<string | null>(null);

  const { data: billing, isLoading } = useQuery<BillingSubscriptionResponse>({
    queryKey: ["billing-subscription"],
    queryFn: async () => {
      const res = await fetch("/api/v1/billing/subscription");
      if (!res.ok) throw new Error("Failed to load subscription billing details");
      return res.json();
    },
  });

  const { data: feeData } = useQuery<OverviewFeeView>({
    queryKey: ["billing-overview"],
    queryFn: async () => (await fetch("/api/v1/analytics/overview?range=all")).json(),
  });

  async function handlePlanAction(
    targetTier: PlanTierName,
    useStripeCheckout: boolean
  ) {
    setBusyTier(targetTier);
    try {
      const res = await fetch("/api/v1/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useStripeCheckout && targetTier !== "FREE"
            ? { action: "create_checkout_session", planTier: targetTier }
            : { action: "change_plan_sandbox", planTier: targetTier }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Plan update failed");
      }
      if (json.checkoutUrl) {
        window.location.href = json.checkoutUrl;
        return;
      }
      toast.success(`Workspace switched to ${targetTier} plan (Sandbox entitlement mode)`);
      await queryClient.invalidateQueries({ queryKey: ["billing-subscription"] });
      await queryClient.invalidateQueries({ queryKey: ["organizations"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update plan");
    } finally {
      setBusyTier(null);
    }
  }

  async function handleRazorpayUpgrade(targetTier: "STARTER" | "GROWTH" | "BUSINESS") {
    setBusyTier(targetTier);
    try {
      const res = await fetch("/api/v1/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_razorpay_order", planTier: targetTier }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not initialize Razorpay checkout");

      if (!(window as unknown as { Razorpay?: unknown }).Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load Razorpay script"));
          document.body.appendChild(script);
        });
      }

      const RazorpayCtor = (
        window as unknown as {
          Razorpay: new (opts: Record<string, unknown>) => { open: () => void };
        }
      ).Razorpay;

      const rzp = new RazorpayCtor({
        key: json.keyId,
        amount: json.amountPaise,
        currency: json.currency,
        order_id: json.orderId,
        name: "NYX Finance",
        description: `${targetTier} SaaS Subscription`,
        prefill: { email: json.customerEmail || undefined },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          const verifyRes = await fetch("/api/v1/billing/subscription", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "verify_razorpay_upgrade",
              planTier: targetTier,
              razorpayOrderId: resp.razorpay_order_id,
              razorpayPaymentId: resp.razorpay_payment_id,
              razorpaySignature: resp.razorpay_signature,
            }),
          });
          if (verifyRes.ok) {
            toast.success(`Upgraded to ${targetTier} plan via Razorpay`);
            await queryClient.invalidateQueries({ queryKey: ["billing-subscription"] });
          } else {
            toast.error("Razorpay payment verification failed");
          }
        },
      });
      rzp.open();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Razorpay billing error");
    } finally {
      setBusyTier(null);
    }
  }

  async function handleOpenPortal() {
    setBusyTier("PORTAL");
    try {
      const res = await fetch("/api/v1/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_portal_session" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Stripe portal unavailable");
      window.location.href = json.portalUrl;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open billing portal");
    } finally {
      setBusyTier(null);
    }
  }

  const currency = feeData?.organization?.currency || "USD";
  const m = feeData?.metrics;
  const impliedFeeAndTax = m
    ? Math.max(0, m.successfulVolumeMinor - m.totalRefundsMinor - m.netCollectedMinor)
    : 0;

  return (
    <div className="space-y-6">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            SaaS Plan, Entitlements &amp; Billing
          </h1>
          <p className="text-xs text-[#64748B]">
            NYX Finance is B2B financial operations software. Provider payment fees stay with your connected gateways.
          </p>
        </div>
        {billing?.subscription.stripeCustomerId && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busyTier === "PORTAL"}
            onClick={handleOpenPortal}
          >
            <ExternalLink className="h-3.5 w-3.5" /> Manage Stripe Billing
          </Button>
        )}
      </div>

      {/* Active Subscription & Usage */}
      {isLoading || !billing ? (
        <div className="h-44 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle>{billing.plan.name} Plan</CardTitle>
                <StatusBadge status={billing.subscription.status} />
                {!billing.stripeBilling.liveBillingReady && (
                  <span className="rounded bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
                    SANDBOX ENTITLEMENTS
                  </span>
                )}
              </div>
              <CardDescription className="mt-1">
                {billing.plan.tagline} · Usage period {billing.periodKey}
              </CardDescription>
            </div>
            <div className="text-right">
              <div className="nyx-num text-2xl font-semibold text-[#172033]">
                {billing.plan.monthlyPriceUsdMinor === 0
                  ? "$0"
                  : formatIsoMoney(billing.plan.monthlyPriceUsdMinor, "USD")}
                <span className="text-xs font-normal text-[#64748B]">/month</span>
              </div>
              <div className="text-[11px] text-[#64748B]">
                {billing.plan.limits.reconciliationHistoryDays
                  ? `${billing.plan.limits.reconciliationHistoryDays}-day reconciliation history`
                  : "Unlimited reconciliation history"}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <UsageMeter
                label="Provider Connections"
                current={billing.usage.providerConnections}
                limit={billing.plan.limits.maxProviderConnections}
              />
              <UsageMeter
                label="Monthly Transactions"
                current={billing.usage.monthlyTransactions}
                limit={billing.plan.limits.maxMonthlyTransactions}
              />
              <UsageMeter
                label="Team Seats"
                current={billing.usage.teamMembers}
                limit={billing.plan.limits.maxTeamMembers}
              />
              <UsageMeter
                label="Recon Runs & Exports"
                current={billing.usage.reconciliationRuns + billing.usage.csvExports}
                limit={null}
              />
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3.5 py-2.5 text-xs text-[#475569]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#635BFF]" />
              <div>
                <span className="font-semibold text-[#172033]">Stripe SaaS Billing Readiness:</span>{" "}
                {billing.stripeBilling.liveBillingReady
                  ? `Configured for ${billing.stripeBilling.configuredPriceTiers.join(", ")} checkout.`
                  : "Set STRIPE_SECRET_KEY, STRIPE_PRICE_STARTER_MONTHLY, STRIPE_PRICE_GROWTH_MONTHLY, STRIPE_PRICE_BUSINESS_MONTHLY, and STRIPE_BILLING_WEBHOOK_SECRET in your environment when enabling live paid subscriptions."}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* SaaS Plan Tier Grid */}
      {billing && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {billing.catalog.map((tier) => {
            const isCurrent = tier.tier === billing.planTier;
            const stripeTierConfigured =
              billing.stripeBilling.configuredPriceTiers.includes(tier.tier);
            const useStripeCheckout =
              billing.mode === "LIVE" && stripeTierConfigured && tier.tier !== "FREE";

            return (
              <Card
                key={tier.tier}
                className={tier.featured ? "border-[#635BFF] shadow-sm" : ""}
              >
                <CardContent className="flex h-full flex-col justify-between p-5">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#172033]">{tier.name}</span>
                      {tier.featured && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#635BFF]/10 px-2 py-0.5 text-[10px] font-semibold text-[#635BFF]">
                          <Sparkles className="h-3 w-3" /> Popular
                        </span>
                      )}
                    </div>
                    <div className="nyx-num mt-2 text-2xl font-semibold text-[#172033]">
                      {tier.monthlyPriceUsdMinor === 0
                        ? "$0"
                        : formatIsoMoney(tier.monthlyPriceUsdMinor, "USD")}
                      <span className="text-xs font-normal text-[#64748B]">/mo</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#64748B]">
                      {tier.tagline}
                    </p>
                    <ul className="mt-4 space-y-1.5 text-xs text-[#334155]">
                      {tier.highlights.map((h) => (
                        <li key={h} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Button
                    className="mt-5 w-full"
                    size="sm"
                    variant={isCurrent ? "secondary" : tier.featured ? "default" : "secondary"}
                    disabled={isCurrent || busyTier === tier.tier}
                    onClick={() => handlePlanAction(tier.tier, useStripeCheckout)}
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    {isCurrent
                      ? "Current Plan"
                      : busyTier === tier.tier
                        ? "Updating..."
                        : useStripeCheckout
                          ? `Subscribe via Stripe`
                          : `Switch to ${tier.name}`}
                  </Button>
                  {!isCurrent && tier.tier !== "FREE" && billing.razorpayBilling?.configured && (
                    <Button
                      className="mt-2 w-full"
                      size="sm"
                      variant="secondary"
                      disabled={busyTier === tier.tier}
                      onClick={() =>
                        handleRazorpayUpgrade(tier.tier as "STARTER" | "GROWTH" | "BUSINESS")
                      }
                    >
                      Pay INR via Razorpay / UPI
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {billing?.platformFeeSummary && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Receipt className="h-4 w-4 text-[#635BFF]" /> Platform Fee (
              {(billing.platformFeeSummary.feeRateBps / 100).toFixed(2)}%) Settlement Ledger
            </CardTitle>
            <CardDescription>
              Live non-simulated collection volume tracked across connected Razorpay, Stripe, PayPal, and Bank UTR rails.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
              <div className="text-[#64748B]">30d Live Volume</div>
              <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
                {formatIsoMoney(
                  billing.platformFeeSummary.last30DaysGrossMinor,
                  billing.platformFeeSummary.currency
                )}
              </div>
              <div className="text-[11px] text-[#64748B]">
                {billing.platformFeeSummary.capturedCount30d} txns
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
              <div className="text-[#64748B]">30d Platform Fee (1%)</div>
              <div className="nyx-num mt-1 text-base font-semibold text-[#635BFF]">
                {formatIsoMoney(
                  billing.platformFeeSummary.last30DaysCommissionMinor,
                  billing.platformFeeSummary.currency
                )}
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
              <div className="text-[#64748B]">Auto-Split Collected</div>
              <div className="nyx-num mt-1 text-base font-semibold text-[#16A36A]">
                {formatIsoMoney(
                  billing.platformFeeSummary.estimatedCommissionSplitCollectedMinor,
                  billing.platformFeeSummary.currency
                )}
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
              <div className="text-[#64748B]">Balance Commission Due</div>
              <div className="nyx-num mt-1 text-base font-semibold text-[#172033]">
                {formatIsoMoney(
                  billing.platformFeeSummary.netCommissionPayableMinor,
                  billing.platformFeeSummary.currency
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Sandbox Gateway Fee Schedule (Legacy Sandbox Transparency) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Receipt className="h-4 w-4 text-[#635BFF]" /> Sandbox Payment Engine Fee Simulation
          </CardTitle>
          <CardDescription>
            Cumulative simulated processing fees from TEST checkout ({formatMoney(impliedFeeAndTax, currency)} deducted on{" "}
            {m ? formatMoney(m.successfulVolumeMinor, currency) : "—"} volume)
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-left text-xs">
            <thead className="border-y border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-2.5">Simulated Rail</th>
                <th className="px-4 py-2.5">Rate</th>
                <th className="px-4 py-2.5">Tax</th>
                <th className="px-4 py-2.5">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {FEE_SCHEDULE.map((row) => (
                <tr key={row.method} className="hover:bg-[#F7F8FA]">
                  <td className="px-4 py-2.5 font-medium text-[#172033]">{row.method}</td>
                  <td className="nyx-num px-4 py-2.5 font-mono font-medium text-[#635BFF]">
                    {row.rate}
                  </td>
                  <td className="px-4 py-2.5 text-[#64748B]">{row.gst}</td>
                  <td className="px-4 py-2.5 text-[#64748B]">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
