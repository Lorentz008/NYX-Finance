"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, ShoppingBag, Search, Ban } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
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

interface OrderRow {
  id: string;
  receipt: string;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  status: string;
  description: string | null;
  providerOrderId: string | null;
  createdAt: string;
  customer: { name: string; email: string } | null;
  payments: Array<{ id: string; status: string }>;
}

export default function OrdersPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<OrderRow | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [amountMajor, setAmountMajor] = useState("2500.00");
  const [description, setDescription] = useState("Enterprise API Package");
  const [busy, setBusy] = useState(false);

  const { data, isLoading } = useQuery<{ orders: OrderRow[] }>({
    queryKey: ["orders"],
    queryFn: async () => {
      const res = await fetch("/api/v1/orders");
      if (!res.ok) throw new Error("Failed to fetch orders");
      return res.json();
    },
  });

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const amountMinor = parseMajorToMinor(amountMajor);
      const res = await fetch("/api/v1/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `ord_${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor, description }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Order creation failed");
      toast.success(`Order ${json.order.receipt} created`);
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating order");
    } finally {
      setBusy(false);
    }
  }

  async function confirmCancelOrder() {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/orders/${cancelTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Cancel failed");
      toast.success(`Order ${cancelTarget.receipt} cancelled`);
      setCancelTarget(null);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error cancelling order");
    } finally {
      setBusy(false);
    }
  }

  const orders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.orders ?? []).filter((o) => {
      if (statusFilter !== "ALL" && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.receipt.toLowerCase().includes(q) ||
        (o.description || "").toLowerCase().includes(q) ||
        (o.customer?.name || "").toLowerCase().includes(q)
      );
    });
  }, [data?.orders, search, statusFilter]);

  return (
    <div className="space-y-5">
      <DemoBanner />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Orders</h1>
          <p className="text-xs text-[#64748B]">
            Server-side payment intents created prior to checkout initiation.
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Create order
        </Button>
      </div>

      <Card>
        <CardContent className="grid gap-2.5 p-3.5 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search receipt, description, or customer..."
              className="pl-9"
            />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All order statuses</option>
            <option value="CREATED">Created</option>
            <option value="ATTEMPTED">Attempted</option>
            <option value="PAID">Paid</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : orders.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="No orders match your filters"
          description="Create a new order or clear your search filter."
          action={<Button onClick={() => setOpen(true)}>Create order</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Receipt</th>
                  <th className="px-4 py-2.5">Customer &amp; Description</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Paid</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Payments</th>
                  <th className="px-4 py-2.5">Created</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-medium text-[#172033]">
                      {o.receipt}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">
                        {o.customer?.name || "Unassigned"}
                      </div>
                      <div className="text-[11px] text-[#64748B]">{o.description || "—"}</div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-medium text-[#172033]">
                      {formatMoney(o.amountMinor, o.currency)}
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-medium text-[#16A36A]">
                      {formatMoney(o.amountPaidMinor, o.currency)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-2.5">
                      {o.payments.length > 0 ? (
                        <Link
                          href={`/dashboard/payments/${o.payments[0]!.id}`}
                          className="font-medium text-[#635BFF] hover:underline"
                        >
                          {o.payments.length} payment(s)
                        </Link>
                      ) : (
                        <span className="text-[#64748B]">0</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">
                      {formatDate(o.createdAt, true)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {(o.status === "CREATED" || o.status === "ATTEMPTED") && (
                        <Button
                          size="sm"
                          variant="danger-outline"
                          onClick={() => setCancelTarget(o)}
                          title="Cancel order"
                        >
                          <Ban className="h-3 w-3" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Sandbox Order</DialogTitle>
            <DialogDescription>
              Creates an order via MockPaymentProvider with idempotency protection.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateOrder} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ordAmt">Amount (Major Units)</Label>
              <Input
                id="ordAmt"
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ordDesc">Description</Label>
              <Input
                id="ordDesc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create Order"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(o) => !o && setCancelTarget(null)}
        title="Cancel Order"
        description={`Cancel order ${cancelTarget?.receipt}? Unpaid orders marked CANCELLED cannot accept new payments.`}
        confirmLabel="Cancel Order"
        variant="danger"
        loading={busy}
        onConfirm={confirmCancelOrder}
      />
    </div>
  );
}
