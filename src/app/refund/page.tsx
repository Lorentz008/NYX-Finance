import React from "react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export const metadata = { title: "Refund & Cancellation Policy — NYX Finance" };

export default function RefundPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Legal &amp; Billing
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Refund &amp; Cancellation Policy</h1>
        <p className="mt-2 text-xs text-[#64748B]">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569] sm:p-8">
          <section>
            <h2 className="text-sm font-semibold text-[#172033]">1. Subscription Cancellation</h2>
            <p className="mt-2">
              You can cancel a paid NYX Finance subscription at any time from Workspace Settings → Billing. Cancellation stops future renewals; access continues until the end of the already-paid billing period. We do not prorate partial periods.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">2. Refunds on Subscription Fees</h2>
            <p className="mt-2">
              Annual plans may be refunded in full within 14 days of the initial purchase if the workspace has not processed live payment volume. Monthly plans and renewals are non-refundable. Refunds, if approved, are returned to the original payment method via the payment provider (Stripe or Razorpay) within 5–10 business days.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">3. Transaction &amp; Gateway Fees</h2>
            <p className="mt-2">
              Payment processing fees charged by underlying providers (Stripe, Razorpay, UPI rails, card networks) are not controlled by NYX Finance and are never refundable by us. Where a payment fails or is reversed by the provider, NYX does not charge platform fees on that transaction.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">4. Disputes</h2>
            <p className="mt-2">
              If you believe you were charged in error, contact{" "}
              <a
                className="font-medium text-[#635BFF] underline"
                href={`mailto:${process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}`}
              >
                {process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}
              </a>{" "}
              within 30 days of the charge with your invoice number. We investigate and respond within 3 business days. Chargebacks filed without contacting us first may result in workspace suspension.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">5. GST &amp; Invoices</h2>
            <p className="mt-2">
              GST-compliant invoices are generated for all subscription charges and are available under Workspace Settings → Billing. Approved refunds generate a corresponding credit note.
            </p>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
