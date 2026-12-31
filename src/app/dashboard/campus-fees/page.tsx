"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveOrganization } from "@/lib/hooks/use-active-organization";
import {
  GraduationCap,
  Upload,
  Plus,
  Copy,
  ExternalLink,
  Mail,
  MessageCircle,
  Download,
  Building2,
  CheckCircle2,
  AlertCircle,
  Search,
  Send,
  FileSpreadsheet,
  Sliders,
} from "lucide-react";
import {
  formatMoney,
  parseMajorToMinor,
  SUPPORTED_CURRENCIES,
} from "@nyx/financial-core";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  generateStudentFeeCsvTemplate,
  parseStudentRosterCsv,
  type CampusFeeSummaryBucket,
} from "@/lib/campus/fee-campaigns";

interface CampusCampaign {
  campaignId: string;
  campaignTitle: string;
  academicTerm: string;
  studentCount: number;
  totalBilledMinor: number;
  totalCollectedMinor: number;
  currency: string;
}

interface CampusFeeRecord {
  id: string;
  invoiceNumber: string;
  campaignId: string;
  campaignTitle: string;
  academicTerm: string;
  rollNumber: string;
  program: string;
  batch: string;
  feeChannel: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  amountMinor: number;
  amountPaidMinor: number;
  pendingMinor: number;
  invoiceStatus: string;
  isOverdue: boolean;
  isSimulated: boolean;
  dueAt: string | null;
  payUrl: string | null;
  whatsappReminderUrl: string | null;
  items: Array<{ id: string; description: string; lineTotalMinor: number }>;
  pendingUtrs: Array<{
    id: string;
    utr: string;
    amountMinor: number;
    method: string | null;
  }>;
}

interface CampusFeesResponse {
  campaigns: CampusCampaign[];
  records: CampusFeeRecord[];
  summaryByCurrency: CampusFeeSummaryBucket[];
  receivingReadiness: {
    upiReady: boolean;
    upiVpa: string | null;
    bankReady: boolean;
    bankName: string | null;
    connectedProviders: Array<{
      id: string;
      provider: string;
      displayName: string;
      mode: string;
    }>;
  };
}

