"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Search,
  Download,
  Plus,
  ArrowUpDown,
  CreditCard,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  ShieldCheck,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { SlideOverDrawer } from "@/components/ui/drawer";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { cn, formatDate, formatPaymentMethod } from "@/lib/utils";

interface PaymentItem {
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
  description: string | null;
  failureCode: string | null;
  failureReason: string | null;
  isSimulated: boolean;
  capturedAt: string | null;
  createdAt: string;
  customer: { id: string; name: string; email: string; phone?: string | null } | null;
  order: { id: string; receipt: string } | null;
  settlement: { id: string; utr: string | null; status: string } | null;
}

interface PaymentsResponse {
  payments: PaymentItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export function PaymentsConsole({
  title = "Transactions",
  subtitle = "Search, filter, inspect, and export every payment lifecycle event.",
}: {
  title?: string;
  subtitle?: string;
}) {
  const queryClient = useQueryClient();
  const urlSearchParams = useSearchParams();

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(urlSearchParams.get("status") || "ALL");
  const [method, setMethod] = useState("ALL");
  const [simulated, setSimulated] = useState("ALL");
  const [range, setRange] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [sortBy, setSortBy] = useState<"createdAt" | "amountMinor" | "status">("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerPayment, setDrawerPayment] = useState<PaymentItem | null>(null);
  const [captureConfirmId, setCaptureConfirmId] = useState<string | null>(null);

  // Simulate payment modal
  const [modalOpen, setModalOpen] = useState(false);
  const [amountMajor, setAmountMajor] = useState("1999.00");
  const [simMethod, setSimMethod] = useState("UPI");
  const [simOutcome, setSimOutcome] = useState<"captured" | "authorized" | "failed">("captured");
  const [custName, setCustName] = useState("Karan Sharma");
  const [custEmail, setCustEmail] = useState("karan@example.in");
  const [desc, setDesc] = useState("Sandbox Order Checkout");
  const [submitting, setSubmitting] = useState(false);

  // Load persistent table preferences
  useEffect(() => {
    try {
      const raw = localStorage.getItem("nyx_payments_prefs");
      if (raw) {
        const prefs = JSON.parse(raw) as { limit?: number; density?: "compact" | "comfortable" };
        if (prefs.limit && [10, 25, 50].includes(prefs.limit)) setLimit(prefs.limit);
        if (prefs.density === "compact" || prefs.density === "comfortable") setDensity(prefs.density);
      }
    } catch {
      // ignore
    }
  }, []);

  function savePrefs(nextLimit: number, nextDensity: "compact" | "comfortable") {
    setLimit(nextLimit);
    setDensity(nextDensity);
    setPage(1);
    try {
      localStorage.setItem(
        "nyx_payments_prefs",
        JSON.stringify({ limit: nextLimit, density: nextDensity })
      );
    } catch {
      // ignore
    }
  }

  const queryParams = new URLSearchParams({
    search,
    status,
    method,
    simulated,
    range,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    sortBy,
    sortDir,
    page: String(page),
    limit: String(limit),
  }).toString();

  const { data, isLoading } = useQuery<PaymentsResponse>({
    queryKey: ["payments", queryParams],
    queryFn: async () => {
      const res = await fetch(`/api/v1/payments?${queryParams}`);
      if (!res.ok) throw new Error("Failed to load payments");
      return res.json();
    },
  });

  const payments = data?.payments ?? [];
  const pagination = data?.pagination ?? { page: 1, limit, total: payments.length, totalPages: 1 };

  function toggleSort(col: "createdAt" | "amountMinor" | "status") {
    setPage(1);
    if (sortBy === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("desc");
    }
  }

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleAllRows() {
    if (selectedIds.length === payments.length && payments.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(payments.map((p) => p.id));
    }
  }

  async function handleSimulatePayment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const amountMinor = parseMajorToMinor(amountMajor);
      const res = await fetch("/api/v1/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `sim_${Date.now()}`,
        },
        body: JSON.stringify({
          amountMinor,
          method: simMethod,
          simulateOutcome: simOutcome,
          customerName: custName,
          customerEmail: custEmail,
          description: desc,
          safeMethodDetails:
            simMethod === "UPI"
              ? { vpaMasked: "karan***@okaxis" }
              : simMethod.startsWith("CARD")
                ? { brand: "Visa", last4: "4242" }
                : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to simulate payment");
      toast.success(`Payment ${json.payment.status.toLowerCase()} in test sandbox`);
      setModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["payments"] });
      await queryClient.invalidateQueries({ queryKey: ["overview"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error simulating payment");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCapture() {
    if (!captureConfirmId) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/payments/${captureConfirmId}/capture`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Capture failed");
      toast.success("Authorized payment captured");
      setCaptureConfirmId(null);
      setDrawerPayment(null);
      await queryClient.invalidateQueries({ queryKey: ["payments"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error capturing");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyFromDrawer(id: string) {
    const res = await fetch(`/api/v1/payments/${id}/verify`, { method: "POST" });
    const json = await res.json();
    if (res.ok) {
      toast.success(`Verified via ${json.provider}: ${json.providerStatus}`);
    } else {
      toast.error(json?.error?.message || "Verification failed");
    }
  }

  const exportUrl =
    selectedIds.length > 0
      ? `/api/v1/reports/export?type=transactions&ids=${encodeURIComponent(selectedIds.join(","))}`
      : "/api/v1/reports/export?type=transactions";

  const cellPad = density === "compact" ? "py-2.5" : "py-3.5";

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">{title}</h1>
          <p className="text-xs text-[#64748B]">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" asChild>
            <a href={exportUrl}>
              <Download className="h-3.5 w-3.5" />
              {selectedIds.length > 0
                ? `Export Selected (${selectedIds.length})`
                : "Export CSV"}
            </a>
          </Button>
          <Button size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Simulate payment
          </Button>
        </div>
      </div>

      {/* Filters & Preferences */}
      <Card>
        <CardContent className="p-3.5 space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search ID, receipt, customer, email..."
                className="pl-9"
              />
            </div>
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="ALL">All statuses</option>
              <option value="CAPTURED">Captured</option>
              <option value="AUTHORIZED">Authorized</option>
              <option value="PENDING">Pending</option>
              <option value="FAILED">Failed</option>
              <option value="REFUNDED">Refunded</option>
              <option value="PARTIALLY_REFUNDED">Partially refunded</option>
            </Select>
            <Select
              value={method}
              onChange={(e) => {
                setMethod(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by method"
            >
              <option value="ALL">All methods</option>
              <option value="UPI">UPI</option>
              <option value="CARD_CREDIT">Credit Card</option>
              <option value="CARD_DEBIT">Debit Card</option>
              <option value="NET_BANKING">Net Banking</option>
              <option value="WALLET">Wallet</option>
              <option value="INTERNATIONAL">International</option>
            </Select>
            <Select
              value={range}
              onChange={(e) => {
                setRange(e.target.value);
                setStartDate("");
                setEndDate("");
                setPage(1);
              }}
              aria-label="Filter by date"
            >
              <option value="all">All dates</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </Select>
            <Button
              type="button"
              variant="secondary"
              size="default"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="justify-center"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {showAdvanced ? "Hide options" : "More filters"}
            </Button>
          </div>

          {showAdvanced && (
            <div className="grid gap-2.5 border-t border-[#E5E7EB] pt-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="space-y-1">
                <Label>Start date</Label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label>End date</Label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label>Environment</Label>
                <Select
                  value={simulated}
                  onChange={(e) => {
                    setSimulated(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">All environments</option>
                  <option value="DEMO">Test / Simulated only</option>
                  <option value="LIVE">Live only</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Rows per page</Label>
                <Select
                  value={String(limit)}
                  onChange={(e) => savePrefs(Number(e.target.value), density)}
                >
                  <option value="10">10 rows</option>
                  <option value="25">25 rows</option>
                  <option value="50">50 rows</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Row density</Label>
                <Select
                  value={density}
                  onChange={(e) =>
                    savePrefs(limit, e.target.value as "compact" | "comfortable")
                  }
                >
                  <option value="compact">Compact</option>
                  <option value="comfortable">Comfortable</option>
                </Select>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Ledger Table */}
      {isLoading ? (
        <div className="h-72 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : payments.length === 0 ? (
        <EmptyState
          icon={CreditCard}
          title="No matching transactions"
          description="Adjust your filters or simulate a test payment to populate the ledger."
          action={<Button onClick={() => setModalOpen(true)}>Simulate payment</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="w-10 px-3.5 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all transactions"
                      checked={payments.length > 0 && selectedIds.length === payments.length}
                      onChange={toggleAllRows}
                      className="h-3.5 w-3.5 rounded border-[#E5E7EB] accent-[#635BFF]"
                    />
                  </th>
                  <th className="px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSort("amountMinor")}
                      className="inline-flex items-center gap-1 hover:text-[#172033]"
                    >
                      Amount <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 hover:text-[#172033]"
                    >
                      Status <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3.5 py-2.5">Payment ID</th>
                  <th className="px-3.5 py-2.5">Customer</th>
                  <th className="px-3.5 py-2.5">Method</th>
                  <th className="px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSort("createdAt")}
                      className="inline-flex items-center gap-1 hover:text-[#172033]"
                    >
                      Date <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {payments.map((p) => {
                  const isSelected = selectedIds.includes(p.id);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setDrawerPayment(p)}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-[#F7F8FA]",
                        isSelected && "bg-[#635BFF]/[0.03]"
                      )}
                    >
                      <td
                        className={cn("px-3.5", cellPad)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select payment ${p.id}`}
                          checked={isSelected}
                          onChange={() => toggleRowSelection(p.id)}
                          className="h-3.5 w-3.5 rounded border-[#E5E7EB] accent-[#635BFF]"
                        />
                      </td>
                      <td className={cn("px-3.5", cellPad)}>
                        <div className="nyx-num font-semibold text-[#172033]">
                          {formatMoney(p.amountMinor, p.currency)}
                        </div>
                        {p.refundedMinor > 0 && (
                          <div className="nyx-num text-[10px] font-medium text-[#D97706]">
                            −{formatMoney(p.refundedMinor, p.currency)} refunded
                          </div>
                        )}
                      </td>
                      <td className={cn("px-3.5", cellPad)}>
                        <StatusBadge status={p.status} />
                      </td>
                      <td className={cn("px-3.5 font-mono text-[11px]", cellPad)}>
                        <span className="text-[#172033]">{p.id.slice(0, 14)}</span>
                        {p.isSimulated && (
                          <span className="ml-1.5 rounded bg-[#FFFBEB] px-1 py-0.5 text-[9px] font-semibold text-[#B45309]">
                            TEST
                          </span>
                        )}
                      </td>
                      <td className={cn("px-3.5", cellPad)}>
                        <div className="font-medium text-[#172033]">
                          {p.customer?.name || "Guest"}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {p.customer?.email || p.order?.receipt || "—"}
                        </div>
                      </td>
                      <td className={cn("px-3.5 text-[#475569]", cellPad)}>
                        {formatPaymentMethod(p.method)}
                      </td>
                      <td className={cn("px-3.5 text-[#64748B]", cellPad)}>
                        {formatDate(p.createdAt, true)}
                      </td>
                      <td
                        className={cn("px-3.5 text-right", cellPad)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Link
                          href={`/dashboard/payments/${p.id}`}
                          className="inline-flex items-center gap-1 font-medium text-[#635BFF] hover:underline"
                        >
                          Details <ExternalLink className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-[#F7F8FA] px-4 py-2.5 text-xs text-[#64748B]">
              <div>
                Showing{" "}
                <strong className="font-medium text-[#172033]">
                  {(pagination.page - 1) * pagination.limit + 1}
                </strong>
                –
                <strong className="font-medium text-[#172033]">
                  {Math.min(pagination.page * pagination.limit, pagination.total)}
                </strong>{" "}
                of <strong className="font-medium text-[#172033]">{pagination.total}</strong>{" "}
                transactions
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <span className="px-2 text-[11px] font-medium text-[#172033]">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Transaction Details Side Panel (Drawer) */}
      <SlideOverDrawer
        open={Boolean(drawerPayment)}
        onClose={() => setDrawerPayment(null)}
        title={
          drawerPayment
            ? formatMoney(drawerPayment.amountMinor, drawerPayment.currency)
            : ""
        }
        subtitle={drawerPayment?.id}
      >
        {drawerPayment && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-4">
              <div className="flex items-center gap-2">
                <StatusBadge status={drawerPayment.status} />
                {drawerPayment.isSimulated && (
                  <span className="rounded bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
                    TEST SANDBOX
                  </span>
                )}
              </div>
              <Button asChild size="sm" variant="secondary">
                <Link href={`/dashboard/payments/${drawerPayment.id}`}>
                  Full timeline <ExternalLink className="h-3 w-3" />
                </Link>
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3.5">
              <div>
                <div className="text-[#64748B]">Payment Method</div>
                <div className="mt-0.5 font-medium text-[#172033]">
                  {formatPaymentMethod(drawerPayment.method)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Provider Reference</div>
                <div className="mt-0.5 truncate font-mono text-[#172033]">
                  {drawerPayment.providerPaymentId || "—"}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Platform Fee + GST</div>
                <div className="nyx-num mt-0.5 font-medium text-[#172033]">
                  {formatMoney(drawerPayment.feeMinor + drawerPayment.taxMinor, drawerPayment.currency)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Refunded</div>
                <div className="nyx-num mt-0.5 font-medium text-[#D97706]">
                  {formatMoney(drawerPayment.refundedMinor, drawerPayment.currency)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Order Receipt</div>
                <div className="mt-0.5 font-mono text-[#172033]">
                  {drawerPayment.order?.receipt || "—"}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Settlement</div>
                <div className="mt-0.5 font-mono text-[#172033]">
                  {drawerPayment.settlement?.utr || "Unsettled"}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1.5 font-semibold text-[#172033]">Customer</div>
              <div className="rounded-lg border border-[#E5E7EB] p-3">
                <div className="font-medium text-[#172033]">
                  {drawerPayment.customer?.name || "Guest checkout"}
                </div>
                <div className="text-[#64748B]">{drawerPayment.customer?.email || "—"}</div>
              </div>
            </div>

            {drawerPayment.failureReason && (
              <div className="rounded-lg border border-[#DC4545]/25 bg-[#FEF2F2] p-3 text-[#991B1B]">
                <strong>{drawerPayment.failureCode || "DECLINED"}:</strong>{" "}
                {drawerPayment.failureReason}
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-[#E5E7EB] pt-4">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleVerifyFromDrawer(drawerPayment.id)}
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Verify Status
              </Button>
              {drawerPayment.status === "AUTHORIZED" && (
                <Button
                  size="sm"
                  onClick={() => setCaptureConfirmId(drawerPayment.id)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Capture Payment
                </Button>
              )}
              {(drawerPayment.status === "CAPTURED" ||
                drawerPayment.status === "PARTIALLY_REFUNDED") && (
                <Button asChild size="sm" variant="secondary">
                  <Link href={`/dashboard/payments/${drawerPayment.id}`}>
                    <RotateCcw className="h-3.5 w-3.5" /> Issue Refund
                  </Link>
                </Button>
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Capture Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(captureConfirmId)}
        onOpenChange={(o) => !o && setCaptureConfirmId(null)}
        title="Capture Authorized Payment"
        description="Confirm capturing the authorized funds for this payment. Fees and settlement eligibility will be calculated immediately."
        confirmLabel="Capture Payment"
        variant="default"
        loading={submitting}
        onConfirm={handleConfirmCapture}
      />

      {/* Simulate Payment Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simulate Payment (Test Mode)</DialogTitle>
            <DialogDescription>
              Creates an order and executes a simulated payment via MockPaymentProvider.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSimulatePayment} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="simAmt">Amount (Major Units)</Label>
                <Input
                  id="simAmt"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="simMethod">Payment Method</Label>
                <Select
                  id="simMethod"
                  value={simMethod}
                  onChange={(e) => setSimMethod(e.target.value)}
                >
                  <option value="UPI">UPI</option>
                  <option value="CARD_CREDIT">Credit Card</option>
                  <option value="CARD_DEBIT">Debit Card</option>
                  <option value="NET_BANKING">Net Banking</option>
                  <option value="WALLET">Wallet</option>
                  <option value="INTERNATIONAL">International</option>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="simOutcome">Simulation Outcome</Label>
              <Select
                id="simOutcome"
                value={simOutcome}
                onChange={(e) =>
                  setSimOutcome(e.target.value as "captured" | "authorized" | "failed")
                }
              >
                <option value="captured">Captured (Instant Success)</option>
                <option value="authorized">Authorized (Two-Step Capture)</option>
                <option value="failed">Failed (Simulated Issuer Decline)</option>
              </Select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="simCustName">Customer Name</Label>
                <Input
                  id="simCustName"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="simCustEmail">Customer Email</Label>
                <Input
                  id="simCustEmail"
                  type="email"
                  value={custEmail}
                  onChange={(e) => setCustEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="simDesc">Description</Label>
              <Input
                id="simDesc"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Processing..." : "Run Simulation"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
