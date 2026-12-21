"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Search,
  Download,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  CreditCard,
} from "lucide-react";
import { formatDateInTimezone, formatMoney } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { SlideOverDrawer } from "@/components/ui/drawer";

interface UnifiedPaymentRow {
  id: string;
  provider: string;
  sourceType: string;
  externalTransactionId: string;
  externalPaymentId: string | null;
  externalOrderId: string | null;
  paymentMethod: string;
  grossAmountMinor: number;
  feeMinor: number;
  taxMinor: number;
  netAmountMinor: number;
  currency: string;
  status: string;
  reconciliationStatus: string;
  transactionDate: string;
  isSimulated: boolean;
  customer: { id: string; name: string; email: string } | null;
  paymentLink: { id: string; shortCode: string; title: string } | null;
  qrCode: { id: string; title: string; qrType: string } | null;
  invoice: { id: string; invoiceNumber: string } | null;
  providerConnection: { id: string; displayName: string; mode: string } | null;
}

interface UnifiedResponse {
  transactions: UnifiedPaymentRow[];
  facets: { providers: string[]; currencies: string[] };
  pagination: { page: number; limit: number; total: number; totalPages: number };
  timezone: string;
}

interface UnifiedDetailResponse {
  transaction: UnifiedPaymentRow & {
    rawData?: unknown;
    reconciliationMatches?: Array<{
      id: string;
      matchStatus: string;
      matchStage: string;
      matchReason: string;
    }>;
  };
  timezone: string;
}

