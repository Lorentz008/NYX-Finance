"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Globe2, Building2, ShieldCheck, ArrowRight } from "lucide-react";
import { COUNTRY_MARKET_PRESETS, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

interface OnboardingResponse {
  organization: {
    id: string;
    name: string;
    legalName: string | null;
    businessStructure: string;
    businessType: string;
    industry: string | null;
    country: string;
    currency: string;
    timezone: string;
    website: string | null;
    supportEmail: string | null;
    phone: string | null;
    address: {
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
    } | null;
    taxIdLabel: string | null;
    taxIdValue: string | null;
    preferredProviders: string[];
    onboardingCompletedAt: string | null;
  };
}

export default function BusinessOnboardingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [businessStructure, setBusinessStructure] = useState("PRIVATE_COMPANY");
  const [industry, setIndustry] = useState("SaaS & Technology");
  const [website, setWebsite] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [phone, setPhone] = useState("");

  const [country, setCountry] = useState("US");
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState("America/New_York");
  const [taxIdLabel, setTaxIdLabel] = useState("EIN");
  const [taxIdValue, setTaxIdValue] = useState("");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [preferredProviders, setPreferredProviders] = useState<string[]>(["stripe", "csv"]);

  const { data, isLoading } = useQuery<OnboardingResponse>({
    queryKey: ["onboarding"],
    queryFn: async () => {
      const res = await fetch("/api/v1/onboarding");
      if (!res.ok) throw new Error("Failed to load onboarding settings");
      return res.json();
    },
  });

  useEffect(() => {
    if (!data?.organization) return;
    const o = data.organization;
    setName(o.name || "");
    setLegalName(o.legalName || "");
    setBusinessStructure(o.businessStructure || "PRIVATE_COMPANY");
    setIndustry(o.industry || o.businessType || "SaaS & Technology");
    setWebsite(o.website || "");
    setSupportEmail(o.supportEmail || "");
    setPhone(o.phone || "");
    setCountry(o.country || "US");
    setCurrency(o.currency || "USD");
    setTimezone(o.timezone || "UTC");
    setTaxIdLabel(o.taxIdLabel || "Tax ID");
    setTaxIdValue(o.taxIdValue || "");
    setLine1(o.address?.line1 || "");
    setCity(o.address?.city || "");
    setState(o.address?.state || "");
    setPostalCode(o.address?.postalCode || "");
    if (o.preferredProviders?.length) {
      setPreferredProviders(o.preferredProviders);
    }
  }, [data]);

  function handleCountryChange(nextCountry: string) {
    setCountry(nextCountry);
    const preset = COUNTRY_MARKET_PRESETS.find((c) => c.code === nextCountry);
    if (preset) {
      setCurrency(preset.defaultCurrency);
      setTimezone(preset.defaultTimezone);
      setTaxIdLabel(preset.taxIdLabel);
      setPreferredProviders(preset.recommendedProviders);
    }
  }

  function toggleProvider(id: string) {
    setPreferredProviders((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/onboarding", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          legalName,
          businessStructure,
          industry,
          website,
          supportEmail,
          phone,
          country,
          currency,
          timezone,
          taxIdLabel,
          taxIdValue,
          address: { line1, city, state, postalCode },
          preferredProviders,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error?.message || "Failed to save business profile");
      }
      await queryClient.invalidateQueries();
      toast.success("Business onboarding saved");
      router.push("/dashboard/integrations");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save onboarding");
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-[#E5E7EB]" />
        <div className="h-72 animate-pulse rounded-xl bg-[#FFFFFF] border border-[#E5E7EB]" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[#172033]">Business Onboarding</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Configure your global business profile, base reporting currency, timezone, and preferred payment providers.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setIndustry("Luxury Fashion & Couture Studio");
            setCountry("IN");
            setCurrency("INR");
            setTimezone("Asia/Kolkata");
            setTaxIdLabel("GSTIN");
            setPreferredProviders(["razorpay", "stripe", "paypal", "csv"]);
            toast.success("Applied Luxury Fashion & Couture preset");
          }}
        >
          Apply Luxury Fashion Preset
        </Button>
      </div>

      {/* Step Indicator */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { num: 1, title: "Business Identity", icon: Building2 },
          { num: 2, title: "Region, Currency & Tax", icon: Globe2 },
          { num: 3, title: "Providers & Review", icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = step === item.num;
          const done = step > item.num;
          return (
            <button
              key={item.num}
              type="button"
              onClick={() => setStep(item.num as 1 | 2 | 3)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors ${
                active
                  ? "border-[#635BFF] bg-[#635BFF]/5 text-[#172033]"
                  : "border-[#E5E7EB] bg-[#FFFFFF] text-[#64748B]"
              }`}
            >
              {done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A36A]" />
              ) : (
                <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#635BFF]" : ""}`} />
              )}
              <span className="truncate font-medium">
                {item.num}. {item.title}
              </span>
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {step === 1 && "Business Identity"}
            {step === 2 && "Region, Currency & Tax Settings"}
            {step === 3 && "Preferred Payment Providers"}
          </CardTitle>
          <CardDescription>
            {step === 1 && "Shown on customer invoices, payment links, and receipts."}
            {step === 2 &&
              "NYX keeps original transaction currencies and converts totals using your organization base currency and timezone."}
            {step === 3 &&
              "Note: Provider KYC and merchant approval are completed directly with your payment provider (Razorpay or Stripe), not through NYX."}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {step === 1 && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ob-name">Display Business Name</Label>
                  <Input id="ob-name" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-legal">Registered Legal Name (Optional)</Label>
                  <Input
                    id="ob-legal"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder="Used on formal tax invoices"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-structure">Legal Structure</Label>
                  <select
                    id="ob-structure"
                    value={businessStructure}
                    onChange={(e) => setBusinessStructure(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1 text-xs"
                  >
                    <option value="SOLE_PROPRIETORSHIP">Sole Proprietorship</option>
                    <option value="INDIVIDUAL">Individual / Freelancer</option>
                    <option value="PARTNERSHIP">Partnership</option>
                    <option value="PRIVATE_COMPANY">Private Company (LLC / Ltd / Pvt Ltd)</option>
                    <option value="PUBLIC_COMPANY">Public Company</option>
                    <option value="OTHER">Other Structure</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-industry">Industry</Label>
                  <Input
                    id="ob-industry"
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="e.g. Software, E-commerce, Consulting"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-email">Business Contact Email</Label>
                  <Input
                    id="ob-email"
                    type="email"
                    value={supportEmail}
                    onChange={(e) => setSupportEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-phone">International Phone</Label>
                  <Input
                    id="ob-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 415 555 0192"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ob-web">Website</Label>
                <Input
                  id="ob-web"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://example.com"
                />
              </div>
              <div className="flex justify-end">
                <Button type="button" onClick={() => setStep(2)}>
                  Continue <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ob-country">Primary Country / Market</Label>
                  <select
                    id="ob-country"
                    value={country}
                    onChange={(e) => handleCountryChange(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1 text-xs"
                  >
                    {COUNTRY_MARKET_PRESETS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-currency">Base Reporting Currency</Label>
                  <select
                    id="ob-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="flex h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1 text-xs"
                  >
                    {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name} ({c.decimals} decimals)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-tz">IANA Timezone</Label>
                  <Input
                    id="ob-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="America/New_York"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ob-tax-label">Tax Identifier Label (Optional)</Label>
                  <Input
                    id="ob-tax-label"
                    value={taxIdLabel}
                    onChange={(e) => setTaxIdLabel(e.target.value)}
                    placeholder="e.g. EIN, VAT, GSTIN, ABN, TRN"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-tax-val">Tax Registration ID (Optional)</Label>
                  <Input
                    id="ob-tax-val"
                    value={taxIdValue}
                    onChange={(e) => setTaxIdValue(e.target.value)}
                    placeholder="Displayed on customer invoices only"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="ob-addr1">Business Street Address</Label>
                  <Input id="ob-addr1" value={line1} onChange={(e) => setLine1(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ob-city">City</Label>
                  <Input id="ob-city" value={city} onChange={(e) => setCity(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ob-state">State / Region</Label>
                    <Input id="ob-state" value={state} onChange={(e) => setState(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ob-postal">Postal Code</Label>
                    <Input
                      id="ob-postal"
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button type="button" onClick={() => setStep(3)}>
                  Continue <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  {
                    id: "stripe",
                    name: "Stripe",
                    desc: "Global cards, Payment Links, Checkout & Balance Transactions",
                  },
                  {
                    id: "razorpay",
                    name: "Razorpay",
                    desc: "India & international Checkout, Payment Links, UPI QR & Settlements",
                  },
                  {
                    id: "csv",
                    name: "CSV Imports",
                    desc: "Import transactions, payouts, expenses & bank statements from any source",
                  },
                ].map((p) => {
                  const selected = preferredProviders.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProvider(p.id)}
                      className={`rounded-xl border p-3 text-left transition-colors ${
                        selected
                          ? "border-[#635BFF] bg-[#635BFF]/5"
                          : "border-[#E5E7EB] bg-[#FFFFFF]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#172033]">{p.name}</span>
                        {selected && <CheckCircle2 className="h-4 w-4 text-[#635BFF]" />}
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">{p.desc}</p>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs text-[#475569]">
                <strong>Summary:</strong> {name || "Unnamed Workspace"} ({country} · {currency} ·{" "}
                {timezone}). After saving, connect your API credentials or upload CSV files under{" "}
                <strong>Manage → Integrations</strong>.
              </div>

              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button type="button" disabled={saving || !name.trim()} onClick={handleSave}>
                  {saving ? "Saving..." : "Complete Onboarding"}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
