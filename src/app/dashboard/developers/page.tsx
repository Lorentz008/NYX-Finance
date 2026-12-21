"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Webhook, Terminal, BookOpen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DemoBanner } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/utils";

interface DevLogsResponse {
  requestLogs: Array<{
    id: string;
    method: string;
    path: string;
    statusCode: number;
    latencyMs: number;
    idempotencyKey: string | null;
    createdAt: string;
    apiKey: { name: string; keyPrefix: string; mode: string } | null;
  }>;
  webhookEvents: Array<{
    id: string;
    eventType: string;
    deliveryStatus: string;
    httpStatus: number | null;
    createdAt: string;
    webhook: { url: string };
  }>;
}

export default function DeveloperHubPage() {
  const { data, isLoading } = useQuery<DevLogsResponse>({
    queryKey: ["developer-logs"],
    queryFn: async () => (await fetch("/api/v1/developer-logs")).json(),
  });

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Developer Hub</h1>
          <p className="text-xs text-[#64748B]">
            Inspect live API request telemetry, webhook deliveries, keys, and REST docs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href="/docs">
              <BookOpen className="h-3.5 w-3.5" /> API Docs
            </Link>
          </Button>
          <Button asChild variant="secondary" size="sm">
            <Link href="/dashboard/webhooks">
              <Webhook className="h-3.5 w-3.5" /> Webhooks
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/dashboard/api-keys">
              <KeyRound className="h-3.5 w-3.5" /> Manage API keys
            </Link>
          </Button>
        </div>
      </div>

      {/* Developer-focused dark terminal log panels */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-[#635BFF]" /> API Request Logs
            </CardTitle>
            <CardDescription>Server-recorded telemetry across REST v1 endpoints</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="h-44 animate-pulse rounded-lg bg-[#0F172A]" />
            ) : (data?.requestLogs ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">No API requests recorded yet.</p>
            ) : (
              <div className="space-y-2 rounded-lg bg-[#0F172A] p-3 font-mono text-xs text-slate-100">
                {data?.requestLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between border-b border-slate-800 pb-2 last:border-0 last:pb-0"
                  >
                    <div className="min-w-0 pr-3">
                      <div>
                        <span className="mr-2 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                          {log.method}
                        </span>
                        <span className="text-slate-100">{log.path}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {formatDate(log.createdAt, true)} · {log.latencyMs}ms
                        {log.idempotencyKey ? ` · Idem: ${log.idempotencyKey}` : ""}
                      </div>
                    </div>
                    <span
                      className={
                        log.statusCode < 400
                          ? "font-semibold text-emerald-400"
                          : "font-semibold text-rose-400"
                      }
                    >
                      {log.statusCode}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-[#16A36A]" /> Webhook Deliveries
            </CardTitle>
            <CardDescription>HMAC-SHA256 signed event dispatches</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="h-44 animate-pulse rounded-lg bg-[#0F172A]" />
            ) : (data?.webhookEvents ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">No webhook deliveries yet.</p>
            ) : (
              <div className="space-y-2 rounded-lg bg-[#0F172A] p-3 font-mono text-xs text-slate-100">
                {data?.webhookEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between border-b border-slate-800 pb-2 last:border-0 last:pb-0"
                  >
                    <div className="min-w-0 pr-3">
                      <div className="font-semibold text-indigo-300">{ev.eventType}</div>
                      <div className="truncate text-[10px] text-slate-400">{ev.webhook.url}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={
                          ev.deliveryStatus === "DELIVERED"
                            ? "text-emerald-400"
                            : "text-rose-400"
                        }
                      >
                        {ev.deliveryStatus}
                      </span>
                      <div className="text-[10px] text-slate-400">
                        HTTP {ev.httpStatus ?? "—"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
