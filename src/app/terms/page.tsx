import React from "react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Legal
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Terms of Service</h1>
        <p className="mt-2 text-xs text-[#64748B]">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569] sm:p-8">
          <section>
            <h2 className="text-sm font-semibold text-[#172033]">1. Nature of the Service</h2>
            <p className="mt-2">
              NYX Finance provides B2B SaaS software for payment visibility, invoice tracking, expense logging, and settlement reconciliation. NYX Finance is not a bank, wallet, merchant of record, payment processor, or money transmitter, and does not hold or transmit customer funds.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">2. Third-Party Payment Providers</h2>
            <p className="mt-2">
              All live payment collections, QR codes, refunds, and payouts are executed solely by your connected, authorized third-party payment service providers (such as Stripe or Razorpay) subject to their merchant agreements, KYC requirements, and fee schedules. Sandbox (TEST) mode transactions are strictly simulated and carry no monetary value.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">3. Financial &amp; Tax Reporting Accuracy</h2>
            <p className="mt-2">
              Reconciliation outputs, invoice tax fields, and estimated operating profit figures rely on records imported from your providers and manual/CSV entries. You remain responsible for statutory accounting, tax filings, and bank statement verification with your qualified advisors.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">4. Subscriptions &amp; Workspace Governance</h2>
            <p className="mt-2">
              Workspace owners are responsible for managing team roles, revoking unused API keys, protecting encrypted provider credentials, and complying with usage limits associated with their selected subscription tier.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">5. Operator &amp; Support Contact</h2>
            <p className="mt-2">
              These Terms govern use of services operated by {process.env.NEXT_PUBLIC_LEGAL_ENTITY_NAME || "NYX Finance"}. Legal notices and support inquiries may be sent to{" "}
              <a
                className="font-medium text-[#635BFF] underline"
                href={`mailto:${process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}`}
              >
                {process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}
              </a>
              .
            </p>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
