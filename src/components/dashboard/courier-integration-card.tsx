"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RefreshCw, Truck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

interface CourierResponse {
  courier: {
    enabled: boolean;
    shiprocketEmail: string | null;
    hasShiprocketCredentials: boolean;
    hasDelhiveryToken: boolean;
    lastSyncedAt: string | null;
    lastSyncedCount: number;
    updatedAt: string | null;
  };
}

interface SyncSummary {
  syncedCount: number;
  shiprocketCount: number;
  delhiveryCount: number;
  rtoCount: number;
  ndrCount: number;
  codSettledMinor: number;
  codAtRiskMinor: number;
  warnings: string[];
}

export function CourierIntegrationCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(true);
  const [shiprocketEmail, setShiprocketEmail] = useState("");
  const [shiprocketPassword, setShiprocketPassword] = useState("");
  const [delhiveryApiToken, setDelhiveryApiToken] = useState("");
  const [delhiveryWaybills, setDelhiveryWaybills] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSummary, setLastSummary] = useState<SyncSummary | null>(null);

  const { data } = useQuery<CourierResponse>({
    queryKey: ["courier-integration"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/courier");
      if (!res.ok) throw new Error("Could not load courier integration config");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.courier) return;
    setEnabled(
      data.courier.enabled ||
        (!data.courier.hasShiprocketCredentials && !data.courier.hasDelhiveryToken)
    );
    setShiprocketEmail(data.courier.shiprocketEmail || "");
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/integrations/courier", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          shiprocketEmail: shiprocketEmail.trim() || undefined,
          shiprocketPassword: shiprocketPassword.trim() || undefined,
          delhiveryApiToken: delhiveryApiToken.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save courier credentials");
      setShiprocketPassword("");
      setDelhiveryApiToken("");
      toast.success("Shiprocket & Delhivery API credentials encrypted and saved");
      await queryClient.invalidateQueries({ queryKey: ["courier-integration"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save courier configuration");
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    try {
      const waybills = delhiveryWaybills
        .split(",")
        .map((w) => w.trim())
        .filter(Boolean);
      const res = await fetch("/api/v1/integrations/courier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delhiveryWaybills: waybills }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Live courier sync failed");
      setLastSummary(json.summary);
      toast.success(
        `Synced ${json.summary.syncedCount} courier shipment(s) into ledger (${json.summary.rtoCount} RTO, ${json.summary.ndrCount} NDR)`
      );
      await queryClient.invalidateQueries({ queryKey: ["courier-integration"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sync courier shipments");
    } finally {
      setSyncing(false);
    }
  }

  const configured = Boolean(
    data?.courier.hasShiprocketCredentials || data?.courier.hasDelhiveryToken
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Truck className="h-4 w-4 text-sky-600" />
            Shiprocket &amp; Delhivery Live Courier Sync
          </CardTitle>
          <CardDescription>
            Pull real COD remittance statuses, NDR delivery failures, and RTO parcels directly
            from official Shiprocket &amp; Delhivery APIs into your reconciliation ledger.
          </CardDescription>
        </div>
        <StatusBadge status={data?.courier.enabled ? "CONNECTED" : "DISCONNECTED"} />
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="shiprocket-email">Shiprocket API User Email</Label>
              <Input
                id="shiprocket-email"
                type="email"
                placeholder="ops-api@yourbrand.in"
                value={shiprocketEmail}
                onChange={(e) => setShiprocketEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="shiprocket-password">
                Shiprocket API Password{" "}
                {data?.courier.hasShiprocketCredentials ? "(encrypted)" : ""}
              </Label>
              <Input
                id="shiprocket-password"
                type="password"
                placeholder={
                  data?.courier.hasShiprocketCredentials
                    ? "Leave blank to keep existing"
                    : "API user password"
                }
                value={shiprocketPassword}
                onChange={(e) => setShiprocketPassword(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="delhivery-token">
                Delhivery API Token {data?.courier.hasDelhiveryToken ? "(encrypted)" : ""}
              </Label>
              <Input
                id="delhivery-token"
                type="password"
                placeholder={
                  data?.courier.hasDelhiveryToken
                    ? "Leave blank to keep existing"
                    : "Token from Delhivery One panel"
                }
                value={delhiveryApiToken}
                onChange={(e) => setDelhiveryApiToken(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="delhivery-waybills">Delhivery Waybills for Pull (optional)</Label>
              <Input
                id="delhivery-waybills"
                placeholder="AWB12345678, AWB87654321"
                value={delhiveryWaybills}
                onChange={(e) => setDelhiveryWaybills(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              Enable live courier sync into NYX ledger
            </label>
            <div className="flex items-center gap-2">
              {configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncing}
                  onClick={handleSyncNow}
                >
                  <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  {syncing ? "Syncing..." : "Sync Live Shipments"}
                </Button>
              )}
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving..." : "Save Courier Credentials"}
              </Button>
            </div>
          </div>
        </form>

        {data?.courier.lastSyncedAt && (
          <p className="text-xs text-slate-500">
            Last synced: {new Date(data.courier.lastSyncedAt).toLocaleString()} (
            {data.courier.lastSyncedCount} shipment(s))
          </p>
        )}

        {lastSummary && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900">
            <p className="font-medium text-slate-900 dark:text-slate-100">
              Synced {lastSummary.syncedCount} shipment(s): Shiprocket {lastSummary.shiprocketCount},
              Delhivery {lastSummary.delhiveryCount} • RTO: {lastSummary.rtoCount} • NDR:{" "}
              {lastSummary.ndrCount}
            </p>
            {lastSummary.warnings.map((w, idx) => (
              <p key={idx} className="mt-1 text-amber-600 dark:text-amber-400">
                {w}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
