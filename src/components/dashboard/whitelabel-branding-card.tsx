"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Palette, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { WhitelabelConfig } from "@/lib/branding/whitelabel";

export function WhitelabelBrandingCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [brandDisplayName, setBrandDisplayName] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [primaryColorHex, setPrimaryColorHex] = useState("#635BFF");
  const [logoUrl, setLogoUrl] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [receiptFooterNote, setReceiptFooterNote] = useState("");
  const [saving, setSaving] = useState(false);

  const { data } = useQuery<{ config: WhitelabelConfig }>({
    queryKey: ["whitelabel-branding"],
    queryFn: async () => {
      const res = await fetch("/api/v1/branding");
      if (!res.ok) throw new Error("Failed to load branding settings");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setBrandDisplayName(data.config.brandDisplayName || "");
    setCustomDomain(data.config.customDomain || "");
    setPrimaryColorHex(data.config.primaryColorHex || "#635BFF");
    setLogoUrl(data.config.logoUrl || "");
    setFromEmail(data.config.fromEmail || "");
    setReplyToEmail(data.config.replyToEmail || "");
    setReceiptFooterNote(data.config.receiptFooterNote || "");
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/branding", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          brandDisplayName: brandDisplayName.trim() || null,
          customDomain: customDomain.trim() || null,
          primaryColorHex: primaryColorHex.trim() || "#635BFF",
          logoUrl: logoUrl.trim() || null,
          fromEmail: fromEmail.trim() || "",
          replyToEmail: replyToEmail.trim() || "",
          receiptFooterNote: receiptFooterNote.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save branding");
      toast.success("Whitelabel branding & custom email configuration saved");
      await queryClient.invalidateQueries({ queryKey: ["whitelabel-branding"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save branding");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Palette className="h-4 w-4 text-[#635BFF]" /> Whitelabel Portal, Custom Domain &amp; Branded Email
            </CardTitle>
            <CardDescription>
              Present your own institution/company identity across public `/pay/[shortCode]` checkout pages, PDF receipts, Customer Portals (`/portal`), and fee reminder emails.
            </CardDescription>
          </div>
          {data?.config?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Active
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1]"
            />
            Enable custom whitelabel branding on checkout, portals &amp; emails
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Brand Display Name</Label>
              <Input
                value={brandDisplayName}
                onChange={(e) => setBrandDisplayName(e.target.value)}
                placeholder="Acme Institute Fee Desk"
              />
            </div>
            <div>
              <Label>Custom Checkout Domain (CNAME Target)</Label>
              <Input
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                placeholder="fees.yourcollege.edu"
              />
            </div>
            <div>
              <Label>Primary Accent Color (Hex)</Label>
              <div className="flex gap-2">
                <Input
                  value={primaryColorHex}
                  onChange={(e) => setPrimaryColorHex(e.target.value)}
                  placeholder="#635BFF"
                />
                <span
                  className="h-9 w-10 shrink-0 rounded-lg border border-[#E5E7EB]"
                  style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(primaryColorHex) ? primaryColorHex : "#635BFF" }}
                />
              </div>
            </div>
            <div>
              <Label>Logo URL (https:// or /icon.png)</Label>
              <Input
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://yourcollege.edu/logo.png"
              />
            </div>
            <div>
              <Label>Branded Sender Email (Resend Verified)</Label>
              <Input
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                placeholder="fees@yourcollege.edu"
              />
            </div>
            <div>
              <Label>Reply-To Email</Label>
              <Input
                type="email"
                value={replyToEmail}
                onChange={(e) => setReplyToEmail(e.target.value)}
                placeholder="accounts@yourcollege.edu"
              />
            </div>
          </div>

          <div>
            <Label>Receipt &amp; Portal Footer Note</Label>
            <Input
              value={receiptFooterNote}
              onChange={(e) => setReceiptFooterNote(e.target.value)}
              placeholder="Official Fee Receipt — Accounts Office, Academic Block B"
            />
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Branding..." : "Save Whitelabel Settings"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
