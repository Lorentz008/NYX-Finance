import React from "react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";

export const metadata = { title: "Cookie Policy — NYX Finance" };

export default function CookiePolicyPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Legal &amp; Privacy
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Cookie Policy</h1>
        <p className="mt-2 text-xs text-[#64748B]">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569] sm:p-8">
          <section>
            <h2 className="text-sm font-semibold text-[#172033]">1. What We Use Cookies For</h2>
            <p className="mt-2">
              NYX Finance keeps cookies to a minimum. We use strictly essential storage to keep you signed in and to remember your cookie choice, and we do not use advertising or cross-site tracking cookies.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">2. Essential Storage</h2>
            <p className="mt-2">
              <strong>nyx_session</strong> (or the NextAuth session cookie) — required to authenticate you and authorize API requests. Cannot be disabled without breaking sign-in.
              <br />
              <strong>nyx_cookie_consent</strong> — stores your Accept / Essential-only choice in your browser&rsquo;s local storage so we don&rsquo;t ask on every visit.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">3. Analytics</h2>
            <p className="mt-2">
              If analytics are enabled for your workspace, they measure aggregate product usage (pages visited, feature adoption) and are not used to identify you personally. Choosing &ldquo;Essential only&rdquo; opts out of non-essential analytics storage.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">4. Managing Your Choice</h2>
            <p className="mt-2">
              You can change your choice at any time by clearing site data for this domain in your browser, then reloading — the consent banner will reappear. Blocking essential cookies will prevent sign-in from working.
            </p>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-[#172033]">5. Questions</h2>
            <p className="mt-2">
              Operated by {process.env.NEXT_PUBLIC_LEGAL_ENTITY_NAME || "NYX Finance"}. Contact{" "}
              <a
                className="font-medium text-[#635BFF] underline"
                href={`mailto:${process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}`}
              >
                {process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@nyxfinance.app"}
              </a>{" "}
              with cookie questions. See also our{" "}
              <a className="font-medium text-[#635BFF] underline" href="/privacy">Privacy Policy</a>.
            </p>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
