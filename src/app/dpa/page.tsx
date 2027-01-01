import React from "react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export const metadata = { title: "Data Processing Addendum — NYX Finance" };

export default function DpaPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Legal &amp; Privacy
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Data Processing Addendum</h1>
        <p className="mt-2 text-xs text-[#64748B]">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569] sm:p-8">
          <section>
            <h2 className="text-sm font-semibold text-[#172033]">1. Roles</h2>
            <p className="mt-2">
              For data you upload or sync into your NYX Finance workspace (customer records, invoices, transactions), you are the data controller and {process.env.NEXT_PUBLIC_LEGAL_ENTITY_NAME || "NYX Finance"} is the data processor. For account, billing, and security data about your own organization, NYX Finance is the controller.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">2. Processing Scope</h2>
            <p className="mt-2">
              We process data solely to provide the service: storing workspace records, reconciling transactions you import or connect, sending transactional email you trigger (invoice delivery, receipts, alerts), and producing reports and exports you request. We do not sell personal data or use it for advertising.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">3. Sub-processors</h2>
            <p className="mt-2">
              Infrastructure and service providers that may process data on our behalf include: cloud hosting (database and application compute), transactional email delivery (Resend), payment gateways you explicitly connect (Stripe, Razorpay, UPI rails), and error monitoring when enabled. The current sub-processor list is available on request. We notify customers of material changes by email or in-app notice.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">4. Security Measures</h2>
            <p className="mt-2">
              Encryption in transit (TLS) and at rest; AES-256-GCM encryption of provider credentials; role-based access control with per-organization isolation; audit logging of sensitive workspace actions; rate limiting and input validation on API routes; tenant-scoped authorization enforced server-side on every API route.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">5. International Transfers</h2>
            <p className="mt-2">
              Data is hosted in the region configured for your deployment (default: Mumbai, ap-south-1 / bom1). Where data transfers outside your jurisdiction are required, we rely on appropriate safeguards such as Standard Contractual Clauses or equivalent adequacy mechanisms.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">6. Data Subject Requests &amp; Deletion</h2>
            <p className="mt-2">
              Owners can export a full JSON archive of organization records (<code>/api/organizations/export</code>) or permanently delete the workspace (<code>DELETE /api/organizations</code>). Deletion removes workspace records within 30 days, subject to legal retention duties (billing records, statutory GST retention).
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">7. Breach Notification</h2>
            <p className="mt-2">
              We will notify affected workspace Owners without undue delay after confirming a personal data breach, including the categories of data affected and remediation steps, consistent with applicable law.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">8. Contact</h2>
            <p className="mt-2">
              For DPA execution, sub-processor list, or transfer mechanism documentation, contact{" "}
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