export function UnifiedPaymentsInbox() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("all");
  const [method, setMethod] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [currency, setCurrency] = useState("ALL");
  const [range, setRange] = useState("all");
  const [sortBy, setSortBy] = useState("transactionDate");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: "25",
    sortBy,
    sortDir,
    range,
  });
  if (search.trim()) queryParams.set("search", search.trim());
  if (provider !== "all") queryParams.set("provider", provider);
  if (method !== "ALL") queryParams.set("method", method);
  if (status !== "ALL") queryParams.set("status", status);
  if (currency !== "ALL") queryParams.set("currency", currency);

  const { data, isLoading, isFetching } = useQuery<UnifiedResponse>({
    queryKey: ["unified-payments", queryParams.toString()],
    queryFn: async () => {
      const res = await fetch(`/api/v1/payments/unified?${queryParams.toString()}`);
      if (!res.ok) throw new Error("Failed to load unified payments");
      return res.json();
    },
  });

  const { data: detailData } = useQuery<UnifiedDetailResponse>({
    queryKey: ["unified-payment-detail", selectedId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/payments/unified/${selectedId}`);
      if (!res.ok) throw new Error("Failed to load payment details");
      return res.json();
    },
    enabled: Boolean(selectedId),
  });

  const transactions = data?.transactions ?? [];
  const pagination = data?.pagination ?? { page: 1, limit: 25, total: 0, totalPages: 1 };
  const tz = data?.timezone || "UTC";

  function toggleSort(col: string) {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("desc");
    }
    setPage(1);
  }

  function handleExportCsv() {
    window.location.href = `/api/v1/payments/unified/export?${queryParams.toString()}`;
    toast.success("Downloading All Payments CSV");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">All Payments</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Unified, deduplicated ledger across Razorpay, Stripe, CSV imports, QR codes, Payment Links, and Sandbox transactions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["unified-payments"] })}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExportCsv}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV
          </Button>
          <Link href="/dashboard/transactions">
            <Button size="sm">Gateway Lifecycle Tools</Button>
          </Link>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-2">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search ID, provider ref, customer..."
                className="pl-8 text-xs"
              />
            </div>

            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 text-xs"
            >
              <option value="all">All Providers</option>
              {Array.from(
                new Set(["razorpay", "stripe", "csv", "mock", ...(data?.facets.providers ?? [])])
              ).map((p) => (
                <option key={p} value={p}>
                  {p.toUpperCase()}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUCCESSFUL">Successful</option>
              <option value="PENDING">Pending</option>
              <option value="PROCESSING">Processing</option>
              <option value="FAILED">Failed</option>
              <option value="REFUNDED">Refunded</option>
              <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
              <option value="CANCELLED">Cancelled</option>
            </select>

            <select
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 text-xs"
            >
              <option value="ALL">All Currencies</option>
              {(data?.facets.currencies ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={range}
              onChange={(e) => {
                setRange(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 text-xs"
            >
              <option value="all">All Dates</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
            <span>Method filter:</span>
            {["ALL", "UPI", "CARD", "CARD_CREDIT", "CARD_DEBIT", "NET_BANKING", "WALLET"].map(
              (m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMethod(m);
                    setPage(1);
                  }}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    method === m
                      ? "bg-[#635BFF]/10 text-[#635BFF]"
                      : "bg-[#F1F3F6] text-[#475569] hover:text-[#172033]"
                  }`}
                >
                  {m === "ALL" ? "All" : m.replace("_", " ")}
                </button>
              )
            )}
          </div>
        </CardContent>
      </Card>

      {/* Unified Table */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Transaction / Provider</th>
                <th className="px-4 py-3">Customer</th>
                <th
                  className="cursor-pointer px-4 py-3 hover:text-[#172033]"
                  onClick={() => toggleSort("grossAmountMinor")}
                >
                  Gross / Fees / Net
                </th>
                <th className="px-4 py-3">Method &amp; Source</th>
                <th className="px-4 py-3">Status &amp; Recon</th>
                <th
                  className="cursor-pointer px-4 py-3 hover:text-[#172033]"
                  onClick={() => toggleSort("transactionDate")}
                >
                  Date ({tz})
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] bg-[#FFFFFF]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-[#64748B]">
                    Loading payments...
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <CreditCard className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
                    <div className="font-medium text-[#172033]">No payments match these filters</div>
                    <div className="mt-1 text-[#64748B]">
                      Connect Razorpay or Stripe, generate a Payment Link / QR Code, or clear active filters.
                    </div>
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => (
                  <tr
                    key={tx.id}
                    onClick={() => setSelectedId(tx.id)}
                    className="cursor-pointer transition-colors hover:bg-[#F7F8FA]"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#172033]">
                        <span>{tx.externalTransactionId}</span>
                        {tx.isSimulated && (
                          <span className="rounded bg-[#FFFBEB] px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#B45309]">
                            TEST
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">
                        {tx.provider.toUpperCase()} · {tx.sourceType.replace("_", " ")}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {tx.customer ? (
                        <div>
                          <div className="font-medium text-[#172033]">{tx.customer.name}</div>
                          <div className="text-[11px] text-[#64748B]">{tx.customer.email}</div>
                        </div>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#172033]">
                        {formatMoney(tx.grossAmountMinor, tx.currency)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Fee {formatMoney(tx.feeMinor, tx.currency)} · Net{" "}
                        {formatMoney(tx.netAmountMinor, tx.currency)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">
                        {tx.paymentMethod.replace("_", " ")}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {tx.invoice
                          ? `Inv ${tx.invoice.invoiceNumber}`
                          : tx.paymentLink
                            ? `Link ${tx.paymentLink.shortCode}`
                            : tx.qrCode
                              ? `QR ${tx.qrCode.title}`
                              : "Direct"}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge status={tx.status} />
                        <StatusBadge status={tx.reconciliationStatus} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">
                      {formatDateInTimezone(tx.transactionDate, tz)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-[#E5E7EB] px-4 py-3 text-xs text-[#64748B]">
          <span>
            Showing page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      {/* Transaction Detail Drawer */}
      <SlideOverDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title="Unified Payment Details"
      >
        {!detailData?.transaction ? (
          <div className="py-8 text-center text-xs text-[#64748B]">Loading details...</div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
              <div className="text-[11px] uppercase tracking-wider text-[#64748B]">
                Gross Amount ({detailData.transaction.currency})
              </div>
              <div className="mt-1 text-2xl font-bold text-[#172033]">
                {formatMoney(
                  detailData.transaction.grossAmountMinor,
                  detailData.transaction.currency
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <StatusBadge status={detailData.transaction.status} />
                <StatusBadge status={detailData.transaction.reconciliationStatus} />
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[#E5E7EB] p-3.5">
              <div className="flex justify-between">
                <span className="text-[#64748B]">NYX ID</span>
                <span className="font-mono text-[#172033]">{detailData.transaction.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Provider</span>
                <span className="font-semibold uppercase text-[#172033]">
                  {detailData.transaction.provider}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Provider Reference</span>
                <span className="font-mono text-[#172033]">
                  {detailData.transaction.externalTransactionId}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Fees / Tax</span>
                <span className="text-[#172033]">
                  {formatMoney(
                    detailData.transaction.feeMinor,
                    detailData.transaction.currency
                  )}{" "}
                  /{" "}
                  {formatMoney(
                    detailData.transaction.taxMinor,
                    detailData.transaction.currency
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-[#E5E7EB] pt-2 font-semibold">
                <span className="text-[#172033]">Net Amount</span>
                <span className="text-[#172033]">
                  {formatMoney(
                    detailData.transaction.netAmountMinor,
                    detailData.transaction.currency
                  )}
                </span>
              </div>
            </div>

            {detailData.transaction.externalPaymentId &&
              detailData.transaction.sourceType === "GATEWAY_SANDBOX" && (
                <Link
                  href={`/dashboard/payments/${detailData.transaction.externalPaymentId}`}
                  className="inline-flex items-center gap-1.5 font-medium text-[#635BFF] hover:underline"
                >
                  Open Sandbox Gateway Payment Lifecycle <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}

            {detailData.transaction.rawData !== undefined && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Redacted Provider Payload
                </div>
                <pre className="max-h-64 overflow-auto rounded-xl border border-[#E5E7EB] bg-[#0F172A] p-3 font-mono text-[11px] text-[#E2E8F0]">
                  {JSON.stringify(detailData.transaction.rawData, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
