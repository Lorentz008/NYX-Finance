import React from "react";
import Link from "next/link";
import { ShieldCheck, Cpu, Layers } from "lucide-react";
import { PublicNavbar } from "@/components/layout/public-navbar";
import { PublicFooter } from "@/components/layout/public-footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033]">
      <PublicNavbar />
      <main className="mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#635BFF]">About NYX</span>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Payments. Simplified.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-[#64748B]">
          NYX is designed as a modern financial operating system for businesses—bringing payment acceptance, payment links, recurring subscriptions, automated payouts, settlement tracking, and real-time analytics into a unified, developer-friendly architecture.
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {[
            {
              icon: Cpu,
              title: "Precision Engineering",
              desc: "All monetary values are represented in integer minor units with atomic database transactions and strict Zod validation.",
            },
            {
              icon: Layers,
              title: "Multi-Tenant Isolation",
              desc: "Organizations operate in isolated tenant boundaries with 5-tier RBAC and immutable audit logs.",
            },
            {
              icon: ShieldCheck,
              title: "Honest Security Posture",
              desc: "NYX ships with MockPaymentProvider for safe development. Live regulated processing requires authorized PSP integration.",
            },
          ].map((item) => (
            <Card key={item.title}>
              <CardContent className="p-5">
                <item.icon className="h-5 w-5 text-[#635BFF]" />
                <h2 className="mt-3.5 text-sm font-semibold text-[#172033]">{item.title}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="mt-10 flex gap-3">
          <Button asChild>
            <Link href="/signup">Create Workspace</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/contact">Get in Touch</Link>
          </Button>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
