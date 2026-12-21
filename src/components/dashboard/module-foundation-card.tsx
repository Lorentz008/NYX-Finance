"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Plug, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface IntegrationSummary {
  connections: Array<{
    id: string;
    provider: string;
    displayName: string;
    connectionStatus: string;
    mode: string;
  }>;
}

export function ModuleFoundationView({
  title,
  description,
  phaseLabel,
  requirements,
  primaryAction,
  secondaryAction,
}: {
  title: string;
  description: string;
  phaseLabel: string;
  requirements: string[];
  primaryAction: { href: string; label: string };
  secondaryAction?: { href: string; label: string };
}) {
  const { data } = useQuery<IntegrationSummary>({
    queryKey: ["integrations"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations");
      if (!res.ok) return { connections: [] };
      return res.json();
    },
  });

  const connections = data?.connections ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-md border border-[#635BFF]/25 bg-[#635BFF]/5 px-2 py-0.5 text-[11px] font-semibold text-[#635BFF]">
            {phaseLabel}
          </div>
          <h1 className="mt-2 text-xl font-semibold text-[#172033]">{title}</h1>
          <p className="mt-1 text-xs text-[#64748B]">{description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {secondaryAction && (
            <Link href={secondaryAction.href}>
              <Button variant="secondary" size="sm">
                {secondaryAction.label}
              </Button>
            </Link>
          )}
          <Link href={primaryAction.href}>
            <Button size="sm">
              {primaryAction.label} <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Workspace Readiness &amp; Connected Providers</CardTitle>
            <CardDescription>
              Real-time status from your organization&apos;s ProviderConnection records.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {connections.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E7EB] p-4 text-xs text-[#64748B]">
                No providers configured yet. Connect Razorpay, Stripe, or CSV in{" "}
                <Link href="/dashboard/integrations" className="font-medium text-[#635BFF] hover:underline">
                  Integrations
                </Link>{" "}
                to activate live collection and ingestion for this module.
              </div>
            ) : (
              connections.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-lg border border-[#E5E7EB] px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Plug className="h-3.5 w-3.5 text-[#635BFF]" />
                    <span className="font-medium text-[#172033]">{c.displayName}</span>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {c.provider} · {c.mode} · {c.connectionStatus}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Schema &amp; Backend Controls Active</CardTitle>
            <CardDescription>
              Database tables, tenant isolation, and integer minor-unit rules provisioned in Phase 1.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {requirements.map((req) => (
              <div key={req} className="flex items-start gap-2 text-xs text-[#475569]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A36A]" />
                <span>{req}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
