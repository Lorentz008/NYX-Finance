"use client";

import React, { useState } from "react";
import {
  Download,
  FileSpreadsheet,
  AlertTriangle,
  Landmark,
  RotateCcw,
  Users,
  Send,
  Receipt,
  Wallet,
  TrendingUp,
  Layers,
  BookOpen,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DemoBanner } from "@/components/ui/empty-state";

const REPORT_TYPES = [
  {
    type: "unified_payments",
    title: "Unified All-Payments Ledger",
    desc: "Cross-provider payment records across Razorpay, Stripe, CSV imports, and sandbox payments with reconciliation status.",
    icon: Layers,
    supportsWindow: true,
  },
  {
    type: "profit_and_cashflow",
    title: "FinOps Profit & Cash Flow Summary",
    desc: "Multi-section statement separating gross collected, recognized revenue, fees, settlements, bank-verified cash, and recorded expenses.",
    icon: TrendingUp,
    supportsWindow: true,
  },
  {
    type: "invoices",
    title: "Customer Invoices Register",
    desc: "Issued, partially paid, paid, and overdue invoices with subtotal, discounts, tax, and remaining balances.",
    icon: Receipt,
    supportsWindow: true,
  },
  {
    type: "expenses",
    title: "Business Expenses Ledger",
    desc: "Manual and CSV-imported operating expenses by vendor, category, tax amount, and date.",
    icon: Wallet,
    supportsWindow: true,
  },
  {
    type: "settlement_reconciliation",
    title: "Settlement Reconciliation Statement",
    desc: "Settled batches with UTR references, gross volume, fee + tax deductions, refund deductions, and net amounts.",
    icon: Landmark,
    supportsWindow: false,
  },
  {
    type: "transactions",
    title: "Gateway Payment Ledger",
    desc: "Hosted/sandbox checkout payment attempts with method, customer, fees, taxes, refunds, and failure reasons.",
    icon: FileSpreadsheet,
    supportsWindow: false,
  },
  {
    type: "refunds",
    title: "Refund Audit Report",
    desc: "Full and partial refunds with speed, reason codes, and processing timestamps.",
    icon: RotateCcw,
    supportsWindow: false,
  },
  {
    type: "customers",
    title: "Customer CRM Export",
    desc: "Customer directory with segment tags, transaction counts, and lifetime spend.",
    icon: Users,
    supportsWindow: false,
  },
  {
    type: "failures",
    title: "Payment Failure Diagnostic Report",
    desc: "Filtered export of failed transactions and issuer/sandbox decline reasons.",
    icon: AlertTriangle,
    supportsWindow: false,
  },
  {
    type: "payouts",
    title: "Payout Disbursement Report",
    desc: "Beneficiary payout history, transfer mode, UTRs, and failure statuses.",
    icon: Send,
    supportsWindow: false,
  },
  {
    type: "accounting_quickbooks",
    title: "QuickBooks Online Import",
    desc: "Pre-formatted MM/DD/YYYY signed net settlements and expenses ready for QuickBooks Online CSV bank upload.",
    icon: BookOpen,
    supportsWindow: true,
  },
  {
    type: "accounting_xero",
    title: "Xero Bank Statement Export",
    desc: "Xero *Date/*Amount/Payee/Reference statement template covering payments, refunds, fees, and expenses.",
    icon: BookOpen,
    supportsWindow: true,
  },
  {
    type: "accounting_zoho",
    title: "Zoho Books Ledger Export",
    desc: "Deposits, withdrawals, processing fees, tax, and reference columns mapped for Zoho Books import.",
    icon: BookOpen,
    supportsWindow: true,
  },
  {
    type: "accounting_tally",
    title: "Tally Prime Voucher Export",
    desc: "DD-MM-YYYY Receipt and Payment daybook vouchers with clearing accounts, UTRs, and expense ledgers.",
    icon: BookOpen,
    supportsWindow: true,
  },
  {
    type: "accounting_tally_xml",
    title: "TallyPrime Native XML Vouchers",
    desc: "Official Tally ENVELOPE XML import file (Receipt & Payment vouchers) ready for Gateway of Tally → Import → Vouchers.",
    icon: BookOpen,
    supportsWindow: true,
    directExt: "xml" as const,
  },
  {
    type: "accounting_gst_summary",
    title: "GST & Indirect Tax Register",
    desc: "GSTR-1 / Tax summary across issued invoices (output tax, customer GSTIN/Tax ID) and expense input tax credits.",
    icon: BookOpen,
    supportsWindow: true,
  },
  {
    type: "gst_einvoice_json",
    title: "NIC GST e-Invoice IRP JSON (v1.03)",
    desc: "Indian GST Portal IRP v1.03 e-Invoice JSON batch with CGST/SGST vs IGST split, Seller/Buyer GSTINs, HSN & ValDtls.",
    icon: BookOpen,
    supportsWindow: true,
    directExt: "json" as const,
  },
];

export default function ReportsPage() {
  const [range, setRange] = useState("90d");

  function triggerDownload(type: string, format: "csv" | "excel", supportsWindow: boolean) {
    const qs = new URLSearchParams({ type, format });
    if (supportsWindow) {
      qs.set("range", range);
    }
    window.location.href = `/api/v1/reports/export?${qs.toString()}`;
  }

  return (
    <div className="space-y-5">
      <DemoBanner />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#172033]">Financial Reports</h1>
          <p className="text-xs text-[#64748B]">
            Export sanitized, formula-safe CSV and Excel-compatible (UTF-8 BOM) statements generated from PostgreSQL.
          </p>
        </div>

        <div className="w-40">
          <Select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Export window">
            <option value="today">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="year">This year</option>
            <option value="all">All time</option>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {REPORT_TYPES.map((r) => (
          <Card key={r.type}>
            <CardContent className="flex h-full flex-col justify-between p-5">
              <div>
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] text-[#635BFF]">
                  <r.icon className="h-4 w-4" />
                </div>
                <h2 className="mt-3.5 text-sm font-semibold text-[#172033]">{r.title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{r.desc}</p>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                {"directExt" in r && r.directExt ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => triggerDownload(r.type, "csv", r.supportsWindow)}
                  >
                    <Download className="h-3.5 w-3.5" /> Download {r.directExt.toUpperCase()}
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => triggerDownload(r.type, "csv", r.supportsWindow)}
                    >
                      <Download className="h-3.5 w-3.5" /> CSV
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => triggerDownload(r.type, "excel", r.supportsWindow)}
                    >
                      <Download className="h-3.5 w-3.5" /> Excel-Compatible
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
