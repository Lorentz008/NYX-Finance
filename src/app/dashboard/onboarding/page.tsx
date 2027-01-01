"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Globe2, Building2, ShieldCheck, ArrowRight, AlertCircle } from "lucide-react";
import { COUNTRY_MARKET_PRESETS, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import {
  validateAadhaarNumber,
  validateGstin,
  validateIfscFormat,
  validateIndianBankAccount,
  validatePanNumber,
} from "@/lib/security/kyc-validation";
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
      kycProfile?: {
        pan?: string;
        gstin?: string;
        aadhaarMasked?: string;
      };
      receivingProfile?: {
        bankName?: string;
        bankBranch?: string;
        accountHolderName?: string;
        accountNumber?: string;
        ifscOrRoutingCode?: string;
      };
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
  const [panNumber, setPanNumber] = useState("");
  const [gstin, setGstin] = useState("");
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [savedAadhaarMasked, setSavedAadhaarMasked] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankIfscCode, setBankIfscCode] = useState("");
  const [bankAccountHolderName, setBankAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [verifyingBank, setVerifyingBank] = useState(false);
  const [bankCheckMessage, setBankCheckMessage] = useState<string | null>(null);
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
    if (o.address?.kycProfile?.pan) setPanNumber(o.address.kycProfile.pan);
    if (o.address?.kycProfile?.gstin) setGstin(o.address.kycProfile.gstin);
    if (o.address?.kycProfile?.aadhaarMasked) setSavedAadhaarMasked(o.address.kycProfile.aadhaarMasked);
    if (o.address?.receivingProfile) {
      const rp = o.address.receivingProfile;
      if (rp.accountNumber) setBankAccountNumber(rp.accountNumber);
      if (rp.ifscOrRoutingCode) setBankIfscCode(rp.ifscOrRoutingCode);
      if (rp.accountHolderName) setBankAccountHolderName(rp.accountHolderName);
      if (rp.bankName) setBankName(rp.bankName);
      if (rp.bankBranch) setBankBranch(rp.bankBranch);
    }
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

  const isIndiaKyc = country === "IN";
  const panValidation = panNumber.trim() ? validatePanNumber(panNumber) : null;
  const gstinValidation = gstin.trim() ? validateGstin(gstin, panNumber) : null;
  const aadhaarValidation = aadhaarNumber.trim() ? validateAadhaarNumber(aadhaarNumber) : null;
  const acctValidation = bankAccountNumber.trim()
    ? validateIndianBankAccount(bankAccountNumber)
    : null;
  const ifscValidation = bankIfscCode.trim() ? validateIfscFormat(bankIfscCode) : null;

  const indiaKycCompleteAndValid =
    !isIndiaKyc ||
    (Boolean(panValidation?.valid) &&
      (Boolean(aadhaarValidation?.valid) || Boolean(savedAadhaarMasked && !aadhaarNumber.trim())) &&
      (!gstin.trim() || Boolean(gstinValidation?.valid)) &&
      Boolean(acctValidation?.valid) &&
      Boolean(ifscValidation?.valid) &&
      Boolean(bankAccountHolderName.trim()) &&
      Boolean(bankName.trim()));

  async function handleVerifyOnboardingBank() {
    setVerifyingBank(true);
    setBankCheckMessage(null);
    try {
      const res = await fetch("/api/v1/kyc/verify-bank-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountNumber: bankAccountNumber.trim(),
          ifscCode: bankIfscCode.trim(),
          expectedHolderName: bankAccountHolderName.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not verify IFSC / Bank Account");
      if (json.bankDetails?.bank) setBankName(json.bankDetails.bank);
      if (json.bankDetails?.branch) setBankBranch(`${json.bankDetails.branch}, ${json.bankDetails.city}`);
      if (json.registeredName) setBankAccountHolderName(json.registeredName);
      setBankCheckMessage(json.message);
      toast.success(json.pennyDropVerified ? "NPCI Penny-Drop verified account holder!" : "RBI IFSC & bank branch verified!");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bank verification failed";
      setBankCheckMessage(msg);
      toast.error(msg);
    } finally {
      setVerifyingBank(false);
    }
  }

  async function handleSave() {
    if (!indiaKycCompleteAndValid) {
      toast.error("Complete valid Indian PAN, Aadhaar, and Bank/IFSC details before finishing.");
      setStep(2);
      return;
    }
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
          taxIdValue: gstin.trim() || panNumber.trim() || taxIdValue,
          address: { line1, city, state, postalCode },
          preferredProviders,
          strictKycRequired: isIndiaKyc && !savedAadhaarMasked,
          panNumber: panNumber.trim() || undefined,
          gstin: gstin.trim() || undefined,
          aadhaarNumber: aadhaarNumber.trim() || undefined,
          bankAccountNumber: bankAccountNumber.trim() || undefined,
          bankIfscCode: bankIfscCode.trim() || undefined,
          bankAccountHolderName: bankAccountHolderName.trim() || undefined,
          bankName: bankName.trim() || undefined,
          bankBranch: bankBranch.trim() || undefined,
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

              {isIndiaKyc && (
                <div className="space-y-4 rounded-xl border border-[#635BFF]/25 bg-[#F8F9FF] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#172033]">
                      Authentic Indian Business KYC &amp; Bank Verification (Required for India)
                    </div>
                    <span className="text-[11px] text-[#64748B]">
                      Strict PAN, Aadhaar Verhoeff, GSTIN &amp; RBI IFSC checks enforced
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="ob-pan">Business / Proprietor PAN *</Label>
                      <Input
                        id="ob-pan"
                        value={panNumber}
                        onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                        placeholder="AABCP1234D"
                        className="bg-white font-mono uppercase"
                      />
                      {panValidation && (
                        <p className={`text-[11px] ${panValidation.valid ? "text-[#16A36A]" : "text-[#DC4545]"}`}>
                          {panValidation.valid ? `Valid (${panValidation.entityType})` : panValidation.error}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="ob-aadhaar">
                        Signatory Aadhaar * {savedAadhaarMasked ? `(${savedAadhaarMasked})` : ""}
                      </Label>
                      <Input
                        id="ob-aadhaar"
                        value={aadhaarNumber}
                        onChange={(e) => setAadhaarNumber(e.target.value)}
                        placeholder={savedAadhaarMasked || "12-digit UIDAI number"}
                        className="bg-white font-mono"
                      />
                      {aadhaarValidation && (
                        <p className={`text-[11px] ${aadhaarValidation.valid ? "text-[#16A36A]" : "text-[#DC4545]"}`}>
                          {aadhaarValidation.valid ? `Verhoeff Verified (${aadhaarValidation.masked})` : aadhaarValidation.error}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="ob-gstin">GSTIN (Optional · Auto-matches PAN)</Label>
                      <Input
                        id="ob-gstin"
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value.toUpperCase())}
                        placeholder="27AABCP1234D1Z5"
                        className="bg-white font-mono uppercase"
                      />
                      {gstinValidation && (
                        <p className={`text-[11px] ${gstinValidation.valid ? "text-[#16A36A]" : "text-[#DC4545]"}`}>
                          {gstinValidation.valid ? "GSTIN Checksum & PAN Verified" : gstinValidation.error}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 border-t border-[#E5E7EB] pt-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="ob-acct">Settlement Bank Account Number *</Label>
                      <Input
                        id="ob-acct"
                        value={bankAccountNumber}
                        onChange={(e) => setBankAccountNumber(e.target.value)}
                        placeholder="9 to 18 digits"
                        className="bg-white font-mono"
                      />
                      {acctValidation && !acctValidation.valid && (
                        <p className="text-[11px] text-[#DC4545]">{acctValidation.error}</p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="ob-ifsc">IFSC Code * (Auto-fetches Bank &amp; Branch)</Label>
                      <div className="flex gap-2">
                        <Input
                          id="ob-ifsc"
                          value={bankIfscCode}
                          onChange={(e) => setBankIfscCode(e.target.value.toUpperCase())}
                          placeholder="HDFC0000123"
                          className="bg-white font-mono uppercase"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={verifyingBank || !acctValidation?.valid || !ifscValidation?.valid}
                          onClick={handleVerifyOnboardingBank}
                        >
                          {verifyingBank ? "Checking..." : "Verify Bank"}
                        </Button>
                      </div>
                      {ifscValidation && !ifscValidation.valid && (
                        <p className="text-[11px] text-[#DC4545]">{ifscValidation.error}</p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="ob-holder">Bank Account Holder Name *</Label>
                      <Input
                        id="ob-holder"
                        value={bankAccountHolderName}
                        onChange={(e) => setBankAccountHolderName(e.target.value)}
                        placeholder="Legal account holder name"
                        className="bg-white"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="ob-bankname">Bank Name {bankBranch ? `(${bankBranch})` : "*"}</Label>
                      <Input
                        id="ob-bankname"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        placeholder="Auto-filled on IFSC verify"
                        className="bg-white"
                      />
                    </div>
                  </div>

                  {bankCheckMessage && (
                    <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-[11px] text-[#475569]">
                      {bankCheckMessage}
                    </div>
                  )}

                  {!indiaKycCompleteAndValid && (
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#D97706]">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      Complete valid PAN, Verhoeff-verified Aadhaar, Bank Account Number, IFSC, Bank Name &amp; Account Holder Name to proceed.
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button
                  type="button"
                  disabled={!indiaKycCompleteAndValid}
                  onClick={() => setStep(3)}
                >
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
                <Button
                  type="button"
                  disabled={saving || !name.trim() || !indiaKycCompleteAndValid}
                  onClick={handleSave}
                >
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
