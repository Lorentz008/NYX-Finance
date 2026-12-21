"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  Clock,
  User,
  ShoppingBag,
  Landmark,
  Webhook,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { formatDate, formatPaymentMethod } from "@/lib/utils";

interface PaymentDetailResponse {
  payment: {
    id: string;
    amountMinor: number;
    refundedMinor: number;
    feeMinor: number;
    taxMinor: number;
    currency: string;
    status: string;
    method: string;
    provider: string;
    providerPaymentId: string | null;
    idempotencyKey: string | null;
    description: string | null;
    failureCode: string | null;
    failureReason: string | null;
    isSimulated: boolean;
    safeMethodDetails: Record<string, string> | null;
    capturedAt: string | null;
    createdAt: string;
    customer: { id: string; name: string; email: string; phone: string | null; segment: string } | null;
    order: { id: string; receipt: string; amountMinor: number; status: string; createdAt: string } | null;
    settlement: { id: string; utr: string | null; status: string; settledAt: string | null } | null;
    attempts: Array<{
      id: string;
      attemptNumber: number;
      status: string;
      latencyMs: number | null;
      errorCode: string | null;
      errorMessage: string | null;
      createdAt: string;
    }>;
    refunds: Array<{
      id: string;
      amountMinor: number;
      currency: string;
      status: string;
      reason: string | null;
      speed: string;
      providerRefundId: string | null;
      createdAt: string;
    }>;
    disputes: Array<{
      id: string;
      reasonCode: string;
      reasonDescription: string;
      status: string;
      createdAt: string;
    }>;
  };
  webhookEvents: Array<{
    id: string;
    eventType: string;
    deliveryStatus: string;
    httpStatus: number | null;
    signature: string;
    createdAt: string;
    webhook: { url: string };
  }>;
}