export default function CampusFeesPage() {
  const queryClient = useQueryClient();
  const activeOrg = useActiveOrganization();
  const [campaignFilter, setCampaignFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  const [rolloutOpen, setRolloutOpen] = useState(false);
  const [rolloutTab, setRolloutTab] = useState<"bulk" | "single">("bulk");
  const [campaignTitle, setCampaignTitle] = useState("Odd Semester Tuition & Hostel Fee");
  const [academicTerm, setAcademicTerm] = useState("2026-27");
  const [currency, setCurrency] = useState("INR");
  const currencyInitializedRef = useRef(false);

  useEffect(() => {
    if (activeOrg?.currency && !currencyInitializedRef.current) {
      currencyInitializedRef.current = true;
      setCurrency(activeOrg.currency);
    }
  }, [activeOrg?.currency]);
  const [dueAt, setDueAt] = useState("");
  const [allowPartial, setAllowPartial] = useState(true);
  const [channelChoice, setChannelChoice] = useState("__DIRECT_BANK_UPI__");

  // Bulk CSV state
  const [csvText, setCsvText] = useState(() => generateStudentFeeCsvTemplate("INR"));

  // Single student form state
  const [rollNumber, setRollNumber] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [studentPhone, setStudentPhone] = useState("");
  const [program, setProgram] = useState("B.Tech CSE");
  const [batch, setBatch] = useState("2026");
  const [tuitionMajor, setTuitionMajor] = useState("150000");
  const [hostelMajor, setHostelMajor] = useState("40000");
  const [examMajor, setExamMajor] = useState("5000");
  const [waiverMajor, setWaiverMajor] = useState("0");

  const [submitting, setSubmitting] = useState(false);
  const [remindingId, setRemindingId] = useState<string | null>(null);
  const [bulkReminding, setBulkReminding] = useState(false);

  // Automation rules state
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoRemindEnabled, setAutoRemindEnabled] = useState(false);
  const [remindDaysBeforeDue, setRemindDaysBeforeDue] = useState("3");
  const [remindOnOverdue, setRemindOnOverdue] = useState(true);
  const [autoLateFeeEnabled, setAutoLateFeeEnabled] = useState(false);
  const [lateFeeDailyMajor, setLateFeeDailyMajor] = useState("100");
  const [lateFeeCapMajor, setLateFeeCapMajor] = useState("5000");
  const [autoBusy, setAutoBusy] = useState(false);

  useQuery({
    queryKey: ["campus-automation"],
    queryFn: async () => {
      const res = await fetch("/api/v1/campus-fees/automation");
      if (!res.ok) return null;
      const json = await res.json();
      const c = json.config;
      if (c) {
        setAutoRemindEnabled(Boolean(c.autoRemindEnabled));
        setRemindDaysBeforeDue(String(c.remindDaysBeforeDue ?? 3));
        setRemindOnOverdue(c.remindOnOverdue !== false);
        setAutoLateFeeEnabled(Boolean(c.autoLateFeeEnabled));
        setLateFeeDailyMajor(String((c.lateFeeDailyMinor || 0) / 100));
        setLateFeeCapMajor(String((c.lateFeeCapMinor || 0) / 100));
      }
      return json;
    },
  });

  async function handleSaveAutomation(e: React.FormEvent) {
    e.preventDefault();
    setAutoBusy(true);
    try {
      const dailyMinor = lateFeeDailyMajor.trim()
        ? parseMajorToMinor(lateFeeDailyMajor, currency, { allowZero: true })
        : 0;
      const capMinor = lateFeeCapMajor.trim()
        ? parseMajorToMinor(lateFeeCapMajor, currency, { allowZero: true })
        : 0;

      const res = await fetch("/api/v1/campus-fees/automation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          autoRemindEnabled,
          remindDaysBeforeDue: Number.parseInt(remindDaysBeforeDue, 10) || 3,
          remindOnOverdue,
          autoLateFeeEnabled,
          lateFeeDailyMinor: dailyMinor,
          lateFeeCapMinor: capMinor,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save automation rules");
      toast.success("Scheduled reminder & late-fee rules saved");
      setAutoOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["campus-automation"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save rules");
    } finally {
      setAutoBusy(false);
    }
  }

  async function handleRunAutomationNow() {
    setAutoBusy(true);
    try {
      const res = await fetch("/api/v1/campus-fees/automation/run", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to run automation");
      toast.success(
        `Scanned ${json.scannedInvoices} invoices: applied ${json.lateFeesAppliedCount} late fee(s), sent ${json.remindersSentCount} email & ${json.whatsappDeliveredCount} WhatsApp notice(s).`
      );
      await queryClient.invalidateQueries({ queryKey: ["campus-fees"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Automation execution failed");
    } finally {
      setAutoBusy(false);
    }
  }

  const { data, isLoading } = useQuery<CampusFeesResponse>({
    queryKey: ["campus-fees", campaignFilter, statusFilter, search],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (campaignFilter !== "ALL") qs.set("campaignId", campaignFilter);
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/v1/campus-fees?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed to load campus fee ledger");
      return res.json();
    },
  });

  const parsedCsv = useMemo(
    () => parseStudentRosterCsv(csvText, currency),
    [csvText, currency]
  );

  const readiness = data?.receivingReadiness;
  const directBankReady = Boolean(readiness?.upiReady || readiness?.bankReady);

  function handleDownloadTemplate() {
    const content = generateStudentFeeCsvTemplate(currency);
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "nyx-student-fee-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  }

  async function handleRolloutSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      let studentsPayload;
      if (rolloutTab === "bulk") {
        if (parsedCsv.errors.length > 0) {
          throw new Error(parsedCsv.errors[0]);
        }
        if (parsedCsv.students.length === 0) {
          throw new Error("Add at least one valid student row in CSV.");
        }
        studentsPayload = parsedCsv.students;
      } else {
        const tuitionMinor = tuitionMajor.trim()
          ? parseMajorToMinor(tuitionMajor, currency, { allowZero: true })
          : 0;
        const hostelMinor = hostelMajor.trim()
          ? parseMajorToMinor(hostelMajor, currency, { allowZero: true })
          : 0;
        const examMinor = examMajor.trim()
          ? parseMajorToMinor(examMajor, currency, { allowZero: true })
          : 0;
        const waiverMinor = waiverMajor.trim()
          ? parseMajorToMinor(waiverMajor, currency, { allowZero: true })
          : 0;
        studentsPayload = [
          {
            rollNumber: rollNumber.trim(),
            name: studentName.trim(),
            email: studentEmail.trim(),
            phone: studentPhone.trim(),
            program: program.trim(),
            batch: batch.trim(),
            tuitionMinor,
            hostelMinor,
            examMinor,
            otherMinor: 0,
            waiverMinor,
          },
        ];
      }

      const isDirect = channelChoice === "__DIRECT_BANK_UPI__";
      const isSandbox = channelChoice === "__SANDBOX__";

      const res = await fetch("/api/v1/campus-fees/rollout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaignTitle,
          academicTerm,
          currency,
          dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
          allowPartial,
          feeChannel: isDirect ? "DIRECT_BANK_UPI" : isSandbox ? "SANDBOX" : "PROVIDER",
          providerConnectionId: isDirect || isSandbox ? undefined : channelChoice,
          students: studentsPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || "Failed to roll out fees");
      }

      toast.success(
        `Generated ${json.createdCount} student fee link${json.createdCount === 1 ? "" : "s"}${
          json.skippedCount > 0 ? ` (${json.skippedCount} duplicate skipped)` : ""
        }`
      );
      setRolloutOpen(false);
      setRollNumber("");
      setStudentName("");
      setStudentEmail("");
      setStudentPhone("");
      await queryClient.invalidateQueries({ queryKey: ["campus-fees"] });
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
      await queryClient.invalidateQueries({ queryKey: ["payment-links"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not roll out fees");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemindSingle(invoiceId: string) {
    setRemindingId(invoiceId);
    try {
      const res = await fetch("/api/v1/campus-fees/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Reminder failed");
      toast.success(
        json.deliveredCount > 0
          ? "Fee reminder email sent to student"
          : "Reminder logged (configure RESEND_API_KEY for live email delivery)"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send reminder");
    } finally {
      setRemindingId(null);
    }
  }

  async function handleRemindCampaign() {
    const targetCampaign =
      campaignFilter !== "ALL" ? campaignFilter : data?.campaigns[0]?.campaignId;
    if (!targetCampaign) {
      toast.error("Select a fee drive first.");
      return;
    }
    setBulkReminding(true);
    try {
      const res = await fetch("/api/v1/campus-fees/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId: targetCampaign }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Bulk reminders failed");
      toast.success(`Processed ${json.sentCount} pending student fee reminder(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk reminder error");
    } finally {
      setBulkReminding(false);
    }
  }

  const primarySummary = data?.summaryByCurrency[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#172033]">
            <GraduationCap className="h-6 w-6 text-[#635BFF]" /> Campus &amp; Batch Fee Collection
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Upload student rosters, issue itemized Tuition/Hostel/Waiver invoices &amp; UPI QR payment links, send WhatsApp/Email reminders, and export fee registers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/portal"
            target="_blank"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#172033] hover:bg-[#F8FAFC]"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Student Portal
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAutoOpen(true)}
          >
            <Sliders className="mr-1.5 h-3.5 w-3.5" /> Auto-Remind &amp; Late Fees
          </Button>
          <a
            href={`/api/v1/campus-fees/export?campaignId=${encodeURIComponent(campaignFilter)}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#172033] hover:bg-[#F8FAFC]"
          >
            <Download className="h-3.5 w-3.5" /> Export Register CSV
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRemindCampaign}
            disabled={bulkReminding || !data?.records.length}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {bulkReminding ? "Sending..." : "Remind Pending"}
          </Button>
          <Button onClick={() => setRolloutOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Roll Out Student Fees
          </Button>
        </div>
      </div>

      {/* Bank & UPI Receiving Readiness Banner */}
      {directBankReady ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#16A36A]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A36A]" />
            <span>
              <strong>Direct College / Institute Collection Active (0% Gateway Fee):</strong>{" "}
              {readiness?.upiReady && readiness.upiVpa ? `UPI ID ${readiness.upiVpa}` : ""}
              {readiness?.upiReady && readiness?.bankReady ? " · " : ""}
              {readiness?.bankReady && readiness.bankName ? `Bank: ${readiness.bankName}` : ""}
            </span>
          </div>
          <Link href="/dashboard/integrations" className="font-semibold underline">
            Edit Bank / UPI Details
          </Link>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D97706]/30 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              Add your institute&apos;s <strong>Bank Account or UPI ID (VPA)</strong> first so student fee links receive money directly into your bank with zero gateway markup.
            </span>
          </div>
          <Link
            href="/dashboard/integrations"
            className="rounded-md bg-[#172033] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0F172A]"
          >
            Set Up Bank &amp; UPI
          </Link>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-[#64748B]">Total Fees Billed</div>
            <div className="nyx-num mt-1 text-2xl font-bold text-[#172033]">
              {primarySummary
                ? formatMoney(primarySummary.totalBilledMinor, primarySummary.currency)
                : formatMoney(0, "INR")}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {primarySummary?.studentCount ?? 0} students enrolled in filtered drives
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-[#64748B]">Fees Collected</div>
            <div className="nyx-num mt-1 text-2xl font-bold text-[#16A36A]">
              {primarySummary
                ? formatMoney(primarySummary.totalCollectedMinor, primarySummary.currency)
                : formatMoney(0, "INR")}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {primarySummary?.paidCount ?? 0} paid · {primarySummary?.partialCount ?? 0} partial
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-[#64748B]">Pending Balance</div>
            <div className="nyx-num mt-1 text-2xl font-bold text-[#D97706]">
              {primarySummary
                ? formatMoney(primarySummary.totalPendingMinor, primarySummary.currency)
                : formatMoney(0, "INR")}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {primarySummary?.unpaidCount ?? 0} unpaid · {primarySummary?.overdueCount ?? 0} overdue
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-[#64748B]">Waivers &amp; Collection Rate</div>
            <div className="nyx-num mt-1 text-2xl font-bold text-[#635BFF]">
              {primarySummary ? `${primarySummary.collectionRatePct}%` : "0%"}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Waivers granted:{" "}
              {primarySummary
                ? formatMoney(primarySummary.totalWaiverMinor, primarySummary.currency)
                : formatMoney(0, "INR")}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94A3B8]" />
            <Input
              className="pl-9"
              placeholder="Search Roll No, Student Name, Email, or Invoice #"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <Select
            className="w-full sm:w-60"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
          >
            <option value="ALL">All Fee Drives / Semesters</option>
            {(data?.campaigns || []).map((c) => (
              <option key={c.campaignId} value={c.campaignId}>
                {c.campaignTitle} ({c.studentCount})
              </option>
            ))}
          </Select>

          <Select
            className="w-full sm:w-44"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="ISSUED">Unpaid (Issued)</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="PAID">Paid</option>
            <option value="OVERDUE">Overdue</option>
          </Select>
        </CardContent>
      </Card>

      {/* Ledger Table */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Roll / ID &amp; Student</th>
                <th className="px-4 py-3">Drive &amp; Program</th>
                <th className="px-4 py-3">Net Fee / Waiver</th>
                <th className="px-4 py-3">Paid / Due</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions &amp; Reminders</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                    Loading student fee ledger...
                  </td>
                </tr>
              ) : !data?.records.length ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <GraduationCap className="mx-auto h-8 w-8 text-[#94A3B8]" />
                    <div className="mt-2 font-semibold text-[#172033]">
                      No student fee records yet
                    </div>
                    <p className="mt-1 text-xs text-[#64748B]">
                      Click &ldquo;Roll Out Student Fees&rdquo; to upload a CSV batch or add your first student invoice with UPI QR &amp; Bank Transfer checkout.
                    </p>
                  </td>
                </tr>
              ) : (
                data.records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[#EEF2FF] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#4F46E5]">
                          {rec.rollNumber}
                        </span>
                        <span className="font-semibold text-[#172033]">{rec.studentName}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">
                        {rec.studentEmail}
                        {rec.studentPhone ? ` · ${rec.studentPhone}` : ""}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">{rec.campaignTitle}</div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">
                        {[rec.program, rec.batch, rec.invoiceNumber].filter(Boolean).join(" · ")}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="nyx-num font-semibold text-[#172033]">
                        {formatMoney(rec.amountMinor, rec.currency)}
                      </div>
                      {rec.discountMinor > 0 && (
                        <div className="mt-0.5 text-[11px] text-[#16A36A]">
                          Waiver: -{formatMoney(rec.discountMinor, rec.currency)}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <div className="nyx-num font-medium text-[#16A36A]">
                        Paid: {formatMoney(rec.amountPaidMinor, rec.currency)}
                      </div>
                      <div className="nyx-num mt-0.5 text-[11px] font-semibold text-[#172033]">
                        Due: {formatMoney(rec.pendingMinor, rec.currency)}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={rec.isOverdue ? "OVERDUE" : rec.invoiceStatus} />
                        {rec.pendingUtrs.length > 0 && (
                          <Link
                            href="/dashboard/payments"
                            className="inline-flex items-center gap-1 rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#92400E] hover:underline"
                          >
                            <AlertCircle className="h-3 w-3" />
                            {rec.pendingUtrs.length} UTR Pending Verify
                          </Link>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {rec.payUrl && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              title="Copy Student Pay Link"
                              onClick={() => {
                                navigator.clipboard.writeText(rec.payUrl!);
                                toast.success("Copied student fee link");
                              }}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                            <a
                              href={rec.payUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-8 items-center rounded-md border border-[#E5E7EB] px-2 text-[11px] font-medium text-[#172033] hover:bg-[#F1F5F9]"
                            >
                              Pay Page <ExternalLink className="ml-1 h-3 w-3" />
                            </a>
                          </>
                        )}

                        {rec.whatsappReminderUrl && (
                          <a
                            href={rec.whatsappReminderUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center rounded-md border border-[#16A36A]/40 bg-[#ECFDF5] px-2 text-[11px] font-semibold text-[#166534] hover:bg-[#D1FAE5]"
                          >
                            <MessageCircle className="mr-1 h-3.5 w-3.5" /> WhatsApp
                          </a>
                        )}

                        {rec.pendingMinor > 0 && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={remindingId === rec.id}
                            onClick={() => handleRemindSingle(rec.id)}
                          >
                            <Mail className="mr-1 h-3.5 w-3.5" />
                            {remindingId === rec.id ? "..." : "Remind"}
                          </Button>
                        )}

                        <Link
                          href={`/dashboard/invoices/${rec.id}`}
                          className="inline-flex h-8 items-center rounded-md px-2 text-[11px] font-medium text-[#635BFF] hover:bg-[#EEF2FF]"
                        >
                          Invoice
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Roll Out Fees Dialog */}
      <Dialog open={rolloutOpen} onOpenChange={setRolloutOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Roll Out Campus / Student Fees</DialogTitle>
            <DialogDescription>
              Generate itemized fee invoices and individual UPI QR / Bank Transfer / Gateway payment links for 1 student or an entire batch CSV.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRolloutSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Fee Drive / Campaign Name</Label>
                <Input
                  value={campaignTitle}
                  onChange={(e) => setCampaignTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label>Academic Term / Session</Label>
                <Input
                  value={academicTerm}
                  onChange={(e) => setAcademicTerm(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label>Currency</Label>
                <Select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {Object.values(SUPPORTED_CURRENCIES).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Due Date (Optional)</Label>
                <Input
                  type="date"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Collection Channel</Label>
                <Select
                  value={channelChoice}
                  onChange={(e) => setChannelChoice(e.target.value)}
                >
                  <option value="__DIRECT_BANK_UPI__">
                    Direct Institute Bank / UPI (0% Gateway Fee)
                  </option>
                  {(readiness?.connectedProviders || []).map((conn) => (
                    <option key={conn.id} value={conn.id}>
                      {conn.displayName} ({conn.provider} · {conn.mode})
                    </option>
                  ))}
                  <option value="__SANDBOX__">NYX Test Sandbox</option>
                </Select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#172033]">
                  <input
                    type="checkbox"
                    checked={allowPartial}
                    onChange={(e) => setAllowPartial(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  Allow installment / partial fee payments
                </label>
              </div>
            </div>

            {/* Mode switcher: Bulk CSV vs Quick Single */}
            <div className="flex gap-2 border-b border-[#E5E7EB] pb-2">
              <Button
                type="button"
                size="sm"
                variant={rolloutTab === "bulk" ? "default" : "outline"}
                onClick={() => setRolloutTab("bulk")}
              >
                <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" /> Bulk CSV Roster (Up to 250)
              </Button>
              <Button
                type="button"
                size="sm"
                variant={rolloutTab === "single" ? "default" : "outline"}
                onClick={() => setRolloutTab("single")}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Single Student
              </Button>
            </div>

            {rolloutTab === "bulk" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#172033] hover:bg-[#F8FAFC]">
                    <Upload className="h-3.5 w-3.5" /> Upload .CSV File
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleCsvFileUpload}
                      className="hidden"
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleDownloadTemplate}
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5" /> Download Sample CSV
                  </Button>
                </div>

                <div>
                  <Label>Paste Student Roster CSV</Label>
                  <textarea
                    rows={6}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-2.5 font-mono text-[11px] text-[#172033] focus:border-[#635BFF] focus:outline-none"
                  />
                </div>

                {parsedCsv.errors.length > 0 ? (
                  <div className="rounded-lg border border-[#DC4545]/30 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                    <div className="font-semibold">Fix {parsedCsv.errors.length} CSV row error(s):</div>
                    <ul className="mt-1 list-disc pl-4 text-[11px]">
                      {parsedCsv.errors.slice(0, 4).map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#16A36A]/30 bg-[#ECFDF5] p-3 text-xs text-[#166534]">
                    Ready to issue <strong>{parsedCsv.students.length}</strong> student fee invoice(s) &amp; pay links.
                  </div>
                )}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Roll / Application ID</Label>
                  <Input
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    placeholder="2026CS001"
                    required
                  />
                </div>
                <div>
                  <Label>Student Name</Label>
                  <Input
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="Aarav Sharma"
                    required
                  />
                </div>
                <div>
                  <Label>Student Email</Label>
                  <Input
                    type="email"
                    value={studentEmail}
                    onChange={(e) => setStudentEmail(e.target.value)}
                    placeholder="aarav@college.edu"
                    required
                  />
                </div>
                <div>
                  <Label>WhatsApp / Mobile (Optional)</Label>
                  <Input
                    value={studentPhone}
                    onChange={(e) => setStudentPhone(e.target.value)}
                    placeholder="9876543210"
                  />
                </div>
                <div>
                  <Label>Program / Course</Label>
                  <Input
                    value={program}
                    onChange={(e) => setProgram(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Batch / Year</Label>
                  <Input value={batch} onChange={(e) => setBatch(e.target.value)} />
                </div>
                <div>
                  <Label>Tuition Fee ({currency})</Label>
                  <Input
                    value={tuitionMajor}
                    onChange={(e) => setTuitionMajor(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Hostel / Mess ({currency})</Label>
                  <Input
                    value={hostelMajor}
                    onChange={(e) => setHostelMajor(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Exam &amp; Lab ({currency})</Label>
                  <Input
                    value={examMajor}
                    onChange={(e) => setExamMajor(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Scholarship / Waiver ({currency})</Label>
                  <Input
                    value={waiverMajor}
                    onChange={(e) => setWaiverMajor(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRolloutOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Generating Fee Links..." : "Roll Out Fees"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Automated Reminders & Late Fee Rules Modal */}
      <Dialog open={autoOpen} onOpenChange={setAutoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Automated Reminders &amp; Late Fee Accrual</DialogTitle>
            <DialogDescription>
              Daily cron sends T-N/overdue Email + WhatsApp reminders and accrues capped daily late-payment fines deterministically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveAutomation} className="space-y-4">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
              <input
                type="checkbox"
                checked={autoRemindEnabled}
                onChange={(e) => setAutoRemindEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-[#CBD5E1]"
              />
              Enable scheduled Email &amp; WhatsApp Cloud API reminders
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Days Before Due Date to Remind (T-N)</Label>
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={remindDaysBeforeDue}
                  onChange={(e) => setRemindDaysBeforeDue(e.target.value)}
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#172033]">
                  <input
                    type="checkbox"
                    checked={remindOnOverdue}
                    onChange={(e) => setRemindOnOverdue(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1]"
                  />
                  Send overdue notice after due date
                </label>
              </div>
            </div>

            <div className="border-t border-[#E5E7EB] pt-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#172033]">
                <input
                  type="checkbox"
                  checked={autoLateFeeEnabled}
                  onChange={(e) => setAutoLateFeeEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CBD5E1]"
                />
                Automatically add daily Late Payment Fine after due date
              </label>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Daily Fine ({currency})</Label>
                  <Input
                    value={lateFeeDailyMajor}
                    onChange={(e) => setLateFeeDailyMajor(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Max Fine Cap Per Invoice ({currency})</Label>
                  <Input
                    value={lateFeeCapMajor}
                    onChange={(e) => setLateFeeCapMajor(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={autoBusy}
                onClick={handleRunAutomationNow}
              >
                Run Rules Now
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setAutoOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={autoBusy}>
                  {autoBusy ? "Saving..." : "Save Automation"}
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
