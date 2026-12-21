"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, RefreshCw, Ban, Clock, Receipt, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";

interface SubDetail {
  id: string;
  status: string;
  mandateType: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  nextBillingAt: string | null;
  cancelledAt: string | null;
  plan: { name: string; amountMinor: number; currency: string; interval: string };
  customer: { id: string; name: string; email: string };
  payments: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    description: string | null;
    createdAt: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    amountMinor: number;
    currency: string;
    status: string;
    periodStart: string;
    periodEnd: string;
    paidAt: string | null;
  }>;
}

export default function SubscriptionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<{ subscription: SubDetail }>({
    queryKey: ["subscription", id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/subscriptions/${id}`);
      if (!res.ok) throw new Error("Failed to load subscription");
      return res.json();
    },
  });

  async function runAction(action: "simulate_renewal" | "simulate_failed_renewal" | "cancel") {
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
          ? "Cycle billed & invoice paid (Demo)"
          : action === "simulate_failed_renewal"
            ? "Simulated failed renewal — marked PAST_DUE"
            : "Subscription cancelled"
      );
      setCancelOpen(false);
      queryClient.invalidateQueries({ queryKey: ["subscription", id] });
    } catch {
      toast.error("Action failed");
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || !data) {
    return <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />;
  }

  const sub = data.subscription;

  return (
    <div className="space-y-5">
      <DemoBanner />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button asChild variant="secondary" size="icon">
            <Link href="/dashboard/subscriptions">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-[#172033]">{sub.plan.name}</h1>
              <StatusBadge status={sub.status} />
            </div>
            <p className="text-xs text-[#64748B]">
              {sub.customer.name} ({sub.customer.email}) · Mandate: {sub.mandateType}
            </p>
          </div>
        </div>

        {sub.status !== "CANCELLED" && sub.status !== "COMPLETED" && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => runAction("simulate_renewal")}>
              <RefreshCw className="h-3.5 w-3.5" /> Simulate renewal
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => runAction("simulate_failed_renewal")}>
              <AlertTriangle className="h-3.5 w-3.5 text-[#D97706]" /> Simulate failed renewal
            </Button>
            <Button size="sm" variant="danger-outline" disabled={busy} onClick={() => setCancelOpen(true)}>
              <Ban className="h-3.5 w-3.5" /> Cancel
            </Button>
          </div>
        )}
      </div>

      <div className="grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
        <div className="p-5 text-xs">
          <div className="text-[#64748B]">Recurring Amount</div>
          <div className="nyx-num mt-1 text-xl font-semibold text-[#172033]">
            {formatMoney(sub.plan.amountMinor, sub.plan.currency)} / {sub.plan.interval}
          </div>
        </div>
        <div className="p-5 text-xs">
          <div className="text-[#64748B]">Current Period</div>
          <div className="mt-1 text-sm font-medium text-[#172033]">
            {formatDate(sub.currentPeriodStart)} → {formatDate(sub.currentPeriodEnd)}
          </div>
        </div>
        <div className="p-5 text-xs">
          <div className="text-[#64748B]">Next Billing Date</div>
          <div className="mt-1 text-sm font-semibold text-[#16A36A]">
            {formatDate(sub.nextBillingAt)}
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#635BFF]" /> Billing Timeline
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {sub.payments.length === 0 ? (
              <p className="text-xs text-[#64748B]">No billing charges recorded yet.</p>
            ) : (
              sub.payments.map((p) => (
                <Link
                  key={p.id}
                  href={`/dashboard/payments/${p.id}`}
                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs hover:border-[#635BFF]/40"
                >
                  <div>
                    <div className="nyx-num font-semibold text-[#172033]">
                      {formatMoney(p.amountMinor, p.currency)} · {p.description || "Subscription Charge"}
                    </div>
                    <div className="text-[11px] text-[#64748B]">{formatDate(p.createdAt, true)}</div>
                  </div>
                  <StatusBadge status={p.status} />
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-[#16A36A]" /> Invoices ({sub.invoices.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {sub.invoices.length === 0 ? (
              <p className="text-xs text-[#64748B]">Invoices are generated automatically on subscription activation and renewal.</p>
            ) : (
              sub.invoices.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs"
                >
                  <div>
                    <div className="font-mono font-semibold text-[#172033]">{inv.invoiceNumber}</div>
                    <div className="text-[11px] text-[#64748B]">
                      {formatDate(inv.periodStart)} → {formatDate(inv.periodEnd)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="nyx-num font-semibold text-[#172033]">
                      {formatMoney(inv.amountMinor, inv.currency)}
                    </div>
                    <StatusBadge status={inv.status} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel Subscription"
        description={`Cancel ${sub.plan.name} for ${sub.customer.name}?`}
        confirmLabel="Cancel Subscription"
        variant="danger"
        loading={busy}
        onConfirm={() => runAction("cancel")}
      />
    </div>
  );
}
