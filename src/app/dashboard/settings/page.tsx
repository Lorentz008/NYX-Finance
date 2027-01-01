"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Save, ScrollText, ShieldAlert, Smartphone, Trash2 } from "lucide-react";
import { SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ReceivingBankCard } from "@/components/dashboard/receiving-bank-card";
import { PromoRulesCard } from "@/components/dashboard/promo-rules-card";
import { WhitelabelBrandingCard } from "@/components/dashboard/whitelabel-branding-card";
import { TwoFactorCard } from "@/components/dashboard/two-factor-card";
import { OpsDiagnosticsCard } from "@/components/dashboard/ops-diagnostics-card";

interface OrgProfileResponse {
  organization: {
    id: string;
    name: string;
    slug: string;
    businessType: string;
    website: string | null;
    supportEmail: string | null;
    currency: string;
    mode: "TEST" | "LIVE";
    gstin: string | null;
    pan: string | null;
    isDemo: boolean;
  };
  role: string;
}

export default function SettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<OrgProfileResponse>({
    queryKey: ["org-current"],
    queryFn: async () => {
      const res = await fetch("/api/organizations/switch");
      if (!res.ok) throw new Error("Failed to load workspace settings");
      return res.json();
    },
  });

  const { data: capData } = useQuery<{
    environmentValid?: boolean;
    environmentIssues?: string[];
    capabilities: {
      paymentProvider: string;
      liveRazorpayConfigured: boolean;
      razorpayWebhookConfigured: boolean;
    };
  }>({
    queryKey: ["system-capabilities"],
    queryFn: async () => (await fetch("/api/v1/system/capabilities")).json(),
  });

  const { data: sessionData } = useQuery<{
    sessions: Array<{
      id: string;
      deviceName: string;
      platform: string;
      lastUsedAt: string;
      expiresAt: string;
    }>;
    pushDevicesCount: number;
  }>({
    queryKey: ["mobile-sessions"],
    queryFn: async () => {
      const res = await fetch("/api/v1/auth/sessions");
      if (!res.ok) return { sessions: [], pushDevicesCount: 0 };
      return res.json();
    },
  });

  const { data: auditData } = useQuery<{
    logs: Array<{
      id: string;
      action: string;
      resourceType: string;
      resourceId: string | null;
      actorEmail: string | null;
      ipAddress: string | null;
      createdAt: string;
    }>;
  }>({
    queryKey: ["audit-logs"],
    queryFn: async () => {
      const res = await fetch("/api/v1/audit-logs");
      if (!res.ok) return { logs: [] };
      return res.json();
    },
  });

  async function revokeMobileSession(payload: { sessionId?: string; revokeAll?: boolean }) {
    try {
      const res = await fetch("/api/v1/auth/sessions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not revoke session");
      toast.success(
        payload.revokeAll
          ? `Revoked ${json.revokedCount} active mobile session(s)`
          : "Mobile device session revoked"
      );
      await queryClient.invalidateQueries({ queryKey: ["mobile-sessions"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke session");
    }
  }

  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [website, setWebsite] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [mode, setMode] = useState<"TEST" | "LIVE">("TEST");
  const [gstin, setGstin] = useState("");
  const [confirmLiveOpen, setConfirmLiveOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteSlugInput, setDeleteSlugInput] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data?.organization) {
      const o = data.organization;
      setName(o.name);
      setBusinessType(o.businessType);
      setWebsite(o.website || "");
      setSupportEmail(o.supportEmail || "");
      setCurrency(o.currency);
      setMode(o.mode);
      setGstin(o.gstin || "");
    }
  }, [data]);

  async function saveSettings() {
    setSaving(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          businessType,
          website,
          supportEmail: supportEmail || undefined,
          currency,
          mode,
          gstin,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Update failed");
      toast.success("Organization settings saved");
      setConfirmLiveOpen(false);
      queryClient.invalidateQueries({ queryKey: ["organizations"] });
      queryClient.invalidateQueries({ queryKey: ["org-current"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "LIVE" && data?.organization?.mode !== "LIVE") {
      setConfirmLiveOpen(true);
      return;
    }
    saveSettings();
  }

  async function handleDeleteWorkspace() {
    setDeleting(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmSlug: deleteSlugInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not delete workspace");
      toast.success("Workspace permanently closed and credentials wiped.");
      setConfirmDeleteOpen(false);
      queryClient.removeQueries();
      router.push("/dashboard/overview");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }

  if (isLoading) {
    return <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />;
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
          Workspace Settings
        </h1>
        <p className="text-xs text-[#64748B]">
          Manage business identity, settlement currency, and Test vs Live environment mode.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Business Profile</CardTitle>
          <CardDescription>Slug: {data?.organization?.slug ?? "—"}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Organization Name</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Business Category</Label>
                <Input value={businessType} onChange={(e) => setBusinessType(e.target.value)} />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Support Email</Label>
                <Input type="email" value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Website</Label>
                <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://..." />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Currency</Label>
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} ({c.symbol})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Environment Mode</Label>
                <Select value={mode} onChange={(e) => setMode(e.target.value as "TEST" | "LIVE")}>
                  <option value="TEST">TEST (Mock Sandbox)</option>
                  <option value="LIVE">LIVE (Authorized PSP)</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Tax / GSTIN (Optional)</Label>
                <Input value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="27AABCU9603R1ZM" />
              </div>
            </div>

            {mode === "LIVE" && (
              <div className="flex items-start gap-2 rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  {capData?.capabilities.liveRazorpayConfigured
                    ? "Razorpay live keys are detected on the server. Ensure PAYMENT_PROVIDER=razorpay and RAZORPAY_WEBHOOK_SECRET are configured before accepting live traffic."
                    : "LIVE mode is disabled for real transactions until PAYMENT_PROVIDER=\"razorpay\", RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET are configured on the server."}
                </span>
              </div>
            )}

            <Button type="submit" disabled={saving}>
              <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save changes"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmLiveOpen}
        onOpenChange={setConfirmLiveOpen}
        title="Switch Workspace to LIVE Mode"
        description="In LIVE mode, MockPaymentProvider is disabled and payment calls require authorized PSP credentials configured on the server."
        confirmLabel="Enable LIVE Mode"
        variant="default"
        loading={saving}
        onConfirm={saveSettings}
      />

      <ReceivingBankCard />
      <PromoRulesCard />
      <WhitelabelBrandingCard />
      <TwoFactorCard />
      <OpsDiagnosticsCard />

      {capData && capData.environmentValid === false && (capData.environmentIssues?.length ?? 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert className="h-4 w-4 text-[#D97706]" /> Server Environment Diagnostics
            </CardTitle>
            <CardDescription>
              Non-secret deployment configuration checks flagged by <code>/api/health</code>.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 pl-5 text-xs text-[#92400E]">
              {capData.environmentIssues!.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Smartphone className="h-4 w-4 text-[#635BFF]" /> Active Mobile &amp; Device Sessions
            </CardTitle>
            <CardDescription>
              iOS and Android sessions authenticated via rotating refresh tokens ({sessionData?.pushDevicesCount ?? 0} registered push device(s)).
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild type="button" variant="secondary" size="sm">
              <a
                href={
                  process.env.NEXT_PUBLIC_ANDROID_APK_URL ||
                  "https://expo.dev/accounts/lorentzz/projects/nyx-finance/builds/eb9a6b75-535f-4ad1-a677-f8f5be87df22"
                }
                target="_blank"
                rel="noreferrer"
              >
                <Download className="h-3.5 w-3.5" /> Android APK
              </a>
            </Button>
            {(sessionData?.sessions.length ?? 0) > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void revokeMobileSession({ revokeAll: true })}
              >
                Revoke All
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {(sessionData?.sessions.length ?? 0) === 0 ? (
            <p className="text-xs text-[#64748B]">
              No active iOS or Android sessions are currently signed in to your account.
            </p>
          ) : (
            <div className="space-y-2">
              {sessionData!.sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#172033]">
                      {s.deviceName} <span className="font-normal text-[#64748B]">({s.platform})</span>
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      Last active: {new Date(s.lastUsedAt).toLocaleString()} · Expires:{" "}
                      {new Date(s.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void revokeMobileSession({ sessionId: s.id })}
                  >
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ScrollText className="h-4 w-4 text-[#635BFF]" /> Audit Log
          </CardTitle>
          <CardDescription>
            The 100 most recent security-relevant events for your organization (newest first).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(auditData?.logs.length ?? 0) === 0 ? (
            <p className="text-xs text-[#64748B]">No audit events recorded yet.</p>
          ) : (
            <div className="max-h-96 overflow-auto rounded-lg border border-[#E5E7EB]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7F8FA] text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2 font-medium">When</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Resource</th>
                    <th className="px-3 py-2 font-medium">Actor</th>
                    <th className="px-3 py-2 font-medium">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {auditData!.logs.map((log) => (
                    <tr key={log.id} className="border-t border-[#E5E7EB]">
                      <td className="whitespace-nowrap px-3 py-2 text-[#475569]">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="px-3 py-2 font-medium text-[#172033]">{log.action}</td>
                      <td className="px-3 py-2 text-[#475569]">
                        {log.resourceType}
                        {log.resourceId ? ` · ${log.resourceId.slice(0, 8)}` : ""}
                      </td>
                      <td className="px-3 py-2 text-[#475569]">{log.actorEmail ?? "—"}</td>
                      <td className="px-3 py-2 text-[#64748B]">{log.ipAddress ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Data Governance &amp; Workspace Lifecycle</CardTitle>
          <CardDescription>
            Export your complete non-secret workspace ledger as JSON or permanently close this workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div>
              <div className="text-xs font-semibold text-[#172033]">Full Data Export (JSON)</div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">
                Downloads customers, invoices, expenses, transactions, payouts, and audit logs. Provider secrets are excluded.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                window.location.href = "/api/organizations/export";
              }}
            >
              <Download className="h-3.5 w-3.5" /> Export JSON
            </Button>
          </div>

          {data?.role === "OWNER" && (
            <div className="space-y-3 rounded-lg border border-[#DC4545]/30 bg-[#FEF2F2] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#991B1B]">Delete Workspace</div>
                  <p className="mt-0.5 text-[11px] text-[#7F1D1D]">
                    Revokes all API keys, wipes stored provider credentials, disconnects mobile sessions, and closes access.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Workspace
                </Button>
              </div>
              {confirmDeleteOpen && data?.organization?.slug && (
                <div className="space-y-2 border-t border-[#DC4545]/20 pt-3">
                  <Label className="text-xs text-[#7F1D1D]">
                    Type <span className="font-mono font-semibold">{data.organization.slug}</span> to confirm deletion
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={deleteSlugInput}
                      onChange={(e) => setDeleteSlugInput(e.target.value)}
                      placeholder={data.organization.slug}
                      className="max-w-xs bg-[#FFFFFF]"
                    />
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={deleting || deleteSlugInput.trim() !== data.organization.slug}
                      onClick={handleDeleteWorkspace}
                    >
                      {deleting ? "Deleting..." : "Confirm Permanent Delete"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setConfirmDeleteOpen(false);
                        setDeleteSlugInput("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
