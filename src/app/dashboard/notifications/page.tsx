"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Mail, Smartphone, Shield } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";

interface NotificationRow {
  id: string;
  title: string;
  message: string;
  type: string;
  read: boolean;
  link?: string | null;
  createdAt: string;
}

interface PreferenceRow {
  eventType: string;
  label: string;
  description: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
}

export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [savingEvent, setSavingEvent] = useState<string | null>(null);

  const { data, isLoading } = useQuery<{ notifications: NotificationRow[] }>({
    queryKey: ["notifications"],
    queryFn: async () => {
      const res = await fetch("/api/v1/notifications");
      if (!res.ok) throw new Error("Failed to load notifications");
      return res.json();
    },
  });

  const { data: prefData, isLoading: prefsLoading } = useQuery<{
    preferences: PreferenceRow[];
  }>({
    queryKey: ["notification-preferences"],
    queryFn: async () => {
      const res = await fetch("/api/v1/notifications/preferences");
      if (!res.ok) throw new Error("Failed to load preferences");
      return res.json();
    },
  });

  const items = data?.notifications ?? [];
  const preferences = prefData?.preferences ?? [];

  async function markAllRead() {
    await fetch("/api/v1/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function markOneRead(id: string) {
    await fetch("/api/v1/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function togglePreference(
    row: PreferenceRow,
    field: "inAppEnabled" | "emailEnabled" | "pushEnabled"
  ) {
    setSavingEvent(`${row.eventType}:${field}`);
    try {
      const updated = {
        eventType: row.eventType,
        inAppEnabled: field === "inAppEnabled" ? !row.inAppEnabled : row.inAppEnabled,
        emailEnabled: field === "emailEnabled" ? !row.emailEnabled : row.emailEnabled,
        pushEnabled: field === "pushEnabled" ? !row.pushEnabled : row.pushEnabled,
      };
      const res = await fetch("/api/v1/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: [updated] }),
      });
      if (!res.ok) throw new Error("Failed to save notification preference");
      await queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
      toast.success(`Updated ${row.label} alerts`);
    } catch {
      toast.error("Could not save notification preference");
    } finally {
      setSavingEvent(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Notification Center</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Operational alerts and per-channel routing across In-App, Email, and Mobile Push.
          </p>
        </div>
        {items.some((n) => !n.read) && (
          <Button variant="secondary" size="sm" onClick={markAllRead}>
            <CheckCheck className="mr-1.5 h-3.5 w-3.5" /> Mark All Read
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">In-App Feed</CardTitle>
          <CardDescription>
            Recent operational events routed to your workspace user account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-[#F1F3F6]" />
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">
              <Bell className="mx-auto mb-2 h-6 w-6 text-[#94A3B8]" />
              No notifications yet.
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((n) => (
                <div
                  key={n.id}
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                    n.read ? "border-[#E5E7EB] bg-[#FFFFFF]" : "border-[#635BFF]/30 bg-[#635BFF]/5"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#172033]">{n.title}</span>
                      <StatusBadge status={n.type} />
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">{n.message}</p>
                    <p className="mt-1 text-[11px] text-[#94A3B8]">
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {n.link && (
                      <Link href={n.link}>
                        <Button variant="secondary" size="sm">
                          Open
                        </Button>
                      </Link>
                    )}
                    {!n.read && (
                      <Button size="sm" onClick={() => markOneRead(n.id)}>
                        Mark Read
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Delivery Preferences</CardTitle>
              <CardDescription>
                Choose which financial events trigger In-App, Email, and Mobile Push notifications.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1.5 text-[11px] text-[#64748B]">
              <Shield className="h-3.5 w-3.5 text-[#16A36A]" />
              Push bodies automatically redact monetary amounts
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {prefsLoading ? (
            <div className="h-40 animate-pulse rounded-lg bg-[#F1F3F6]" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2.5">Event</th>
                    <th className="px-3 py-2.5 text-center">
                      <span className="inline-flex items-center gap-1">
                        <Bell className="h-3 w-3" /> In-App
                      </span>
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      <span className="inline-flex items-center gap-1">
                        <Mail className="h-3 w-3" /> Email
                      </span>
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      <span className="inline-flex items-center gap-1">
                        <Smartphone className="h-3 w-3" /> Mobile Push
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {preferences.map((pref) => (
                    <tr key={pref.eventType} className="hover:bg-[#F7F8FA]/60">
                      <td className="px-3 py-3">
                        <div className="font-medium text-[#172033]">{pref.label}</div>
                        <div className="text-[11px] text-[#64748B]">{pref.description}</div>
                      </td>
                      {(["inAppEnabled", "emailEnabled", "pushEnabled"] as const).map((field) => {
                        const enabled = pref[field];
                        const busy = savingEvent === `${pref.eventType}:${field}`;
                        return (
                          <td key={field} className="px-3 py-3 text-center">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              disabled={busy}
                              onClick={() => togglePreference(pref, field)}
                              className={`inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                                enabled
                                  ? "border-[#635BFF] bg-[#635BFF]"
                                  : "border-[#CBD5E1] bg-[#E2E8F0]"
                              } ${busy ? "opacity-60" : ""}`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                  enabled ? "translate-x-5" : "translate-x-1"
                                }`}
                              />
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
