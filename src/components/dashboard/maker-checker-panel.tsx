"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

interface MakerCheckerResponse {
  makerChecker: {
    enabled: boolean;
    thresholdMinor: number;
    blockSelfApproval: boolean;
    updatedAt: string | null;
  };
  userRole: string;
  canApprove: boolean;
}

export function MakerCheckerPanel() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [thresholdMajor, setThresholdMajor] = useState("50000");
  const [blockSelfApproval, setBlockSelfApproval] = useState(true);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<MakerCheckerResponse>({
    queryKey: ["payouts-maker-checker"],
    queryFn: async () => {
      const res = await fetch("/api/v1/payouts/maker-checker");
      if (!res.ok) throw new Error("Failed to load dual-control policy");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.makerChecker) return;
    setEnabled(data.makerChecker.enabled);
    setThresholdMajor(String(Math.round(data.makerChecker.thresholdMinor / 100)));
    setBlockSelfApproval(data.makerChecker.blockSelfApproval);
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const major = Number(thresholdMajor);
    if (!Number.isFinite(major) || major < 0) {
      toast.error("Enter a valid non-negative threshold amount.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/payouts/maker-checker", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          thresholdMinor: Math.round(major * 100),
          blockSelfApproval,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not update policy");
      toast.success("Dual-control maker-checker payout policy updated");
      await queryClient.invalidateQueries({ queryKey: ["payouts-maker-checker"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save dual-control rule");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Maker-Checker Dual-Control Payout Approvals
          </CardTitle>
          <CardDescription>
            Hold payouts above threshold created by junior roles (`FINANCE`, `ACCOUNTANT`, `SALES`)
            until an `OWNER`, `ADMIN`, or `FINANCE_MANAGER` approves release.
          </CardDescription>
        </div>
        <StatusBadge status={data?.makerChecker.enabled ? "ACTIVE" : "INACTIVE"} />
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="flex flex-wrap items-end gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={enabled}
              disabled={!data?.canApprove}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Require Checker Approval
          </label>
          <div className="space-y-1">
            <Label htmlFor="mc-threshold" className="text-xs">
              Approval Threshold (INR / Major Units)
            </Label>
            <Input
              id="mc-threshold"
              type="number"
              min="0"
              step="100"
              className="h-8 w-40"
              disabled={!data?.canApprove}
              value={thresholdMajor}
              onChange={(e) => setThresholdMajor(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={blockSelfApproval}
              disabled={!data?.canApprove}
              onChange={(e) => setBlockSelfApproval(e.target.checked)}
            />
            Block Self-Approval
          </label>
          {data?.canApprove ? (
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving..." : "Save Policy"}
            </Button>
          ) : (
            <span className="text-xs text-amber-600">
              Your role ({data?.userRole}) is Maker-only; Manager approval required to edit.
            </span>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
