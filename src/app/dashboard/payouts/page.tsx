"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Download, Send, UserPlus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { DemoBanner, EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MakerCheckerPanel } from "@/components/dashboard/maker-checker-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { formatDate } from "@/lib/utils";

interface BeneficiaryRow {
  id: string;
  name: string;
  accountType: string;
  accountMask: string;
  ifscCode: string | null;
  bankName: string | null;
}

interface PayoutRow {
  id: string;
  amountMinor: number;
  feeMinor: number;
  currency: string;
  mode: string;
  purpose: string;
  status: string;
  utr: string | null;
  failureReason: string | null;
  createdAt: string;
  beneficiary: BeneficiaryRow;
}

export default function PayoutsPage() {
  const queryClient = useQueryClient();
  const [benOpen, setBenOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [confirmPayoutOpen, setConfirmPayoutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [bName, setBName] = useState("");
  const [bType, setBType] = useState<"BANK_ACCOUNT" | "UPI_VPA">("BANK_ACCOUNT");
  const [bAcct, setBAcct] = useState("");
  const [bIfsc, setBIfsc] = useState("HDFC0001204");
  const [bBank, setBBank] = useState("HDFC Bank");

  const [pBenId, setPBenId] = useState("");
  const [pAmt, setPAmt] = useState("5000.00");
  const [pMode, setPMode] = useState("IMPS");
  const [pPurpose, setPPurpose] = useState("vendor_payout");
  const [pOutcome, setPOutcome] = useState<"queued" | "processed" | "failed">("processed");
  const [pRail, setPRail] = useState<"SANDBOX" | "RAZORPAYX" | "STRIPE">("SANDBOX");
  const [pTdsSection, setPTdsSection] = useState<"NONE" | "194C_1" | "194C_2" | "194J_10" | "194H_5">("NONE");
  const [pRpxAccount, setPRpxAccount] = useState("");
  const [pRpxFundAcct, setPRpxFundAcct] = useState("");
  const [pRawAcctOrVpa, setPRawAcctOrVpa] = useState("");
  const [pStripeDest, setPStripeDest] = useState("");

  const { data: benData } = useQuery<{ beneficiaries: BeneficiaryRow[] }>({
    queryKey: ["beneficiaries"],
    queryFn: async () => (await fetch("/api/v1/beneficiaries")).json(),
  });

  const { data: payData, isLoading } = useQuery<{ payouts: PayoutRow[] }>({
    queryKey: ["payouts"],
    queryFn: async () => (await fetch("/api/v1/payouts")).json(),
  });

  const beneficiaries = benData?.beneficiaries ?? [];
  const payouts = payData?.payouts ?? [];

  async function handleAddBeneficiary(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/beneficiaries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: bName,
          accountType: bType,
          accountNumberOrVpa: bAcct,
          ifscCode: bType === "BANK_ACCOUNT" ? bIfsc : undefined,
          bankName: bBank,
        }),
      });
      if (!res.ok) throw new Error("Failed to add beneficiary");
      toast.success("Beneficiary saved (account masked)");
      setBenOpen(false);
      setBName("");
      setBAcct("");
      queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    } catch {
      toast.error("Error saving beneficiary");
    } finally {
      setBusy(false);
    }
  }

  async function executePayout() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/payouts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `payout_${Date.now()}`,
        },
        body: JSON.stringify({
          beneficiaryId: pBenId || beneficiaries[0]?.id,
          amountMinor: parseMajorToMinor(pAmt),
          mode: pMode,
          purpose: pPurpose,
          tdsSection: pTdsSection,
          executionRail: pRail,
          razorpayxAccountNumber: pRail === "RAZORPAYX" ? pRpxAccount.trim() || undefined : undefined,
          razorpayxFundAccountId: pRail === "RAZORPAYX" ? pRpxFundAcct.trim() || undefined : undefined,
          accountNumberOrVpa: pRail === "RAZORPAYX" ? pRawAcctOrVpa.trim() || undefined : undefined,
          stripeDestinationAccountId: pRail === "STRIPE" ? pStripeDest.trim() || undefined : undefined,
          simulateOutcome: pOutcome,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Payout failed");
      toast.success(
        json.payout.isSimulated
          ? `Simulated payout ${json.payout.status.toLowerCase()}`
          : `Live payout submitted (${json.payout.status.toLowerCase()})`
      );
      setConfirmPayoutOpen(false);
      setPayOpen(false);
      queryClient.invalidateQueries({ queryKey: ["payouts"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error creating payout");
    } finally {
      setBusy(false);
    }
  }

  async function transitionPayout(id: string, status: "PROCESSED" | "FAILED" | "REVERSED") {
    const res = await fetch(`/api/v1/payouts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      toast.success(`Payout marked ${status}`);
      queryClient.invalidateQueries({ queryKey: ["payouts"] });
    }
  }

  async function decideApproval(
    id: string,
    approvalAction: "APPROVE" | "REJECT",
    status: "PROCESSED" | "FAILED"
  ) {
    const res = await fetch(`/api/v1/payouts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, approvalAction }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json?.error?.message || "Approval action blocked");
      return;
    }
    toast.success(
      approvalAction === "APPROVE"
        ? "Dual-control payout approved and released"
        : "Dual-control payout rejected"
    );
    queryClient.invalidateQueries({ queryKey: ["payouts"] });
  }

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">
            Payouts &amp; Beneficiaries
          </h1>
          <p className="text-xs text-[#64748B]">
            Simulated disbursements in test mode. Mock integration never initiates actual bank transfers.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" asChild>
            <a href="/api/v1/reports/export?type=payouts">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setBenOpen(true)}>
            <UserPlus className="h-3.5 w-3.5" /> Add beneficiary
          </Button>
          <Button size="sm" onClick={() => setPayOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Create payout
          </Button>
        </div>
      </div>

      {/* Maker-Checker Policy */}
      <MakerCheckerPanel />

      {/* Beneficiaries */}
      <div className="grid gap-4 md:grid-cols-3">
        {beneficiaries.map((b) => (
          <Card key={b.id}>
            <CardHeader className="pb-1.5">
              <CardTitle className="text-sm">{b.name}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-[#64748B]">
              <div className="font-mono font-medium text-[#172033]">{b.accountMask}</div>
              <div className="mt-1">
                {b.bankName} {b.ifscCode ? `· ${b.ifscCode}` : ""}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
      ) : payouts.length === 0 ? (
        <EmptyState
          icon={Send}
          title="No payouts queued"
          description="Add a beneficiary and initiate a simulated payout request."
          action={<Button onClick={() => setPayOpen(true)}>Create payout</Button>}
        />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-2.5">Beneficiary</th>
                  <th className="px-4 py-2.5">Mode &amp; Purpose</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">UTR / Notes</th>
                  <th className="px-4 py-2.5">Created</th>
                  <th className="px-4 py-2.5 text-right">Simulate State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {payouts.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{p.beneficiary.name}</div>
                      <div className="font-mono text-[11px] text-[#64748B]">
                        {p.beneficiary.accountMask}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{p.mode}</div>
                      <div className="text-[11px] text-[#64748B]">{p.purpose}</div>
                    </td>
                    <td className="nyx-num px-4 py-2.5 font-semibold text-[#172033]">
                      {formatMoney(p.amountMinor, p.currency)}
                    </td>
                    <td className="px-4 py-2.5">
                      {p.failureReason?.startsWith("MAKER_CHECKER_PENDING_APPROVAL:") ? (
                        <StatusBadge status="PENDING_APPROVAL" />
                      ) : (
                        <StatusBadge status={p.status} />
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#64748B]">
                      {p.failureReason?.startsWith("MAKER_CHECKER_PENDING_APPROVAL:")
                        ? "Awaiting Checker Approval"
                        : p.utr || p.failureReason || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{formatDate(p.createdAt, true)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {p.failureReason?.startsWith("MAKER_CHECKER_PENDING_APPROVAL:") ? (
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            variant="success"
                            onClick={() => decideApproval(p.id, "APPROVE", "PROCESSED")}
                          >
                            Approve &amp; Release
                          </Button>
                          <Button
                            size="sm"
                            variant="danger-outline"
                            onClick={() => decideApproval(p.id, "REJECT", "FAILED")}
                          >
                            Reject
                          </Button>
                        </div>
                      ) : (
                        (p.status === "QUEUED" || p.status === "PROCESSING") && (
                          <div className="inline-flex gap-1.5">
                            <Button
                              size="sm"
                              variant="success"
                              onClick={() => transitionPayout(p.id, "PROCESSED")}
                            >
                              Process
                            </Button>
                            <Button
                              size="sm"
                              variant="danger-outline"
                              onClick={() => transitionPayout(p.id, "FAILED")}
                            >
                              Fail
                            </Button>
                          </div>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Add Beneficiary Modal */}
      <Dialog open={benOpen} onOpenChange={setBenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Beneficiary</DialogTitle>
            <DialogDescription>Account details are masked immediately before storage.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddBeneficiary} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Beneficiary Name</Label>
              <Input value={bName} onChange={(e) => setBName(e.target.value)} required />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Account Type</Label>
                <Select
                  value={bType}
                  onChange={(e) => setBType(e.target.value as "BANK_ACCOUNT" | "UPI_VPA")}
                >
                  <option value="BANK_ACCOUNT">Bank Account</option>
                  <option value="UPI_VPA">UPI VPA</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{bType === "UPI_VPA" ? "UPI VPA" : "Account Number"}</Label>
                <Input value={bAcct} onChange={(e) => setBAcct(e.target.value)} required />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Bank Name</Label>
                <Input value={bBank} onChange={(e) => setBBank(e.target.value)} />
              </div>
              {bType === "BANK_ACCOUNT" && (
                <div className="space-y-1.5">
                  <Label>IFSC Code</Label>
                  <Input value={bIfsc} onChange={(e) => setBIfsc(e.target.value)} />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setBenOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Save Beneficiary</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Payout Modal */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Simulated Payout</DialogTitle>
            <DialogDescription>Sandbox only — never sends real bank transfers.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setConfirmPayoutOpen(true);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label>Beneficiary</Label>
              <Select value={pBenId || beneficiaries[0]?.id || ""} onChange={(e) => setPBenId(e.target.value)}>
                {beneficiaries.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.accountMask})
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Amount</Label>
                <Input value={pAmt} onChange={(e) => setPAmt(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Transfer Mode</Label>
                <Select value={pMode} onChange={(e) => setPMode(e.target.value)}>
                  <option value="IMPS">IMPS</option>
                  <option value="NEFT">NEFT</option>
                  <option value="RTGS">RTGS</option>
                  <option value="UPI">UPI</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Execution Rail</Label>
              <Select
                value={pRail}
                onChange={(e) => setPRail(e.target.value as "SANDBOX" | "RAZORPAYX" | "STRIPE")}
              >
                <option value="SANDBOX">Sandbox Simulation (Test Ledger Only)</option>
                <option value="RAZORPAYX">Live RazorpayX Payout (IMPS / NEFT / UPI)</option>
                <option value="STRIPE">Live Stripe Transfer / Payout</option>
              </Select>
            </div>
            {pRail === "RAZORPAYX" && (
              <div className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                <div className="space-y-1.5">
                  <Label>RazorpayX Account Number (optional if env set)</Label>
                  <Input
                    value={pRpxAccount}
                    onChange={(e) => setPRpxAccount(e.target.value)}
                    placeholder="23232300..."
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Fund Account ID (fa_...) or Full Account/VPA</Label>
                  <Input
                    value={pRpxFundAcct}
                    onChange={(e) => setPRpxFundAcct(e.target.value)}
                    placeholder="fa_... (leave blank to register below)"
                  />
                </div>
                {!pRpxFundAcct.trim() && (
                  <div className="space-y-1.5">
                    <Label>Beneficiary Full Account Number or UPI VPA</Label>
                    <Input
                      value={pRawAcctOrVpa}
                      onChange={(e) => setPRawAcctOrVpa(e.target.value)}
                      placeholder="Account number or name@upi"
                    />
                  </div>
                )}
              </div>
            )}
            {pRail === "STRIPE" && (
              <div className="space-y-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                <Label>Stripe Connected Destination Account ID (Optional)</Label>
                <Input
                  value={pStripeDest}
                  onChange={(e) => setPStripeDest(e.target.value)}
                  placeholder="acct_... (blank = bank payout from balance)"
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Purpose</Label>
                <Input value={pPurpose} onChange={(e) => setPPurpose(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Indian TDS Auto-Withholding</Label>
                <Select
                  value={pTdsSection}
                  onChange={(e) =>
                    setPTdsSection(
                      e.target.value as "NONE" | "194C_1" | "194C_2" | "194J_10" | "194H_5"
                    )
                  }
                >
                  <option value="NONE">No TDS Deduction (0%)</option>
                  <option value="194C_1">194C Contractor / Karigar (1%)</option>
                  <option value="194C_2">194C Company Vendor (2%)</option>
                  <option value="194H_5">194H Commission / Reseller (5%)</option>
                  <option value="194J_10">194J Stylist / Professional (10%)</option>
                </Select>
              </div>
            </div>
            {pRail === "SANDBOX" && (
              <div className="space-y-1.5">
                <Label>Sandbox Outcome</Label>
                <Select
                  value={pOutcome}
                  onChange={(e) => setPOutcome(e.target.value as "queued" | "processed" | "failed")}
                >
                  <option value="processed">Processed (Instant Demo)</option>
                  <option value="queued">Queued (Pending)</option>
                  <option value="failed">Failed (Simulated Error)</option>
                </Select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || beneficiaries.length === 0}>Review Payout</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmPayoutOpen}
        onOpenChange={setConfirmPayoutOpen}
        title="Confirm Simulated Payout"
        description={`Initiate a simulated ${pMode} payout of ${pAmt} (${pPurpose})? No live bank transfer occurs in Test Mode.`}
        confirmLabel="Queue Payout"
        variant="default"
        loading={busy}
        onConfirm={executePayout}
      />
    </div>
  );
}
