"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { QrCodeVisual } from "@/components/ui/qr-code-visual";

interface TwoFactorStatusResponse {
  twoFactor: {
    enabled: boolean;
    pendingSetup: boolean;
    remainingRecoveryCodes: number;
    enabledAt: string | null;
  };
}

export function TwoFactorCard() {
  const queryClient = useQueryClient();
  const [setupData, setSetupData] = useState<{ otpauthUri: string; secret: string } | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);

  const { data } = useQuery<TwoFactorStatusResponse>({
    queryKey: ["two-factor-status"],
    queryFn: async () => {
      const res = await fetch("/api/v1/auth/2fa");
      if (!res.ok) throw new Error("Could not load 2FA status");
      return res.json();
    },
  });

  const enabled = data?.twoFactor.enabled ?? false;
  const remainingRecoveryCodes = data?.twoFactor.remainingRecoveryCodes ?? 0;

  async function startSetup() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_setup" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not start 2FA setup");
      setSetupData({ otpauthUri: json.otpauthUri, secret: json.secret });
      setRecoveryCodes(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to initialize 2FA");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/auth/2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm_setup", code: confirmCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Invalid code");
      setSetupData(null);
      setConfirmCode("");
      setRecoveryCodes(json.recoveryCodes || []);
      toast.success("Two-factor authentication enabled");
      await queryClient.invalidateQueries({ queryKey: ["two-factor-status"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function disable2fa(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/auth/2fa", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: disableCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not disable 2FA");
      setDisableCode("");
      setRecoveryCodes(null);
      toast.success("Two-factor authentication disabled");
      await queryClient.invalidateQueries({ queryKey: ["two-factor-status"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disable 2FA");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4 text-[#635BFF]" /> Two-Factor Authentication (Authenticator 2FA)
          </CardTitle>
          <CardDescription>
            Protect login &amp; finance approvals with RFC 6238 TOTP (Google Authenticator, 1Password, Authy) and backup recovery codes.
          </CardDescription>
        </div>
        <StatusBadge status={enabled ? "ACTIVE" : "PENDING"} />
      </CardHeader>
      <CardContent className="space-y-4">
        {!enabled && !setupData && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div className="text-xs text-[#64748B]">
              2FA is currently disabled on your account. Enable it before handling live production funds.
            </div>
            <Button type="button" size="sm" onClick={() => void startSetup()} disabled={busy}>
              <ShieldCheck className="h-3.5 w-3.5" /> Enable Authenticator 2FA
            </Button>
          </div>
        )}

        {setupData && (
          <div className="space-y-4 rounded-xl border border-[#635BFF]/30 bg-[#F7F8FA] p-4">
            <div className="grid gap-4 sm:grid-cols-[200px_1fr] sm:items-center">
              <div className="flex justify-center">
                <QrCodeVisual title="nyx-2fa-totp" qrPayload={setupData.otpauthUri} size={170} />
              </div>
              <div className="space-y-3">
                <div className="text-xs font-semibold text-[#172033]">
                  1. Scan QR code in your Authenticator app
                </div>
                <p className="text-xs text-[#64748B]">
                  Or enter this Base32 key manually:
                </p>
                <div className="flex items-center gap-2">
                  <code className="rounded border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-xs text-[#172033]">
                    {setupData.secret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigator.clipboard?.writeText(setupData.secret);
                      toast.success("2FA secret copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <form onSubmit={confirmSetup} className="space-y-2 pt-1">
                  <Label htmlFor="confirm-2fa-code">2. Enter 6-digit code to activate</Label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      id="confirm-2fa-code"
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value)}
                      placeholder="123456"
                      maxLength={8}
                      className="max-w-[160px] font-mono tracking-widest"
                      required
                    />
                    <Button type="submit" size="sm" disabled={busy}>
                      {busy ? "Verifying..." : "Confirm & Activate"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSetupData(null);
                        setConfirmCode("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {recoveryCodes && recoveryCodes.length > 0 && (
          <div className="space-y-2 rounded-xl border border-[#D97706]/30 bg-[#FFFBEB] p-4">
            <div className="text-xs font-semibold text-[#92400E]">
              Save Your Single-Use Backup Recovery Codes Now
            </div>
            <p className="text-[11px] text-[#92400E]">
              Each code can sign you in once if you lose your authenticator device. These are shown only once.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {recoveryCodes.map((c) => (
                <code
                  key={c}
                  className="rounded border border-[#FCD34D] bg-white px-2 py-1 text-center font-mono text-xs text-[#172033]"
                >
                  {c}
                </code>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                navigator.clipboard?.writeText(recoveryCodes.join("\n"));
                toast.success("Recovery codes copied");
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copy All Codes
            </Button>
          </div>
        )}

        {enabled && (
          <form onSubmit={disable2fa} className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#16A36A]">
                Authenticator 2FA is active ({remainingRecoveryCodes} recovery code(s) remaining)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="Enter TOTP or recovery code to disable"
                className="max-w-xs font-mono text-xs"
                required
              />
              <Button type="submit" size="sm" variant="danger" disabled={busy}>
                <ShieldOff className="h-3.5 w-3.5" /> Disable 2FA
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
