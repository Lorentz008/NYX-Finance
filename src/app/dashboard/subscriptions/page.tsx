"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Repeat, RefreshCw, Ban, ExternalLink } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { formatDate } from "@/lib/utils";

interface PlanRow {
  id: string;
  name: string;
  description: string | null;
  amountMinor: number;
  currency: string;
  interval: string;
  trialDays: number;
  provider?: string;
  providerPlanId?: string | null;
  _count: { subscriptions: number };
}

interface SubscriptionRow {
  id: string;
  status: string;
  mandateType: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  nextBillingAt: string | null;
  plan: { id: string; name: string; amountMinor: number; currency: string; interval: string };
  customer: { id: string; name: string; email: string };
}

export default function SubscriptionsPage() {
  const queryClient = useQueryClient();
  const [planModal, setPlanModal] = useState(false);
  const [subModal, setSubModal] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<SubscriptionRow | null>(null);

  const [planName, setPlanName] = useState("");
  const [planAmt, setPlanAmt] = useState("4999.00");
  const [planInterval, setPlanInterval] = useState("MONTHLY");
  const [planTrial, setPlanTrial] = useState("0");
  const [planConnectionId, setPlanConnectionId] = useState("");

  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedCustId, setSelectedCustId] = useState("");
  const [subMethod, setSubMethod] = useState("UPI");
  const [mandateUrl, setMandateUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: integrationsData } = useQuery<{
    connections: Array<{ id: string; provider: string; displayName: string; mode: string; connectionStatus: string }>;
  }>({
    queryKey: ["integrations-mini-subs"],
    queryFn: async () => (await fetch("/api/v1/integrations")).json(),
  });
  const recurringConns = (integrationsData?.connections ?? []).filter(
    (c) =>
      (c.provider === "RAZORPAY" || c.provider === "STRIPE") &&
      c.connectionStatus !== "DISCONNECTED"
  );

  const { data: plansData } = useQuery<{ plans: PlanRow[] }>({
    queryKey: ["sub-plans"],
    queryFn: async () => (await fetch("/api/v1/subscriptions/plans")).json(),
  });

  const { data: subsData, isLoading } = useQuery<{ subscriptions: SubscriptionRow[] }>({
    queryKey: ["subscriptions"],
    queryFn: async () => (await fetch("/api/v1/subscriptions")).json(),
  });

  const { data: custData } = useQuery<{ customers: Array<{ id: string; name: string; email: string }> }>({
    queryKey: ["customers-mini"],
    queryFn: async () => (await fetch("/api/v1/customers")).json(),
  });

  const plans = plansData?.plans ?? [];
  const subs = subsData?.subscriptions ?? [];
  const customers = custData?.customers ?? [];

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/subscriptions/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: planName,
          amountMinor: parseMajorToMinor(planAmt),
          interval: planInterval,
          trialDays: Number.parseInt(planTrial, 10) || 0,
          providerConnectionId: planConnectionId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to create plan");
      toast.success(
        planConnectionId
          ? "Razorpay Subscription Plan synced"
          : "Subscription plan created"
      );
      setPlanModal(false);
      setPlanName("");
      setPlanConnectionId("");
      queryClient.invalidateQueries({ queryKey: ["sub-plans"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating plan");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSub(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: selectedPlanId || plans[0]?.id,
          customerId: selectedCustId || customers[0]?.id,
          method: subMethod,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to create subscription");
      if (json.mandateUrl) {
        setMandateUrl(json.mandateUrl);
        toast.success("Razorpay mandate link created — share URL with customer to authorize AutoPay");
      } else {
        toast.success("Subscription activated");
      }
      setSubModal(false);
      queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
      queryClient.invalidateQueries({ queryKey: ["sub-plans"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating subscription");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubAction(id: string, action: "simulate_renewal" | "cancel") {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/subscriptions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("Action failed");
      toast.success(
        action === "simulate_renewal"
          ? "Simulated recurring billing cycle charged"
          : "Subscription cancelled"
      );
      setCancelTarget(null);
      queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
    } catch {
      toast.error("Action failed");
    } finally {
      setBusy(false);
    }
  }

  const activeCount = subs.filter((s) => s.status === "ACTIVE").length;
  const mrrMinor = subs
    .filter((s) => s.status === "ACTIVE")
    .reduce((acc, s) => {
      if (s.plan.interval === "ANNUAL") return acc + Math.round(s.plan.amountMinor / 12);
      if (s.plan.interval === "QUARTERLY") return acc + Math.round(s.plan.amountMinor / 3);
      return acc + s.plan.amountMinor;
    }, 0);

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Subscriptions</h1>
          <p className="text-xs text-[#64748B]">
            Recurring plans and simulated mandate billing cycles (distinct from live bank mandates).
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPlanModal(true)}>
            <Plus className="h-3.5 w-3.5" /> New plan
          </Button>
          <Button size="sm" onClick={() => setSubModal(true)}>
            <Plus className="h-3.5 w-3.5" /> Subscribe customer
          </Button>
        </div>
      </div>

      {/* Unified Summary Strip */}
      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
        <div className="p-4 sm:p-5">
          <div className="text-xs text-[#64748B]">Active Subscriptions</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#16A36A]">{activeCount}</div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs text-[#64748B]">Normalized MRR (Demo)</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#172033]">
            {formatMoney(mrrMinor, "INR")}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs text-[#64748B]">Active Plans</div>
          <div className="nyx-num mt-1 text-2xl font-semibold text-[#635BFF]">{plans.length}</div>
        </div>
      </div>

      {/* Plans Grid */}
      {mandateUrl && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#16A36A]/30 bg-[#ECFDF5] p-3 text-xs text-[#166534]">
          <div>
            <strong>Razorpay AutoPay / Mandate Link Ready:</strong>{" "}
            <span className="font-mono text-[11px] underline">{mandateUrl}</span>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(mandateUrl);
                toast.success("Copied mandate link");
              }}
            >
              Copy Link
            </Button>
            <a
              href={mandateUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center rounded-md bg-[#16A36A] px-3 text-xs font-semibold text-white"
            >
              Open Mandate Page
            </a>
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.id}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm">{p.name}</CardTitle>
                {(p.provider === "razorpay" || p.provider === "stripe") && (
                  <span className="rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#4F46E5]">
                    {p.provider === "stripe" ? "Stripe Recurring" : "Razorpay AutoPay"}
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="text-xs">
              <div className="nyx-num text-lg font-semibold text-[#172033]">
                {formatMoney(p.amountMinor, p.currency)}{" "}
                <span className="text-xs font-normal text-[#64748B]">/ {p.interval.toLowerCase()}</span>
              </div>
              <div className="mt-1.5 text-[#64748B]">
                {p.trialDays > 0 ? `${p.trialDays}-day trial` : "No trial"} ·{" "}
                {p._count.subscriptions} subscriber(s)
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Subscriptions Table */}
      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : subs.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title="No customer subscriptions"
          description="Attach a customer to a subscription plan to simulate recurring billing cycles."
          action={<Button onClick={() => setSubModal(true)}>Create subscription</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Mandate Type</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Next Billing</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {subs.map((s) => (
                  <tr key={s.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{s.customer.name}</div>
                      <div className="text-[11px] text-[#64748B]">{s.customer.email}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{s.plan.name}</div>
                      <div className="nyx-num text-[11px] text-[#64748B]">
                        {formatMoney(s.plan.amountMinor, s.plan.currency)} / {s.plan.interval}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 font-mono text-[10px] font-medium text-[#475569]">
                        {s.mandateType}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={s.status} />
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(s.nextBillingAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {s.status !== "CANCELLED" && s.status !== "COMPLETED" && (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleSubAction(s.id, "simulate_renewal")}
                              title="Simulate next billing charge"
                            >
                              <RefreshCw className="h-3 w-3" /> Bill Cycle
                            </Button>
                            <Button
                              variant="danger-outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setCancelTarget(s)}
                              title="Cancel subscription"
                            >
                              <Ban className="h-3 w-3" />
                            </Button>
                          </>
                        )}
                        <Button asChild variant="secondary" size="sm">
                          <Link href={`/dashboard/subscriptions/${s.id}`}>
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* New Plan Modal */}
      <Dialog open={planModal} onOpenChange={setPlanModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Subscription Plan</DialogTitle>
            <DialogDescription>Configure billing interval and trial days.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePlan} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Plan Name</Label>
              <Input value={planName} onChange={(e) => setPlanName(e.target.value)} required placeholder="Pro Monthly" />
            </div>
            {recurringConns.length > 0 && (
              <div className="space-y-1.5">
                <Label>Gateway Mandate Provider</Label>
                <Select value={planConnectionId} onChange={(e) => setPlanConnectionId(e.target.value)}>
                  <option value="">NYX Sandbox Simulator</option>
                  {recurringConns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName} (
                      {c.provider === "STRIPE"
                        ? "Stripe Recurring Card / SEPA"
                        : "Razorpay UPI AutoPay / e-Mandate"}{" "}
                      · {c.mode})
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Amount</Label>
                <Input value={planAmt} onChange={(e) => setPlanAmt(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Interval</Label>
                <Select value={planInterval} onChange={(e) => setPlanInterval(e.target.value)}>
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="ANNUAL">Annual</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Trial Days</Label>
                <Input type="number" min={0} max={90} value={planTrial} onChange={(e) => setPlanTrial(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPlanModal(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Create Plan</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Subscribe Customer Modal */}
      <Dialog open={subModal} onOpenChange={setSubModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Simulated Subscription</DialogTitle>
            <DialogDescription>
              Charges initial cycle via MockPaymentProvider unless plan includes a trial period.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSub} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Plan</Label>
              <Select value={selectedPlanId || plans[0]?.id || ""} onChange={(e) => setSelectedPlanId(e.target.value)}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatMoney(p.amountMinor, p.currency)} / {p.interval})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Customer</Label>
              <Select value={selectedCustId || customers[0]?.id || ""} onChange={(e) => setSelectedCustId(e.target.value)}>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Mandate Method</Label>
              <Select value={subMethod} onChange={(e) => setSubMethod(e.target.value)}>
                <option value="UPI">UPI AutoPay</option>
                <option value="CARD_CREDIT">Card e-Mandate</option>
                <option value="NET_BANKING">NetBanking eNACH</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setSubModal(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || plans.length === 0 || customers.length === 0}>
                Activate Subscription
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(o) => !o && setCancelTarget(null)}
        title="Cancel Subscription"
        description={`Cancel "${cancelTarget?.plan.name}" for ${cancelTarget?.customer.name}? Future simulated billing cycles will stop.`}
        confirmLabel="Cancel Subscription"
        variant="danger"
        loading={busy}
        onConfirm={() => {
          if (cancelTarget) return handleSubAction(cancelTarget.id, "cancel");
        }}
      />
    </div>
  );
}
