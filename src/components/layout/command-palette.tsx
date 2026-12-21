"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Search,
  CreditCard,
  Users,
  Link2,
  ShoppingBag,
  ArrowRight,
  Command,
} from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney } from "@/lib/money";

interface NavShortcut {
  href: string;
  label: string;
  group: string;
}

interface SearchResults {
  payments: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    method: string;
    customer: { name: string; email: string } | null;
  }>;
  customers: Array<{
    id: string;
    name: string;
    email: string;
    segment: string;
  }>;
  paymentLinks: Array<{
    id: string;
    title: string;
    shortCode: string;
    amountMinor: number;
    currency: string;
    status: string;
  }>;
  orders: Array<{
    id: string;
    receipt: string;
    amountMinor: number;
    currency: string;
    status: string;
  }>;
}

export function CommandPalette({
  open,
  onOpenChange,
  navItems,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: NavShortcut[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === "Escape" && open) {
        onOpenChange(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const { data, isFetching } = useQuery<SearchResults>({
    queryKey: ["global-search", debounced],
    queryFn: async () => {
      const res = await fetch(`/api/v1/search?q=${encodeURIComponent(debounced)}`);
      if (!res.ok) throw new Error("Search failed");
      return res.json();
    },
    enabled: open && debounced.length >= 2,
  });

  if (!open) return null;

  const qLower = query.trim().toLowerCase();
  const matchingNav = navItems
    .filter((n) => !qLower || n.label.toLowerCase().includes(qLower) || n.group.toLowerCase().includes(qLower))
    .slice(0, 6);

  function go(href: string) {
    onOpenChange(false);
    setQuery("");
    router.push(href);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <div
        className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />
      <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[#E5E7EB] px-4 py-3">
          <Search className="h-4 w-4 text-[#64748B]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search payments, customers, orders, links, or jump to page..."
            className="w-full bg-transparent text-sm text-[#172033] placeholder:text-[#94A3B8] focus:outline-none"
          />
          <kbd className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-1.5 py-0.5 font-mono text-[10px] text-[#64748B]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {debounced.length >= 2 && isFetching && (
            <div className="px-3 py-2 text-xs text-[#64748B]">Searching workspace ledger...</div>
          )}

          {data && data.payments.length > 0 && (
            <div className="mb-2">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Payments
              </div>
              {data.payments.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => go(`/dashboard/payments/${p.id}`)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#635BFF]" />
                    <div className="truncate">
                      <span className="font-mono font-medium text-[#172033]">
                        {p.id.slice(0, 14)}
                      </span>
                      <span className="ml-2 text-[#64748B]">
                        {p.customer?.name || "Guest"}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="nyx-num font-medium text-[#172033]">
                      {formatMoney(p.amountMinor, p.currency)}
                    </span>
                    <StatusBadge status={p.status} />
                  </div>
                </button>
              ))}
            </div>
          )}

          {data && data.customers.length > 0 && (
            <div className="mb-2">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Customers
              </div>
              {data.customers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => go(`/dashboard/customers/${c.id}`)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Users className="h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                    <div className="truncate">
                      <span className="font-medium text-[#172033]">{c.name}</span>
                      <span className="ml-2 text-[#64748B]">{c.email}</span>
                    </div>
                  </div>
                  <span className="text-[11px] text-[#64748B]">{c.segment}</span>
                </button>
              ))}
            </div>
          )}

          {data && data.paymentLinks.length > 0 && (
            <div className="mb-2">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Payment Links
              </div>
              {data.paymentLinks.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => go("/dashboard/payment-links")}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-[#635BFF]" />
                    <span className="truncate font-medium text-[#172033]">{l.title}</span>
                  </div>
                  <span className="nyx-num text-[#64748B]">
                    {formatMoney(l.amountMinor, l.currency)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {data && data.orders.length > 0 && (
            <div className="mb-2">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Orders
              </div>
              {data.orders.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => go("/dashboard/orders")}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                    <span className="font-mono text-[#172033]">{o.receipt}</span>
                  </div>
                  <span className="nyx-num text-[#64748B]">
                    {formatMoney(o.amountMinor, o.currency)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {matchingNav.length > 0 && (
            <div>
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Navigation
              </div>
              {matchingNav.map((item) => (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => go(item.href)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-[#172033] hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-2">
                    <ArrowRight className="h-3.5 w-3.5 text-[#64748B]" />
                    <span className="font-medium">{item.label}</span>
                  </div>
                  <span className="text-[11px] text-[#64748B]">{item.group}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#E5E7EB] bg-[#F7F8FA] px-4 py-2 text-[11px] text-[#64748B]">
          <span className="inline-flex items-center gap-1">
            <Command className="h-3 w-3" />K to toggle search
          </span>
          <span>Shortcuts: G+O Overview · G+T Transactions · G+C Customers</span>
        </div>
      </div>
    </div>
  );
}
