"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import { validateIfscFormat, validateIndianBankAccount } from "@/lib/security/kyc-validation";
import { QrCode, Building2, Save, CheckCircle2, ShieldCheck } from "lucide-react";
import { SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

interface ReceivingProfileDto {
  upiEnabled: boolean;
  upiVpa: string | null;
  upiPayeeName: string | null;
  bankTransferEnabled: boolean;
  bankName: string | null;
  bankBranch?: string | null;
  accountHolderName: string | null;
  accountNumber: string | null;
  ifscOrRoutingCode: string | null;
  ifscVerified?: boolean;
  pennyDropVerifiedName?: string | null;
  swiftOrBic: string | null;
  iban: string | null;
  bankCurrency: string;
  instructions: string | null;
}

export function ReceivingBankCard() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const { data, isLoading } = useQuery<{
    profile: ReceivingProfileDto;
    upiReady: boolean;
    bankReady: boolean;
  }>({
    queryKey: ["receiving-profile"],
    queryFn: async () => {
      const res = await fetch("/api/v1/receiving-accounts");
      if (!res.ok) throw new Error("Failed to load receiving accounts");
      return res.json();
    },
  });

  const [upiEnabled, setUpiEnabled] = useState(false);
  const [upiVpa, setUpiVpa] = useState("");
  const [upiPayeeName, setUpiPayeeName] = useState("");

  const [bankTransferEnabled, setBankTransferEnabled] = useState(false);
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifscOrRoutingCode, setIfscOrRoutingCode] = useState("");
  const [ifscVerified, setIfscVerified] = useState(false);
  const [pennyDropVerifiedName, setPennyDropVerifiedName] = useState("");
  const [verifyingBank, setVerifyingBank] = useState(false);
  const [bankVerifyMsg, setBankVerifyMsg] = useState<string | null>(null);
  const [swiftOrBic, setSwiftOrBic] = useState("");
  const [iban, setIban] = useState("");
  const [bankCurrency, setBankCurrency] = useState("INR");
  const bankCurrencyTouchedRef = useRef(false);
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (activeOrg?.currency && !data?.profile?.bankName && !bankCurrencyTouchedRef.current) {
      setBankCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency, data?.profile?.bankName]);

  useEffect(() => {
    const p = data?.profile;
    if (!p) return;
    setUpiEnabled(p.upiEnabled);
    setUpiVpa(p.upiVpa || "");
    setUpiPayeeName(p.upiPayeeName || "");
    setBankTransferEnabled(p.bankTransferEnabled);
    setBankName(p.bankName || "");
    setBankBranch(p.bankBranch || "");
    setAccountHolderName(p.accountHolderName || "");
    setAccountNumber(p.accountNumber || "");
    setIfscOrRoutingCode(p.ifscOrRoutingCode || "");
    setIfscVerified(Boolean(p.ifscVerified));
    setPennyDropVerifiedName(p.pennyDropVerifiedName || "");
    setSwiftOrBic(p.swiftOrBic || "");
    setIban(p.iban || "");
    setBankCurrency(p.bankCurrency || "INR");
    setInstructions(p.instructions || "");
  }, [data]);

  async function handleVerifyBank() {
    setVerifyingBank(true);
    setBankVerifyMsg(null);
    try {
      const res = await fetch("/api/v1/kyc/verify-bank-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountNumber: accountNumber.trim(),
          ifscCode: ifscOrRoutingCode.trim(),
          expectedHolderName: accountHolderName.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Verification failed");
      if (json.bankDetails?.bank) {
        setBankName(json.bankDetails.bank);
      }
      if (json.bankDetails?.branch) {
        setBankBranch(`${json.bankDetails.branch}, ${json.bankDetails.city}`);
      }
      setIfscVerified(Boolean(json.ifscVerified));
      if (json.registeredName) {
        setAccountHolderName(json.registeredName);
        setPennyDropVerifiedName(json.registeredName);
      }
      setBankVerifyMsg(json.message);
      toast.success(json.pennyDropVerified ? "Account holder & IFSC verified via NPCI!" : "IFSC & Bank branch verified!");
    } catch (err) {
      setIfscVerified(false);
      const msg = err instanceof Error ? err.message : "Could not verify IFSC / Bank Account";
      setBankVerifyMsg(msg);
      toast.error(msg);
    } finally {
      setVerifyingBank(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (bankTransferEnabled && bankCurrency.toUpperCase() === "INR") {
      const acct = validateIndianBankAccount(accountNumber);
      if (!acct.valid) {
        toast.error(acct.error || "Invalid Indian bank account number");
        return;
      }
      const ifscCheck = validateIfscFormat(ifscOrRoutingCode);
      if (!ifscCheck.valid) {
        toast.error(ifscCheck.error || "Invalid IFSC code");
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/receiving-accounts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upiEnabled,
          upiVpa: upiVpa.trim() || null,
          upiPayeeName: upiPayeeName.trim() || null,
          bankTransferEnabled,
          bankName: bankName.trim() || null,
          bankBranch: bankBranch.trim() || null,
          accountHolderName: accountHolderName.trim() || null,
          accountNumber: accountNumber.trim() || null,
          ifscOrRoutingCode: ifscOrRoutingCode.trim() || null,
          ifscVerified,
          pennyDropVerifiedName: pennyDropVerifiedName.trim() || null,
          swiftOrBic: swiftOrBic.trim() || null,
          iban: iban.trim() || null,
          bankCurrency,
          instructions: instructions.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save bank & UPI profile");
      toast.success("Receiving bank & UPI details saved");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["receiving-profile"] }),
        queryClient.invalidateQueries({ queryKey: ["qr-codes"] }),
        queryClient.invalidateQueries({ queryKey: ["payment-links"] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save receiving details");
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
              <Building2 className="h-4 w-4 text-[#635BFF]" /> Direct Receiving Bank &amp; Real UPI Setup
            </CardTitle>
            <CardDescription>
              Add your business UPI ID (VPA) to generate real scannable GPay/PhonePe/Paytm QR codes, and bank details for direct NEFT/IMPS/ACH/IBAN payment links.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {data?.upiReady && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-medium text-[#16A36A]">
                <CheckCircle2 className="h-3 w-3" /> Live UPI QR Ready
              </span>
            )}
            {data?.bankReady && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] px-2.5 py-0.5 font-medium text-[#4F46E5]">
                <CheckCircle2 className="h-3 w-3" /> Bank Transfer Ready
              </span>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-36 animate-pulse rounded-lg bg-[#F1F3F6]" />
        ) : (
          <form onSubmit={handleSave} className="space-y-5">
            {/* Direct UPI Section */}
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#172033]">
                  <QrCode className="h-4 w-4 text-[#635BFF]" />
                  <span>Direct UPI Receiving (India — Instant 0% Fee QR)</span>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#475569]">
                  <input
                    type="checkbox"
                    checked={upiEnabled}
                    onChange={(e) => setUpiEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#635BFF]"
                  />
                  Enable Direct UPI QR
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="recv-upi-vpa">Merchant / Business UPI ID (VPA)</Label>
                  <Input
                    id="recv-upi-vpa"
                    value={upiVpa}
                    onChange={(e) => setUpiVpa(e.target.value)}
                    placeholder="yourbusiness@okicici or mobile@ybl"
                    required={upiEnabled}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recv-upi-name">Payee Name (Shown in GPay / PhonePe)</Label>
                  <Input
                    id="recv-upi-name"
                    value={upiPayeeName}
                    onChange={(e) => setUpiPayeeName(e.target.value)}
                    placeholder="Acme Commerce Pvt Ltd"
                    required={upiEnabled}
                  />
                </div>
              </div>
            </div>

            {/* Direct Bank Transfer Section */}
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#172033]">
                  Bank Account Details (NEFT / IMPS / ACH / Wire / IBAN)
                </div>
                <label className="flex items-center gap-2 text-xs text-[#475569]">
                  <input
                    type="checkbox"
                    checked={bankTransferEnabled}
                    onChange={(e) => setBankTransferEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#635BFF]"
                  />
                  Show on Payment Links
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="recv-holder">Account Holder Name</Label>
                  <Input
                    id="recv-holder"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                    placeholder="Legal Business / Proprietor Name"
                    required={bankTransferEnabled}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recv-bank">Bank Name</Label>
                  <Input
                    id="recv-bank"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="HDFC Bank / Mercury / Chase"
                    required={bankTransferEnabled}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="recv-acct">Account Number</Label>
                  <Input
                    id="recv-acct"
                    value={accountNumber}
                    onChange={(e) => {
                      setAccountNumber(e.target.value);
                      setPennyDropVerifiedName("");
                    }}
                    placeholder="50200012345678"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recv-ifsc">IFSC / Routing / Sort Code</Label>
                  <div className="flex gap-1.5">
                    <Input
                      id="recv-ifsc"
                      value={ifscOrRoutingCode}
                      onChange={(e) => {
                        setIfscOrRoutingCode(e.target.value.toUpperCase());
                        setIfscVerified(false);
                      }}
                      placeholder="HDFC0000123"
                    />
                    {bankCurrency === "INR" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={verifyingBank || !accountNumber.trim() || !ifscOrRoutingCode.trim()}
                        onClick={handleVerifyBank}
                      >
                        <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                        {verifyingBank ? "..." : "Verify"}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recv-curr">Receiving Currency</Label>
                  <Select
                    id="recv-curr"
                    value={bankCurrency}
                    onChange={(e) => {
                      bankCurrencyTouchedRef.current = true;
                      setBankCurrency(e.target.value);
                    }}
                  >
                    {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({c.symbol.trim()})
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {(bankBranch || bankVerifyMsg || pennyDropVerifiedName) && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-[11px] text-[#475569]">
                  {pennyDropVerifiedName && (
                    <div className="font-semibold text-[#16A36A]">
                      NPCI Penny-Drop Registered Account Holder: {pennyDropVerifiedName}
                    </div>
                  )}
                  {bankBranch && (
                    <div className="font-medium text-[#172033]">
                      Verified Branch: {bankBranch}
                    </div>
                  )}
                  {bankVerifyMsg && <div className="mt-0.5">{bankVerifyMsg}</div>}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="recv-iban">IBAN (Optional — EU / UK / UAE)</Label>
                  <Input
                    id="recv-iban"
                    value={iban}
                    onChange={(e) => setIban(e.target.value)}
                    placeholder="GB29 NWBK 6016 1331 9268 19"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="recv-swift">SWIFT / BIC (Optional)</Label>
                  <Input
                    id="recv-swift"
                    value={swiftOrBic}
                    onChange={(e) => setSwiftOrBic(e.target.value)}
                    placeholder="HDFCINBB or CHASUS33"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="recv-inst">Transfer Instructions (Optional)</Label>
                <Input
                  id="recv-inst"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Include your payment reference in transfer remarks and submit your UTR."
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-[#64748B]">
                Direct UPI &amp; bank payments settle straight into your bank account; confirm via UTR or bank statement CSV import.
              </p>
              <Button type="submit" disabled={saving}>
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Receiving Details"}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
