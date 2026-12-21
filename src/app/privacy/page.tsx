import React from "react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Legal &amp; Privacy
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Privacy Policy</h1>
        <p className="mt-2 text-xs text-[#64748B]">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569] sm:p-8">
          <section>
            <h2 className="text-sm font-semibold text-[#172033]">1. Information We Collect</h2>
            <p className="mt-2">
              NYX Finance collects account details (name, work email, organization profile), customer/invoice records entered or synced into your workspace, and read-only financial metadata imported from your authorized payment providers (Stripe, Razorpay) or CSV uploads. NYX never stores raw payment card numbers, CVVs, or banking PINs.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">2. Multi-Tenant Data Isolation</h2>
            <p className="mt-2">
              Financial transactions, reconciliation runs, API keys, expenses, and customer records are logically isolated per organization ID on PostgreSQL and gated by role-based server authorization checks.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">3. Mobile App Permissions &amp; Biometrics</h2>
            <p className="mt-2">
              The NYX Finance iOS and Android applications request permission only for capabilities you choose to use: Face ID / Fingerprint authentication (processed locally on-device by the OS and never transmitted to NYX servers), camera/photo access for receipt attachments, and optional push notifications (monetary figures are omitted from push notification text by default). Session tokens on mobile are stored in hardware-backed Expo SecureStore.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">4. Credential Protection &amp; Retention</h2>
            <p className="mt-2">
              Connected provider API credentials and webhook secrets are encrypted server-side with AES-256-GCM. You can disconnect an integration, revoke API keys, or deactivate mobile device sessions at any time.
            </p>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
