"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Search, Download, Users, ExternalLink } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";

interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  segment: string;
  transactionCount: number;
  totalSpentMinor: number;
  subscriptionCount: number;
  createdAt: string;
}

export default function CustomersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState("ALL");
  const [open, setOpen] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [newSegment, setNewSegment] = useState("Standard");
  const [busy, setBusy] = useState(false);

  const qs = new URLSearchParams({ search, segment }).toString();
  const { data, isLoading } = useQuery<{ customers: CustomerRow[] }>({
    queryKey: ["customers", qs],
    queryFn: async () => {
      const res = await fetch(`/api/v1/customers?${qs}`);
      if (!res.ok) throw new Error("Failed to load customers");
      return res.json();
    },
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, phone, segment: newSegment }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to add customer");
      toast.success("Customer created");
      setOpen(false);
      setName("");
      setEmail("");
      setPhone("");
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating customer");
    } finally {
      setBusy(false);
    }
  }

  const customers = data?.customers ?? [];

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Customers</h1>
          <p className="text-xs text-[#64748B]">
            Customer directory, segmentation, lifetime spend, and subscription profiles.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=customers">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          </Button>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add customer
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="grid gap-2.5 p-3.5 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer name, email, phone..."
              className="pl-9"
            />
          </div>
          <Select value={segment} onChange={(e) => setSegment(e.target.value)}>
            <option value="ALL">All segments</option>
            <option value="Enterprise">Enterprise</option>
            <option value="Growth">Growth</option>
            <option value="Startup">Startup</option>
            <option value="Standard">Standard</option>
          </Select>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : customers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No customers found"
          description="Add a customer or adjust your search and segment filters."
          action={<Button onClick={() => setOpen(true)}>Add customer</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Segment</th>
                  <th className="px-4 py-2.5">Transactions</th>
                  <th className="px-4 py-2.5">Total Spent</th>
                  <th className="px-4 py-2.5">Subscriptions</th>
                  <th className="px-4 py-2.5">Added</th>
                  <th className="px-4 py-2.5 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{c.name}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {c.email} {c.phone ? `· ${c.phone}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={c.segment === "Enterprise" ? "default" : "secondary"}>
                        {c.segment}
                      </Badge>
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#172033]">{c.transactionCount}</td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#16A36A]">
                      {formatMoney(c.totalSpentMinor, "INR")}
                    </td>
                    <td className="nyx-num px-4 py-2.5 text-[#64748B]">{c.subscriptionCount}</td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(c.createdAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        href={`/dashboard/customers/${c.id}`}
                        className="inline-flex items-center gap-1 font-medium text-[#635BFF] hover:underline"
                      >
                        View <ExternalLink className="h-3 w-3" />
                      </Link>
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
            <DialogTitle>Add Customer</DialogTitle>
            <DialogDescription>Create a CRM customer record in your workspace.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="cName">Full Name</Label>
              <Input id="cName" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cEmail">Email</Label>
              <Input id="cEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cPhone">Phone</Label>
                <Input id="cPhone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98..." />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cSeg">Segment</Label>
                <Select id="cSeg" value={newSegment} onChange={(e) => setNewSegment(e.target.value)}>
                  <option value="Enterprise">Enterprise</option>
                  <option value="Growth">Growth</option>
                  <option value="Startup">Startup</option>
                  <option value="Standard">Standard</option>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving..." : "Save Customer"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
