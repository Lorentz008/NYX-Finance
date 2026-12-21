import React from "react";
import Link from "next/link";
import { Lock, Shield, KeyRound, FileCheck2, ArrowRight } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const CONTROLS = [
  {
    icon: Lock,
    title: "Authenticated AES-256-GCM Credential Vault",
    desc: "Per-organization provider API secrets and webhook signing secrets are encrypted server-side using AES-256-GCM with versioned key IDs and zero plaintext secret responses.",
  },
  {
    icon: KeyRound,
    title: "Strict Multi-Tenant Isolation & RBAC",
    desc: "Every API endpoint resolves organization membership from verified HTTP-only NextAuth sessions, rotating mobile JWT sessions stored in Expo SecureStore, or SHA-256 hashed API keys.",
  },
  {
    icon: Shield,
    title: "Zero Sensitive Cardholder Data Storage",
    desc: "NYX never collects or stores raw card numbers, CVVs, UPI PINs, or banking passwords. Checkout sessions delegate payment capture to authorized provider-hosted pages.",
  },
  {
    icon: FileCheck2,
    title: "Verified Webhooks & Tamper-Evident Audit Logs",
    desc: "Incoming Razorpay and Stripe webhooks require timing-safe HMAC-SHA256 verification and idempotency deduplication before changing payment states.",
  },
];

export default function SecurityPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
          Security Architecture
        </span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Engineered for financial data protection.
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#64748B]">
          NYX Finance is built with tenant isolation, server-side authorization, encrypted provider credentials, and privacy-first push notifications. We only describe controls verified in our architecture — never unverified third-party certifications.
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          {CONTROLS.map((c) => (
            <Card key={c.title}>
              <CardContent className="p-6">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] text-[#635BFF]">
                  <c.icon className="h-4 w-4" />
                </div>
                <h2 className="mt-4 text-sm font-semibold text-[#172033]">{c.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{c.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-10 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-xs leading-relaxed text-[#475569]">
          <h2 className="text-sm font-semibold text-[#172033]">
            Privacy-Preserving Mobile Notifications
          </h2>
          <p className="mt-2">
            Lock-screen push alerts sent to registered iOS and Android devices automatically scrub numeric monetary amounts and currency totals (`[amount hidden]`) so sensitive business balances are only visible inside an authenticated or biometrically unlocked session.
          </p>
          <div className="mt-4 flex gap-3">
            <Button asChild size="sm" variant="secondary">
              <Link href="/privacy">
                Privacy Policy <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button asChild size="sm" variant="secondary">
              <Link href="/contact">Report a security issue</Link>
            </Button>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
