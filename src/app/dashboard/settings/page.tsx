"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Save, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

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
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<OrgProfileResponse>({
    queryKey: ["org-current"],
    queryFn: async () => (await fetch("/api/organizations/switch")).json(),
  });

  const { data: capData } = useQuery<{
    capabilities: {
      paymentProvider: string;
      liveRazorpayConfigured: boolean;
      razorpayWebhookConfigured: boolean;
    };
  }>({
    queryKey: ["system-capabilities"],
    queryFn: async () => (await fetch("/api/v1/system/capabilities")).json(),
  });

  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [website, setWebsite] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [mode, setMode] = useState<"TEST" | "LIVE">("TEST");
  const [gstin, setGstin] = useState("");
  const [confirmLiveOpen, setConfirmLiveOpen] = useState(false);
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
    if (mode === "LIVE" && data?.organization.mode !== "LIVE") {
      setConfirmLiveOpen(true);
      return;
    }
    saveSettings();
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
          <CardDescription>Slug: {data?.organization.slug}</CardDescription>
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
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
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
    </div>
  );
}