export default function PaymentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [refundOpen, setRefundOpen] = useState(false);
  const [refundMajor, setRefundMajor] = useState("");
  const [refundReason, setRefundReason] = useState("Customer requested refund");
  const [refundSpeed, setRefundSpeed] = useState<"normal" | "instant">("normal");
  const [confirmCapture, setConfirmCapture] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<PaymentDetailResponse>({
    queryKey: ["payment", id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/payments/${id}`);
      if (!res.ok) throw new Error("Failed to load payment");
      return res.json();
    },
  });

  const payment = data?.payment;

  const timeline = useMemo(() => {
    if (!payment) return [];
    const items: Array<{ ts: string; title: string; detail: string; status: string }> = [];
    if (payment.order) {
      items.push({
        ts: payment.order.createdAt,
        title: `Order created (${payment.order.receipt})`,
        detail: `Amount ${formatMoney(payment.order.amountMinor, payment.currency)}`,
        status: "CREATED",
      });
    }
    for (const att of payment.attempts) {
      items.push({
        ts: att.createdAt,
        title: `Payment attempt #${att.attemptNumber}`,
        detail: `${att.status}${att.latencyMs ? ` · ${att.latencyMs}ms` : ""}${
          att.errorMessage ? ` — ${att.errorMessage}` : ""
        }`,
        status: att.status,
      });
    }
    if (payment.capturedAt) {
      items.push({
        ts: payment.capturedAt,
        title: "Payment captured",
        detail: `Fee ${formatMoney(payment.feeMinor, payment.currency)} + GST ${formatMoney(
          payment.taxMinor,
          payment.currency
        )}`,
        status: "CAPTURED",
      });
    }
    for (const r of payment.refunds) {
      items.push({
        ts: r.createdAt,
        title: `Refund ${formatMoney(r.amountMinor, r.currency)} (${r.speed})`,
        detail: r.reason || "Merchant initiated refund",
        status: r.status,
      });
    }
    for (const d of payment.disputes) {
      items.push({
        ts: d.createdAt,
        title: `Dispute opened (Code ${d.reasonCode})`,
        detail: d.reasonDescription,
        status: d.status,
      });
    }
    if (payment.settlement?.settledAt) {
      items.push({
        ts: payment.settlement.settledAt,
        title: `Settled (${payment.settlement.utr || payment.settlement.id.slice(0, 10)})`,
        detail: "Included in settlement batch",
        status: payment.settlement.status,
      });
    }
    return items.sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());
  }, [payment]);

  async function handleCapture() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/payments/${id}/capture`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Capture failed");
      toast.success("Payment captured");
      setConfirmCapture(false);
      await queryClient.invalidateQueries({ queryKey: ["payment", id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error capturing");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelPayment() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/payments/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelled by merchant" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Cancellation failed");
      toast.success("Payment cancelled");
      setConfirmCancel(false);
      await queryClient.invalidateQueries({ queryKey: ["payment", id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error cancelling payment");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/payments/${id}/verify`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Verify failed");
      toast.success(
        `Provider verification (${json.provider}): ${json.verified ? "VERIFIED" : "UNVERIFIED"} (${json.providerStatus})`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification error");
    } finally {
      setBusy(false);
    }
  }

  async function executeRefund() {
    if (!payment) return;
    setBusy(true);
    try {
      const amountMinor = refundMajor ? parseMajorToMinor(refundMajor) : undefined;
      const res = await fetch("/api/v1/refunds", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `rfnd_${id}_${Date.now()}`,
        },
        body: JSON.stringify({
          paymentId: payment.id,
          amountMinor,
          reason: refundReason,
          speed: refundSpeed,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Refund failed");
      toast.success("Simulated refund processed");
      setConfirmRefund(false);
      setRefundOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["payment", id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error processing refund");
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || !payment) {
    return (
      <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
    );
  }

  const refundableMinor = Math.max(0, payment.amountMinor - payment.refundedMinor);
  const canRefund =
    (payment.status === "CAPTURED" || payment.status === "PARTIALLY_REFUNDED") &&
    refundableMinor > 0;
  const webhookEvents = data?.webhookEvents ?? [];

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button asChild variant="secondary" size="icon">
            <Link href="/dashboard/transactions" aria-label="Back to transactions">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="nyx-num text-2xl font-semibold text-[#172033]">
                {formatMoney(payment.amountMinor, payment.currency)}
              </h1>
              <StatusBadge status={payment.status} />
              {payment.isSimulated && (
                <span className="rounded bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
                  TEST MODE
                </span>
              )}
            </div>
            <div className="font-mono text-xs text-[#64748B]">{payment.id}</div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={handleVerify} disabled={busy}>
            <ShieldCheck className="h-3.5 w-3.5" /> Verify Status
          </Button>
          {payment.status === "AUTHORIZED" && (
            <Button size="sm" onClick={() => setConfirmCapture(true)} disabled={busy}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Capture Payment
            </Button>
          )}
          {(payment.status === "CREATED" ||
            payment.status === "PENDING" ||
            payment.status === "AUTHORIZED") && (
            <Button
              size="sm"
              variant="danger-outline"
              onClick={() => setConfirmCancel(true)}
              disabled={busy}
            >
              Cancel Payment
            </Button>
          )}
          {canRefund && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setRefundMajor((refundableMinor / 100).toFixed(2));
                setRefundOpen(true);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Issue Refund
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Main Left Column */}
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Payment Details</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 text-xs sm:grid-cols-2">
              <div>
                <div className="text-[#64748B]">Provider Reference</div>
                <div className="mt-1 font-mono text-[#172033]">
                  {payment.providerPaymentId || "—"}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Payment Method</div>
                <div className="mt-1 text-[#172033]">
                  {formatPaymentMethod(payment.method)}
                  {payment.safeMethodDetails && Object.keys(payment.safeMethodDetails).length > 0 && (
                    <span className="ml-2 font-mono text-[11px] text-[#64748B]">
                      ({Object.values(payment.safeMethodDetails).join(" · ")})
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Platform Fee &amp; GST</div>
                <div className="nyx-num mt-1 text-[#172033]">
                  {formatMoney(payment.feeMinor, payment.currency)} fee +{" "}
                  {formatMoney(payment.taxMinor, payment.currency)} tax
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Refunded Amount</div>
                <div className="nyx-num mt-1 font-medium text-[#D97706]">
                  {formatMoney(payment.refundedMinor, payment.currency)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Idempotency Key</div>
                <div className="mt-1 font-mono text-[#172033]">
                  {payment.idempotencyKey || "—"}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Captured At</div>
                <div className="mt-1 text-[#172033]">{formatDate(payment.capturedAt, true)}</div>
              </div>
              {payment.failureReason && (
                <div className="sm:col-span-2 rounded-lg border border-[#DC4545]/25 bg-[#FEF2F2] p-3 text-[#991B1B]">
                  <strong>{payment.failureCode || "FAILURE"}:</strong> {payment.failureReason}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Chronological Timeline */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#635BFF]" /> Chronological Activity Timeline
              </CardTitle>
              <CardDescription>End-to-end audit sequence for this payment</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {timeline.map((ev, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs"
                >
                  <div>
                    <div className="font-medium text-[#172033]">{ev.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#64748B]">{ev.detail}</div>
                    <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                      {formatDate(ev.ts, true)}
                    </div>
                  </div>
                  <StatusBadge status={ev.status} />
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Related Webhook & API Events (Dark Dev Block) */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-[#635BFF]" /> API &amp; Webhook Events
              </CardTitle>
              <CardDescription>Signed events emitted for this payment</CardDescription>
            </CardHeader>
            <CardContent>
              {webhookEvents.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No webhook events dispatched for this payment yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {webhookEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[#1E293B] bg-[#0F172A] p-3 font-mono text-xs text-slate-100"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-indigo-300">{ev.eventType}</span>
                        <span className="text-[11px] text-emerald-400">
                          {ev.deliveryStatus} · HTTP {ev.httpStatus ?? "—"}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[11px] text-slate-400">
                        Endpoint: {ev.webhook.url}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-slate-500">
                        Signature: {ev.signature}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Customer, Order, Settlement, Refunds */}
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="h-4 w-4 text-[#635BFF]" /> Customer
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {payment.customer ? (
                <>
                  <div className="font-semibold text-[#172033]">{payment.customer.name}</div>
                  <div className="text-[#64748B]">{payment.customer.email}</div>
                  <div className="text-[#64748B]">{payment.customer.phone || "No phone"}</div>
                  <Button asChild variant="secondary" size="sm" className="mt-2">
                    <Link href={`/dashboard/customers/${payment.customer.id}`}>View Profile</Link>
                  </Button>
                </>
              ) : (
                <div className="text-[#64748B]">Guest checkout</div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#635BFF]" /> Order Reference
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {payment.order ? (
                <>
                  <div className="font-mono font-medium text-[#172033]">{payment.order.receipt}</div>
                  <div className="font-mono text-[11px] text-[#64748B]">{payment.order.id}</div>
                  <StatusBadge status={payment.order.status} />
                </>
              ) : (
                <div className="text-[#64748B]">No linked order</div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-[#16A36A]" /> Settlement Reference
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {payment.settlement ? (
                <>
                  <div className="font-mono font-medium text-[#172033]">
                    {payment.settlement.utr || payment.settlement.id}
                  </div>
                  <StatusBadge status={payment.settlement.status} />
                  <div className="text-[#64748B]">
                    Settled: {formatDate(payment.settlement.settledAt, true)}
                  </div>
                </>
              ) : (
                <div className="text-[#64748B]">
                  Pending settlement batch (eligible once captured).
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Refunds ({payment.refunds.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {payment.refunds.length === 0 ? (
                <p className="text-[#64748B]">No refunds issued for this payment.</p>
              ) : (
                payment.refunds.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-2.5"
                  >
                    <div>
                      <div className="nyx-num font-semibold text-[#172033]">
                        {formatMoney(r.amountMinor, r.currency)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">{r.reason || "Refund"}</div>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Refund Input Modal */}
      <Dialog open={refundOpen} onOpenChange={setRefundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue Simulated Refund</DialogTitle>
            <DialogDescription>
              Remaining refundable balance: {formatMoney(refundableMinor, payment.currency)}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setConfirmRefund(true);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="refAmt">Refund Amount ({payment.currency})</Label>
              <Input
                id="refAmt"
                value={refundMajor}
                onChange={(e) => setRefundMajor(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refSpeed">Speed</Label>
              <Select
                id="refSpeed"
                value={refundSpeed}
                onChange={(e) => setRefundSpeed(e.target.value as "normal" | "instant")}
              >
                <option value="normal">Normal (Demo)</option>
                <option value="instant">Instant (Demo)</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refReason">Reason</Label>
              <Input
                id="refReason"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRefundOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Review Refund</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmCapture}
        onOpenChange={setConfirmCapture}
        title="Confirm Payment Capture"
        description={`Capture ${formatMoney(payment.amountMinor, payment.currency)} for payment ${payment.id}?`}
        confirmLabel="Capture Funds"
        variant="default"
        loading={busy}
        onConfirm={handleCapture}
      />

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel Payment"
        description={`Cancel payment ${payment.id} (${formatMoney(payment.amountMinor, payment.currency)})? This releases any pending authorization and marks the attempt cancelled.`}
        confirmLabel="Cancel Payment"
        variant="danger"
        loading={busy}
        onConfirm={handleCancelPayment}
      />

      <ConfirmDialog
        open={confirmRefund}
        onOpenChange={setConfirmRefund}
        title="Confirm Simulated Refund"
        description={`Issue a refund of ${refundMajor || (refundableMinor / 100).toFixed(2)} ${payment.currency} (${refundSpeed})? This updates the payment ledger and dispatches webhook events.`}
        confirmLabel="Process Refund"
        variant="danger"
        loading={busy}
        onConfirm={executeRefund}
      />
    </div>
  );
}
