"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { Menu, X, ChevronDown, ArrowRight } from "lucide-react";
import { NyxLogo } from "@/components/brand/nyx-logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const PRODUCT_LINKS = [
  { href: "/products/payment-gateway", label: "Payment Gateway", desc: "Unified UPI, cards, net banking & global checkout" },
  { href: "/products/payment-links", label: "Payment Links", desc: "Zero-code shareable checkout pages" },
  { href: "/products/subscriptions", label: "Subscriptions", desc: "Recurring plans, billing cycles & mandates" },
  { href: "/products/payouts", label: "Payouts", desc: "Automated vendor & beneficiary disbursements" },
  { href: "/products/marketplace", label: "Marketplace", desc: "Multi-tenant split ledgers & settlements" },
];

export function PublicNavbar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-[#FFFFFF]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-8">
          <Link href="/" aria-label="NYX Home">
            <NyxLogo />
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            <div
              className="relative"
              onMouseEnter={() => setProductsOpen(true)}
              onMouseLeave={() => setProductsOpen(false)}
            >
              <Link
                href="/products"
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm transition-colors",
                  pathname.startsWith("/products")
                    ? "font-medium text-[#172033]"
                    : "text-[#64748B] hover:text-[#172033]"
                )}
              >
                Products <ChevronDown className="h-3.5 w-3.5" />
              </Link>
              {productsOpen && (
                <div className="absolute left-0 top-full w-80 pt-1.5">
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-2 shadow-lg">
                    {PRODUCT_LINKS.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="block rounded-lg px-3 py-2.5 transition-colors hover:bg-[#F7F8FA]"
                      >
                        <div className="text-sm font-medium text-[#172033]">{item.label}</div>
                        <div className="text-xs text-[#64748B]">{item.desc}</div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {[
              { href: "/features", label: "Features" },
              { href: "/providers", label: "Providers" },
              { href: "/pricing", label: "Pricing" },
              { href: "/developers", label: "Developers" },
              { href: "/security", label: "Security" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "rounded-lg px-3 py-2 text-sm transition-colors",
                  pathname === item.href
                    ? "font-medium text-[#172033]"
                    : "text-[#64748B] hover:text-[#172033]"
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="hidden items-center gap-2.5 md:flex">
          {session?.user ? (
            <Button asChild size="sm">
              <Link href="/dashboard/overview">
                Open dashboard <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" size="sm">
                <Link href="/login">Log in</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/signup">
                  Start building <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </>
          )}
        </div>

        <button
          type="button"
          className="rounded-lg border border-[#E5E7EB] p-2 text-[#64748B] hover:text-[#172033] md:hidden"
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label="Toggle Menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E5E7EB] bg-[#FFFFFF] px-4 py-4 md:hidden">
          <div className="flex flex-col gap-1.5">
            <Link href="/products" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm font-medium text-[#172033] hover:bg-[#F7F8FA]">
              Products Overview
            </Link>
            {PRODUCT_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-5 py-1.5 text-xs text-[#64748B] hover:text-[#172033]"
              >
                {item.label}
              </Link>
            ))}
            <Link href="/features" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm text-[#172033] hover:bg-[#F7F8FA]">
              Features
            </Link>
            <Link href="/providers" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm text-[#172033] hover:bg-[#F7F8FA]">
              Providers
            </Link>
            <Link href="/pricing" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm text-[#172033] hover:bg-[#F7F8FA]">
              Pricing
            </Link>
            <Link href="/developers" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm text-[#172033] hover:bg-[#F7F8FA]">
              Developers
            </Link>
            <Link href="/security" onClick={() => setMobileOpen(false)} className="rounded-lg px-3 py-2 text-sm text-[#172033] hover:bg-[#F7F8FA]">
              Security
            </Link>
            <div className="mt-2 flex gap-2 border-t border-[#E5E7EB] pt-3">
              <Button asChild variant="secondary" className="flex-1">
                <Link href="/login" onClick={() => setMobileOpen(false)}>Log in</Link>
              </Button>
              <Button asChild className="flex-1">
                <Link href="/signup" onClick={() => setMobileOpen(false)}>Start building</Link>
              </Button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
