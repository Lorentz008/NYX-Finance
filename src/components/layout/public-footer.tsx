import React from "react";
import Link from "next/link";
import { NyxLogo } from "@/components/brand/nyx-logo";

export function PublicFooter() {
  return (
    <footer className="border-t border-[#E5E7EB] bg-[#FFFFFF]">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-5">
          <div className="col-span-2">
            <NyxLogo />
            <p className="mt-3 max-w-xs text-sm text-[#64748B]">
              Your Business. Your Money. One Platform. Collect payments, manage finances, and reconcile every transaction globally.
            </p>
            <p className="mt-4 text-xs text-[#94A3B8]">
              NYX Finance is financial operations software and is not a bank, wallet, or money transmitter. Regulated payments run through authorized connected providers.
            </p>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#172033]">Platform</h4>
            <ul className="mt-3 space-y-2 text-sm text-[#64748B]">
              <li><Link href="/features" className="hover:text-[#172033]">Features</Link></li>
              <li><Link href="/providers" className="hover:text-[#172033]">Providers</Link></li>
              <li><Link href="/products/payment-gateway" className="hover:text-[#172033]">Payment Gateway</Link></li>
              <li><Link href="/products/payment-links" className="hover:text-[#172033]">Payment Links</Link></li>
              <li><Link href="/products/subscriptions" className="hover:text-[#172033]">Subscriptions</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#172033]">Developers</h4>
            <ul className="mt-3 space-y-2 text-sm text-[#64748B]">
              <li><Link href="/developers" className="hover:text-[#172033]">Developer Hub</Link></li>
              <li><Link href="/docs" className="hover:text-[#172033]">API Reference</Link></li>
              <li><Link href="/dashboard/api-keys" className="hover:text-[#172033]">API Keys</Link></li>
              <li><Link href="/dashboard/webhooks" className="hover:text-[#172033]">Webhooks</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#172033]">Company &amp; Trust</h4>
            <ul className="mt-3 space-y-2 text-sm text-[#64748B]">
              <li><Link href="/pricing" className="hover:text-[#172033]">Pricing</Link></li>
              <li><Link href="/security" className="hover:text-[#172033]">Security</Link></li>
              <li><Link href="/privacy" className="hover:text-[#172033]">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-[#172033]">Terms of Service</Link></li>
              <li><Link href="/cookies" className="hover:text-[#172033]">Cookie Policy</Link></li>
              <li><Link href="/refund" className="hover:text-[#172033]">Refund Policy</Link></li>
              <li><Link href="/dpa" className="hover:text-[#172033]">Data Processing</Link></li>
              <li><Link href="/support" className="hover:text-[#172033]">Support</Link></li>
              <li><Link href="/contact" className="hover:text-[#172033]">Contact Sales</Link></li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-[#E5E7EB] pt-6 text-xs text-[#64748B] sm:flex-row">
          <span>© {new Date().getFullYear()} NYX Finance. All rights reserved.</span>
          <span>Your Business. Your Money. One Platform.</span>
        </div>
      </div>
    </footer>
  );
}
