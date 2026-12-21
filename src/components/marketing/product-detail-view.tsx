import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ProductSpec } from "@/lib/marketing-data";

export function ProductDetailView({ product }: { product: ProductSpec }) {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />

      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1 text-xs font-medium text-[#635BFF]">
            {product.eyebrow}
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#172033] sm:text-5xl">
            {product.headline}
          </h1>
          <p className="mt-4 text-base text-[#64748B]">{product.description}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/signup">
                Start building <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="secondary" size="lg">
              <Link href="/docs">Read API docs</Link>
            </Button>
          </div>
        </div>

        <div className="mt-10 grid divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-nyx sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
          {product.metrics.map((m) => (
            <div key={m.label} className="p-5">
              <div className="text-xs text-[#64748B]">{m.label}</div>
              <div className="mt-1 text-2xl font-semibold text-[#172033]">{m.value}</div>
            </div>
          ))}
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          <div className="grid gap-4 sm:grid-cols-2">
            {product.capabilities.map((cap) => (
              <Card key={cap.title}>
                <CardContent className="p-5">
                  <CheckCircle2 className="h-4 w-4 text-[#16A36A]" />
                  <h3 className="mt-3 text-sm font-semibold text-[#172033]">{cap.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{cap.detail}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0F172A] p-6 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                API Integration Preview
              </span>
              <span className="text-[11px] text-slate-400">REST / JSON</span>
            </div>
            <pre className="mt-4 overflow-x-auto rounded-lg bg-[#1E293B]/60 p-4 font-mono text-xs leading-relaxed text-slate-100">
              <code>{product.codeSnippet}</code>
            </pre>
            <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Includes server-side Zod validation, RBAC, and tenant isolation.</span>
            </div>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
