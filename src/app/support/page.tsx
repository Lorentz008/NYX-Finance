import Link from "next/link";
import { LifeBuoy, Mail, BookOpen, Activity } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export const metadata = { title: "Support — NYX Finance" };

const FAQ: Array<{ q: string; a: string }> = [
  {
    q: "How do I get an API key?",
    a: "Sign up, complete onboarding, then go to Dashboard → API Keys. Test keys start with nyx_test_ and live keys with nyx_live_. Keep live keys secret and rotate them immediately if exposed.",
  },
  {
    q: "Why did my payment fail or stay pending?",
    a: "Check Dashboard → Payments for the failure reason from the gateway. Common causes: insufficient funds, 3DS not completed, or an expired authorization. Webhook events (payment.failed) carry the same reason code.",
  },
  {
    q: "How do webhooks work and how do I verify them?",
    a: "NYX sends signed events to your endpoint with an X-Nyx-Signature header (t=<unix_ts>,v1=<hmac_sha256>). Verify with HMAC-SHA256 over `${t}.${rawBody}` using your webhook secret and a constant-time comparison before acting on the payload. See the API Reference for a code sample.",
  },
  {
    q: "When do payouts settle?",
    a: "Settlement timing depends on your connected gateway and plan (typically T+2 for domestic INR, longer for international). Dashboard → Settlements shows schedule and status.",
  },
  {
    q: "How do I cancel or change my plan?",
    a: "Dashboard → Billing → Change plan. Cancellations take effect at the end of the billing period; see the Refund Policy for eligibility.",
  },
  {
    q: "I was charged but didn't receive a receipt.",
    a: "Receipts are emailed on successful payment. Check spam, then Dashboard → Billing → Invoices. If it is missing there too, contact support with the transaction reference.",
  },
  {
    q: "How do I enable two-factor authentication?",
    a: "Dashboard → Settings → Two-Factor Authentication. Scan the QR with any TOTP authenticator app and store your backup codes somewhere safe.",
  },
  {
    q: "Can I export or delete my organization's data?",
    a: "Yes. Dashboard → Settings → Data Governance lets you export a JSON snapshot or request deletion (30-day window). See the Data Processing page for details.",
  },
];

export default function SupportPage() {
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyx.finance";
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          <LifeBuoy className="h-4 w-4" /> Help &amp; Support
        </div>
        <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">How can we help?</h1>
        <p className="mt-2 max-w-xl text-sm text-[#64748B]">
          Answers to common questions, plus the fastest way to reach a human.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <a href={`mailto:${supportEmail}`} className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 transition-colors hover:border-[#635BFF]">
            <Mail className="h-5 w-5 text-[#635BFF]" />
            <p className="mt-2 text-xs font-semibold">Email support</p>
            <p className="mt-0.5 break-all text-[11px] text-[#64748B]">{supportEmail}</p>
          </a>
          <Link href="/docs" className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 transition-colors hover:border-[#635BFF]">
            <BookOpen className="h-5 w-5 text-[#635BFF]" />
            <p className="mt-2 text-xs font-semibold">API Reference &amp; Docs</p>
            <p className="mt-0.5 text-[11px] text-[#64748B]">Integration guides, error codes, webhook verification</p>
          </Link>
          <Link href="/contact" className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 transition-colors hover:border-[#635BFF]">
            <Activity className="h-5 w-5 text-[#635BFF]" />
            <p className="mt-2 text-xs font-semibold">System status &amp; sales</p>
            <p className="mt-0.5 text-[11px] text-[#64748B]">Report an issue or talk to our team</p>
          </Link>
        </div>

        <h2 className="mt-12 text-sm font-semibold uppercase tracking-wider text-[#172033]">Frequently asked questions</h2>
        <div className="mt-3 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]">
          {FAQ.map((item) => (
            <details key={item.q} className="group p-4">
              <summary className="cursor-pointer select-none text-xs font-semibold text-[#172033] marker:text-[#635BFF]">
                {item.q}
              </summary>
              <p className="mt-2 text-xs leading-relaxed text-[#475569]">{item.a}</p>
            </details>
          ))}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
