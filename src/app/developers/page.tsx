import React from "react";
import Link from "next/link";
import { Terminal, KeyRound, Webhook, ShieldCheck, ArrowRight, Code2 } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function DevelopersPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">
            NYX for Developers
          </span>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-5xl">
            Built for engineers who demand deterministic APIs.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-[#64748B]">
            Integrate orders, payments, refunds, and webhooks with strict schema validation, SHA-256 idempotency keys, and signed HMAC-SHA256 webhook verification.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/docs">
                Read API documentation <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="secondary" size="lg">
              <Link href="/dashboard/developers">Open Developer Portal</Link>
            </Button>
          </div>
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: KeyRound,
              title: "Scoped API Keys",
              desc: "Separate TEST and LIVE key prefixes, hashed at rest using SHA-256 and revocable in one click.",
            },
            {
              icon: Webhook,
              title: "Signed Webhooks",
              desc: "Every event includes an X-Nyx-Signature header signed with timestamp + HMAC-SHA256.",
            },
            {
              icon: ShieldCheck,
              title: "Idempotency-Key",
              desc: "Safely retry POST requests without duplicating charges, refunds, or payouts.",
            },
            {
              icon: Code2,
              title: "Provider Adapter",
              desc: "Develop against MockPaymentProvider and plug in authorized live PSPs via clean interfaces.",
            },
          ].map((f) => (
            <Card key={f.title}>
              <CardContent className="p-5">
                <f.icon className="h-5 w-5 text-[#635BFF]" />
                <h3 className="mt-3.5 text-sm font-semibold text-[#172033]">{f.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{f.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-10 rounded-xl border border-slate-800 bg-[#0F172A] p-6 text-slate-100">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
            <Terminal className="h-4 w-4" /> Quickstart Endpoints
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {[
              { method: "POST", path: "/api/v1/orders", desc: "Create an order in minor units" },
              { method: "POST", path: "/api/v1/payments", desc: "Initiate or simulate a payment" },
              { method: "POST", path: "/api/v1/payments/:id/capture", desc: "Capture an authorized payment" },
              { method: "POST", path: "/api/v1/refunds", desc: "Issue full or partial refund" },
            ].map((ep) => (
              <div
                key={ep.path}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#1E293B]/60 px-4 py-3 text-xs"
              >
                <div>
                  <span className="mr-2 rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">
                    {ep.method}
                  </span>
                  <span className="font-mono text-white">{ep.path}</span>
                </div>
                <span className="text-slate-400">{ep.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
