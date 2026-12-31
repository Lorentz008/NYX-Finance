"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, CheckCircle2, Send } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

interface WhatsAppStatus {
  config: {
    enabled: boolean;
    phoneNumberId: string | null;
    businessAccountId: string | null;
    hasAccessToken: boolean;
    defaultCountryCode: string;
  };
}

export function WhatsAppBusinessCard() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [businessAccountId, setBusinessAccountId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [defaultCountryCode, setDefaultCountryCode] = useState("91");
  const [testPhone, setTestPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const { data } = useQuery<WhatsAppStatus>({
    queryKey: ["whatsapp-cloud-config"],
    queryFn: async () => {
      const res = await fetch("/api/v1/integrations/whatsapp");
      if (!res.ok) throw new Error("Failed to load WhatsApp configuration");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.config) return;
    setEnabled(data.config.enabled);
    setPhoneNumberId(data.config.phoneNumberId || "");
    setBusinessAccountId(data.config.businessAccountId || "");
    setDefaultCountryCode(data.config.defaultCountryCode || "91");
  }, [data]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/integrations/whatsapp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          phoneNumberId: phoneNumberId.trim() || null,
          businessAccountId: businessAccountId.trim() || null,
          accessToken: accessToken.trim() || undefined,
          defaultCountryCode: defaultCountryCode.trim() || "91",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Save failed");
      setAccessToken("");
      toast.success("WhatsApp Business Cloud API settings saved");
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-cloud-config"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSend() {
    if (!testPhone.trim()) {
      toast.error("Enter a recipient phone number first.");
      return;
    }
    setTesting(true);
    try {
      const res = await fetch("/api/v1/integrations/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toPhone: testPhone.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Test send failed");
      toast.success("WhatsApp Cloud API message sent cleanly");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send WhatsApp test");
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageCircle className="h-4 w-4 text-[#16A36A]" /> Official WhatsApp Business Cloud API
            </CardTitle>
            <CardDescription>
              Connect Meta Graph API credentials so automated due notices and Campus Fee reminders deliver unattended to student/customer WhatsApp numbers.
            </CardDescription>
          </div>
          {data?.config?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Connected
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSave} className="space-y-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1]"
            />
            Enable automated WhatsApp Cloud API reminders
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Meta Phone Number ID</Label>
              <Input
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                placeholder="109876543210123"
              />
            </div>
            <div>
              <Label>WhatsApp Business Account ID (Optional)</Label>
              <Input
                value={businessAccountId}
                onChange={(e) => setBusinessAccountId(e.target.value)}
                placeholder="102938475610293"
              />
            </div>
            <div>
              <Label>
                Permanent Access Token{" "}
                {data?.config?.hasAccessToken ? "(Saved encrypted — leave blank to keep)" : ""}
              </Label>
              <Input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="EAAG... (encrypted with AES-256-GCM)"
              />
            </div>
            <div>
              <Label>Default Country Dial Code</Label>
              <Input
                value={defaultCountryCode}
                onChange={(e) => setDefaultCountryCode(e.target.value)}
                placeholder="91"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save WhatsApp API Settings"}
            </Button>
          </div>
        </form>

        <div className="flex flex-wrap items-end gap-2 border-t border-[#E5E7EB] pt-3">
          <div className="min-w-[200px] flex-1">
            <Label>Test Recipient Phone</Label>
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+919876543210"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={testing}
            onClick={handleTestSend}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {testing ? "Sending..." : "Send Test Message"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
