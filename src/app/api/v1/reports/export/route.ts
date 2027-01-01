import { NextRequest, NextResponse } from "next/server";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { toCsv } from "@/lib/csv";
import { formatMoney } from "@/lib/money";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  computeFinancialIntelligence,
  resolveFinOpsDateWindow,
} from "@/lib/finance/intelligence";
import {
  buildGstEInvoiceJsonPayload,
  buildTallyPrimeEnvelopeXml,
} from "@/lib/accounting/indian-exports";
import { incrementUsageMetric } from "@/lib/billing/entitlements";

function formatMinorPlainDecimal(amountMinor: number, currency: string): string {
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) return String(Math.trunc(amountMinor));
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(amountMinor));
  const scale = 10 ** decimals;
  const whole = Math.floor(abs / scale);
  const frac = String(abs % scale).padStart(decimals, "0");
  return `${sign}${whole}.${frac}`;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reports:export");
    const rl = await enforceRateLimitPolicy("reports_export_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);
    const url = new URL(req.url);
    const type = url.searchParams.get("type") || "transactions";
    const format = url.searchParams.get("format") || "csv"; // "csv" | "excel"
    const range = url.searchParams.get("range") || "all";
    const startDateParam = url.searchParams.get("startDate");
    const endDateParam = url.searchParams.get("endDate");
    const providerParam = url.searchParams.get("provider");
    const currencyParam = url.searchParams.get("currency");
    const idsParam = url.searchParams.get("ids");
    const ids = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const orgId = ctx.organization.id;

    let csv = "";
    const dateStamp = new Date().toISOString().slice(0, 10);
    let baseName = `nyx-${type}-${dateStamp}`;

    if (type === "transactions" || type === "failures") {
      const payments = await prisma.payment.findMany({
        where: {
          organizationId: orgId,
          ...(type === "failures" ? { status: "FAILED" } : {}),
          ...(ids && ids.length > 0 ? { id: { in: ids } } : {}),
        },
        include: {
          customer: { select: { name: true, email: true } },
          order: { select: { receipt: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      csv = toCsv(
        [
          "Payment ID",
          "Order Receipt",
          "Customer Name",
          "Customer Email",
          "Amount",
          "Currency",
          "Status",
          "Method",
          "Fee",
          "Tax",
          "Refunded",
          "Mode",
          "Failure Reason",
          "Created At",
        ],
        payments.map((p) => [
          p.id,
          p.order?.receipt ?? "",
          p.customer?.name ?? "Guest",
          p.customer?.email ?? "",
          formatMoney(p.amountMinor, p.currency),
          p.currency,
          p.status,
          p.method,
          formatMoney(p.feeMinor, p.currency),
          formatMoney(p.taxMinor, p.currency),
          formatMoney(p.refundedMinor, p.currency),
          p.isSimulated ? "TEST" : "LIVE",
          p.failureReason ?? "",
          p.createdAt.toISOString(),
        ])
      );
    } else if (type === "settlements" || type === "settlement_reconciliation") {
      const settlements = await prisma.settlement.findMany({
        where: { organizationId: orgId },
        include: {
          payments: { select: { id: true, method: true, amountMinor: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
      });
      csv = toCsv(
        [
          "Settlement ID",
          "UTR",
          "Provider Ref",
          "Gross",
          "Fees",
          "Tax",
          "Refund Deductions",
          "Net Settled",
          "Payments",
          "Status",
          "Expected Date",
          "Actual Settled Date",
          "Mode",
        ],
        settlements.map((s) => [
          s.id,
          s.utr ?? "",
          s.providerSettlementRef ?? "",
          formatMoney(s.grossMinor, s.currency),
          formatMoney(s.feeMinor, s.currency),
          formatMoney(s.taxMinor, s.currency),
          formatMoney(s.refundDeductionsMinor, s.currency),
          formatMoney(s.netMinor, s.currency),
          s.paymentCount,
          s.status,
          s.expectedSettledAt?.toISOString() ?? "",
          s.settledAt?.toISOString() ?? "",
          s.isSimulated ? "TEST" : "LIVE",
        ])
      );
    } else if (type === "refunds") {
      const refunds = await prisma.refund.findMany({
        where: { organizationId: orgId },
        include: { payment: { select: { providerPaymentId: true, method: true } } },
        orderBy: { createdAt: "desc" },
      });
      csv = toCsv(
        ["Refund ID", "Payment ID", "Amount", "Currency", "Status", "Speed", "Reason", "Processed At"],
        refunds.map((r) => [
          r.id,
          r.paymentId,
          formatMoney(r.amountMinor, r.currency),
          r.currency,
          r.status,
          r.speed,
          r.reason ?? "",
          r.processedAt?.toISOString() ?? "",
        ])
      );
    } else if (type === "customers") {
      const customers = await prisma.customer.findMany({
        where: { organizationId: orgId, deletedAt: null },
        include: {
          payments: {
            where: { status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } },
            select: { amountMinor: true },
          },
        },
        orderBy: { createdAt: "desc" },
      });
      csv = toCsv(
        ["Customer ID", "Name", "Email", "Phone", "Segment", "Total Transactions", "Total Spent", "Created At"],
        customers.map((c) => {
          const spent = c.payments.reduce((acc, p) => acc + p.amountMinor, 0);
          return [
            c.id,
            c.name,
            c.email,
            c.phone ?? "",
            c.segment,
            c.payments.length,
            formatMoney(spent, ctx.organization.currency),
            c.createdAt.toISOString(),
          ];
        })
      );
    } else if (type === "payouts") {
      const payouts = await prisma.payout.findMany({
        where: { organizationId: orgId },
        include: { beneficiary: true },
        orderBy: { createdAt: "desc" },
      });
      csv = toCsv(
        ["Payout ID", "Beneficiary", "Mode", "Amount", "Fee", "Status", "UTR", "Purpose", "Created At"],
        payouts.map((p) => [
          p.id,
          p.beneficiary.name,
          p.mode,
          formatMoney(p.amountMinor, p.currency),
          formatMoney(p.feeMinor, p.currency),
          p.status,
          p.utr ?? "",
          p.purpose,
          p.createdAt.toISOString(),
        ])
      );
    } else if (type === "unified_payments") {
      const window = resolveFinOpsDateWindow(range, startDateParam, endDateParam);
      const txs = await prisma.externalTransaction.findMany({
        where: {
          organizationId: orgId,
          ...(providerParam && providerParam !== "ALL"
            ? { provider: providerParam as never }
            : {}),
          ...(currencyParam && currencyParam !== "ALL" ? { currency: currencyParam } : {}),
          ...(window.startDate || window.endDate
            ? {
                transactionDate: {
                  ...(window.startDate ? { gte: window.startDate } : {}),
                  ...(window.endDate ? { lte: window.endDate } : {}),
                },
              }
            : {}),
        },
        include: {
          customer: { select: { name: true, email: true } },
        },
        orderBy: { transactionDate: "desc" },
        take: 5000,
      });
      csv = toCsv(
        [
          "ID",
          "Provider",
          "External Payment ID",
          "Type",
          "Status",
          "Method",
          "Customer",
          "Email",
          "Gross Amount",
          "Fee",
          "Tax",
          "Net Amount",
          "Currency",
          "Reconciliation Status",
          "Simulated",
          "Transaction Date",
        ],
        txs.map((t) => [
          t.id,
          t.provider,
          t.externalPaymentId ?? t.externalTransactionId,
          t.transactionType,
          t.status,
          t.paymentMethod ?? "",
          t.customer?.name ?? "",
          t.customer?.email ?? "",
          formatMoney(t.grossAmountMinor, t.currency),
          formatMoney(t.feeMinor, t.currency),
          formatMoney(t.taxMinor, t.currency),
          formatMoney(t.netAmountMinor, t.currency),
          t.currency,
          t.reconciliationStatus,
          t.isSimulated ? "TEST" : "LIVE",
          t.transactionDate.toISOString(),
        ])
      );
    } else if (type === "invoices") {
      const window = resolveFinOpsDateWindow(range, startDateParam, endDateParam);
      const invoices = await prisma.invoice.findMany({
        where: {
          organizationId: orgId,
          ...(currencyParam && currencyParam !== "ALL" ? { currency: currencyParam } : {}),
          ...(window.startDate || window.endDate
            ? {
                issueDate: {
                  ...(window.startDate ? { gte: window.startDate } : {}),
                  ...(window.endDate ? { lte: window.endDate } : {}),
                },
              }
            : {}),
        },
        include: {
          customer: { select: { name: true, email: true } },
        },
        orderBy: { issueDate: "desc" },
        take: 5000,
      });
      csv = toCsv(
        [
          "Invoice Number",
          "Status",
          "Customer",
          "Email",
          "Issue Date",
          "Due Date",
          "Subtotal",
          "Discount",
          "Tax",
          "Total Amount",
          "Amount Paid",
          "Balance Due",
          "Currency",
        ],
        invoices.map((inv) => [
          inv.invoiceNumber,
          inv.invoiceStatus,
          inv.customer?.name ?? "",
          inv.customer?.email ?? "",
          inv.issueDate.toISOString().slice(0, 10),
          inv.dueAt ? inv.dueAt.toISOString().slice(0, 10) : "",
          formatMoney(inv.subtotalMinor, inv.currency),
          formatMoney(inv.discountMinor, inv.currency),
          formatMoney(inv.taxMinor, inv.currency),
          formatMoney(inv.amountMinor, inv.currency),
          formatMoney(inv.amountPaidMinor, inv.currency),
          formatMoney(Math.max(0, inv.amountMinor - inv.amountPaidMinor), inv.currency),
          inv.currency,
        ])
      );
    } else if (type === "expenses") {
      const window = resolveFinOpsDateWindow(range, startDateParam, endDateParam);
      const expenses = await prisma.expense.findMany({
        where: {
          organizationId: orgId,
          ...(currencyParam && currencyParam !== "ALL" ? { currency: currencyParam } : {}),
          ...(window.startDate || window.endDate
            ? {
                expenseDate: {
                  ...(window.startDate ? { gte: window.startDate } : {}),
                  ...(window.endDate ? { lte: window.endDate } : {}),
                },
              }
            : {}),
        },
        orderBy: { expenseDate: "desc" },
        take: 5000,
      });
      csv = toCsv(
        [
          "Expense ID",
          "Vendor",
          "Category",
          "Source",
          "Recurring",
          "Amount",
          "Tax",
          "Currency",
          "Expense Date",
          "Description",
        ],
        expenses.map((e) => [
          e.id,
          e.vendor,
          e.category,
          e.sourceType,
          e.isRecurring ? e.recurringInterval || "YES" : "NO",
          formatMoney(e.amountMinor, e.currency),
          formatMoney(e.taxMinor, e.currency),
          e.currency,
          e.expenseDate.toISOString().slice(0, 10),
          e.description ?? "",
        ])
      );
    } else if (type === "profit_and_cashflow") {
      const intel = await computeFinancialIntelligence({
        organizationId: orgId,
        defaultCurrency: ctx.organization.currency,
        range,
        startDate: startDateParam,
        endDate: endDateParam,
        provider: providerParam,
        currency: currencyParam,
      });
      const c = intel.targetCurrency;
      const s = intel.summary;
      const rows: Array<(string | number)[]> = [
        ["SUMMARY", "Total Collected (Gross Payments)", formatMoney(s.totalCollectedMinor, c), c],
        ["SUMMARY", "Recognized Revenue (Invoiced + Non-Invoice - Refunds)", formatMoney(s.grossRevenueMinor, c), c],
        ["SUMMARY", "Refunds", formatMoney(s.refundsMinor, c), c],
        ["SUMMARY", "Processing Fees", formatMoney(s.processingFeesMinor, c), c],
        ["SUMMARY", "Net Collected (Collected - Refunds - Fees)", formatMoney(s.netCollectedMinor, c), c],
        ["SUMMARY", "Settled by Providers", formatMoney(s.settledAmountMinor, c), c],
        ["SUMMARY", "Bank-Verified Settlements", formatMoney(s.bankVerifiedAmountMinor, c), c],
        ["SUMMARY", "Pending Provider Settlements", formatMoney(s.pendingSettlementMinor, c), c],
        ["SUMMARY", "Outstanding Invoices", formatMoney(s.outstandingInvoicesMinor, c), c],
        ["SUMMARY", "Recorded Expenses (Manual & CSV)", formatMoney(s.recordedExpensesMinor, c), c],
        ["SUMMARY", "Estimated Operating Profit (Net Collected - Recorded Expenses)", formatMoney(s.estimatedOperatingProfitMinor, c), c],
        ...intel.timeSeries.map((pt) => [
          `DAILY (${pt.label})`,
          `Collected=${formatMoney(pt.collectedMinor, c)} | Refunds=${formatMoney(pt.refundsMinor, c)} | Fees=${formatMoney(pt.feesMinor, c)} | Settled=${formatMoney(pt.settledMinor, c)} | Expenses=${formatMoney(pt.expensesMinor, c)}`,
          formatMoney(pt.collectedMinor - pt.refundsMinor - pt.feesMinor - pt.expensesMinor, c),
          c,
        ]),
      ];
      csv = toCsv(["Section", "Metric / Breakdown", "Amount", "Currency"], rows);
    } else if (
      type === "accounting_quickbooks" ||
      type === "accounting_xero" ||
      type === "accounting_zoho" ||
      type === "accounting_tally" ||
      type === "accounting_tally_xml" ||
      type === "accounting_gst_summary" ||
      type === "gst_einvoice_json"
    ) {
      const win = resolveFinOpsDateWindow(range, startDateParam, endDateParam);
      const dateWhere =
        win.startDate || win.endDate
          ? {
              ...(win.startDate ? { gte: win.startDate } : {}),
              ...(win.endDate ? { lte: win.endDate } : {}),
            }
          : undefined;

      const [txRows, expenseRows] = await Promise.all([
        prisma.externalTransaction.findMany({
          where: {
            organizationId: orgId,
            status: { in: ["SUCCESSFUL", "REFUNDED", "PARTIALLY_REFUNDED"] },
            ...(dateWhere ? { transactionDate: dateWhere } : {}),
          },
          include: {
            customer: { select: { email: true, name: true } },
          },
          orderBy: { transactionDate: "asc" },
          take: 10000,
        }),
        prisma.expense.findMany({
          where: {
            organizationId: orgId,
            ...(dateWhere ? { expenseDate: dateWhere } : {}),
          },
          orderBy: { expenseDate: "asc" },
          take: 10000,
        }),
      ]);

      if (type === "accounting_quickbooks") {
        // QuickBooks Online Bank / Transaction CSV (Date MM/DD/YYYY, Description, Amount signed)
        const rows: Array<(string | number)[]> = [
          ...txRows.map((t) => {
            const d = t.transactionDate.toISOString().slice(0, 10);
            const [y, m, day] = d.split("-");
            const signedNet =
              t.transactionType === "REFUND" || t.status === "REFUNDED"
                ? -Math.abs(t.netAmountMinor)
                : t.netAmountMinor;
            return [
              `${m}/${day}/${y}`,
              `${t.provider.toUpperCase()} ${t.transactionType} ${t.externalTransactionId}${t.customer?.email ? ` (${t.customer.email})` : ""}`,
              formatMinorPlainDecimal(signedNet, t.currency),
              t.currency,
            ];
          }),
          ...expenseRows.map((e) => {
            const d = e.expenseDate.toISOString().slice(0, 10);
            const [y, m, day] = d.split("-");
            return [
              `${m}/${day}/${y}`,
              `Expense: ${e.vendor} [${e.category}]${e.description ? ` - ${e.description}` : ""}`,
              formatMinorPlainDecimal(-Math.abs(e.amountMinor), e.currency),
              e.currency,
            ];
          }),
        ];
        csv = toCsv(["Date", "Description", "Amount", "Currency"], rows);
      } else if (type === "accounting_xero") {
        // Xero Statement CSV (Date, Amount, Payee, Description, Reference, Currency)
        const rows: Array<(string | number)[]> = [
          ...txRows.map((t) => {
            const signedNet =
              t.transactionType === "REFUND" || t.status === "REFUNDED"
                ? -Math.abs(t.netAmountMinor)
                : t.netAmountMinor;
            return [
              t.transactionDate.toISOString().slice(0, 10),
              formatMinorPlainDecimal(signedNet, t.currency),
              t.customer?.email || t.customer?.name || t.provider.toUpperCase(),
              `${t.provider.toUpperCase()} ${t.paymentMethod || t.transactionType} (Gross ${formatMinorPlainDecimal(t.grossAmountMinor, t.currency)}, Fee ${formatMinorPlainDecimal(t.feeMinor + t.taxMinor, t.currency)})`,
              t.externalTransactionId,
              t.currency,
            ];
          }),
          ...expenseRows.map((e) => [
            e.expenseDate.toISOString().slice(0, 10),
            formatMinorPlainDecimal(-Math.abs(e.amountMinor), e.currency),
            e.vendor,
            e.description || e.category,
            e.id,
            e.currency,
          ]),
        ];
        csv = toCsv(["*Date", "*Amount", "Payee", "Description", "Reference", "Currency"], rows);
      } else if (type === "accounting_zoho") {
        // Zoho Books Banking / Expense Import
        const rows: Array<(string | number)[]> = [
          ...txRows.map((t) => {
            const isRefund = t.transactionType === "REFUND" || t.status === "REFUNDED";
            return [
              t.transactionDate.toISOString().slice(0, 10),
              isRefund ? "Refund" : "Customer Payment",
              `${t.provider.toUpperCase()} - ${t.customer?.email || t.customer?.name || t.externalTransactionId}`,
              isRefund ? formatMinorPlainDecimal(Math.abs(t.netAmountMinor), t.currency) : "",
              isRefund ? "" : formatMinorPlainDecimal(Math.max(0, t.netAmountMinor), t.currency),
              formatMinorPlainDecimal(t.feeMinor + t.taxMinor, t.currency),
              t.currency,
              t.externalTransactionId,
            ];
          }),
          ...expenseRows.map((e) => [
            e.expenseDate.toISOString().slice(0, 10),
            "Expense",
            `${e.vendor} (${e.category})`,
            formatMinorPlainDecimal(Math.abs(e.amountMinor), e.currency),
            "",
            formatMinorPlainDecimal(e.taxMinor, e.currency),
            e.currency,
            e.id,
          ]),
        ];
        csv = toCsv(
          ["Date", "Transaction Type", "Payee / Account", "Withdrawals", "Deposits", "Fees / Tax", "Currency", "Reference Number"],
          rows
        );
      } else if (type === "accounting_gst_summary") {
        // Indirect Tax / GST Invoice & Expense Register CSV (excludes draft/cancelled voided invoices)
        const invoices = await prisma.invoice.findMany({
          where: {
            organizationId: orgId,
            invoiceStatus: { notIn: ["DRAFT", "CANCELLED"] },
            ...(dateWhere ? { issueDate: dateWhere } : {}),
          },
          include: {
            customer: { select: { name: true, email: true, taxId: true } },
            items: { select: { taxMinor: true, lineTotalMinor: true } },
          },
          orderBy: { issueDate: "asc" },
          take: 10000,
        });

        const rows: Array<(string | number)[]> = [
          ...invoices.map((inv) => {
            const itemTaxSum = inv.items.reduce((sum: number, i) => sum + i.taxMinor, 0);
            const outputTaxMinor = inv.taxMinor > 0 ? inv.taxMinor : itemTaxSum;
            const taxableMinor =
              inv.subtotalMinor > 0
                ? inv.subtotalMinor
                : Math.max(0, inv.amountMinor - outputTaxMinor);
            return [
              "Output Tax (Invoice)",
              inv.issueDate.toISOString().slice(0, 10),
              inv.invoiceNumber,
              inv.customer?.name || "Customer",
              inv.customer?.taxId || "",
              inv.currency,
              formatMinorPlainDecimal(taxableMinor, inv.currency),
              formatMinorPlainDecimal(outputTaxMinor, inv.currency),
              formatMinorPlainDecimal(inv.amountMinor, inv.currency),
              inv.invoiceStatus,
            ];
          }),
          ...expenseRows.map((exp) => [
            "Input Tax Credit (Expense)",
            exp.expenseDate.toISOString().slice(0, 10),
            exp.id,
            exp.vendor,
            "",
            exp.currency,
            formatMinorPlainDecimal(Math.max(0, exp.amountMinor - exp.taxMinor), exp.currency),
            formatMinorPlainDecimal(-Math.abs(exp.taxMinor), exp.currency),
            formatMinorPlainDecimal(exp.amountMinor, exp.currency),
            exp.category,
          ]),
        ];
        csv = toCsv(
          [
            "Ledger Entry Type",
            "Date",
            "Document Number",
            "Party Name",
            "Party Tax / GSTIN",
            "Currency",
            "Taxable Value",
            "Tax / GST Amount",
            "Gross Total",
            "Status / Category",
          ],
          rows
        );
      } else {
        // Tally Prime Daybook / Ledger Voucher CSV (DD-MM-YYYY, Voucher Type, Ledger Name, Debit, Credit, Currency, Narration)
        const toTallyDate = (d: Date) => {
          const [y, m, day] = d.toISOString().slice(0, 10).split("-");
          return `${day}-${m}-${y}`;
        };
        const rows: Array<(string | number)[]> = [
          ...txRows.map((t) => {
            const isRefund = t.transactionType === "REFUND" || t.status === "REFUNDED";
            return [
              toTallyDate(t.transactionDate),
              isRefund ? "Payment" : "Receipt",
              `${t.provider.toUpperCase()} Clearing Account`,
              isRefund ? formatMinorPlainDecimal(Math.abs(t.netAmountMinor), t.currency) : "",
              isRefund ? "" : formatMinorPlainDecimal(Math.max(0, t.netAmountMinor), t.currency),
              t.currency,
              `${t.externalTransactionId}${t.externalPayoutRef ? ` UTR:${t.externalPayoutRef}` : ""}`,
            ];
          }),
          ...expenseRows.map((e) => [
            toTallyDate(e.expenseDate),
            "Payment",
            e.category,
            formatMinorPlainDecimal(Math.abs(e.amountMinor), e.currency),
            "",
            e.currency,
            `${e.vendor}${e.description ? ` - ${e.description}` : ""}`,
          ]),
        ];
        csv = toCsv(
          ["Voucher Date", "Voucher Type", "Ledger Name", "Debit", "Credit", "Currency", "Narration"],
          rows
        );
      }

      if (type === "accounting_tally_xml") {
        const xml = buildTallyPrimeEnvelopeXml({
          companyName: ctx.organization.legalName || ctx.organization.name,
          transactions: txRows.map((t) => ({
            id: t.id,
            provider: t.provider,
            transactionType: t.transactionType,
            status: t.status,
            externalTransactionId: t.externalTransactionId,
            externalPayoutRef: t.externalPayoutRef,
            netAmountMinor: t.netAmountMinor,
            currency: t.currency,
            transactionDate: t.transactionDate,
            customerName: t.customer?.name || null,
          })),
          expenses: expenseRows.map((e) => ({
            id: e.id,
            vendor: e.vendor,
            category: e.category,
            amountMinor: e.amountMinor,
            currency: e.currency,
            expenseDate: e.expenseDate,
            description: e.description,
          })),
        });
        await incrementUsageMetric(orgId, "csv_exports");
        return new NextResponse(xml, {
          status: 200,
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Content-Disposition": `attachment; filename="nyx-tally-vouchers-${dateStamp}.xml"`,
          },
        });
      }

      if (type === "gst_einvoice_json") {
        const invoicesForIrp = await prisma.invoice.findMany({
          where: {
            organizationId: orgId,
            invoiceStatus: { notIn: ["DRAFT", "CANCELLED"] },
            ...(dateWhere ? { issueDate: dateWhere } : {}),
          },
          include: {
            customer: {
              select: { name: true, email: true, taxId: true, billingAddress: true },
            },
            items: {
              select: {
                description: true,
                quantityMilli: true,
                unitPriceMinor: true,
                discountMinor: true,
                taxRateBps: true,
                taxMinor: true,
                lineTotalMinor: true,
                product: {
                  select: {
                    taxCode: true,
                    type: true,
                  },
                },
              },
            },
          },
          orderBy: { issueDate: "asc" },
          take: 5000,
        });
        const [processedRefunds, cancelledRefundedInvoices] = await Promise.all([
          prisma.refund.findMany({
            where: {
              organizationId: orgId,
              status: "PROCESSED",
              ...(dateWhere ? { createdAt: dateWhere } : {}),
            },
            include: {
              payment: {
                include: {
                  customer: {
                    select: { name: true, email: true, taxId: true, billingAddress: true },
                  },
                  invoices: {
                    select: {
                      invoiceNumber: true,
                      issueDate: true,
                      taxMinor: true,
                      amountMinor: true,
                    },
                    take: 1,
                  },
                },
              },
            },
            orderBy: { createdAt: "asc" },
            take: 2000,
          }),
          prisma.invoice.findMany({
            where: {
              organizationId: orgId,
              invoiceStatus: "CANCELLED",
              amountPaidMinor: { gt: 0 },
              ...(dateWhere ? { issueDate: dateWhere } : {}),
            },
            include: {
              customer: {
                select: { name: true, email: true, taxId: true, billingAddress: true },
              },
              items: {
                select: {
                  description: true,
                  quantityMilli: true,
                  unitPriceMinor: true,
                  discountMinor: true,
                  taxRateBps: true,
                  taxMinor: true,
                  lineTotalMinor: true,
                  product: {
                    select: {
                      taxCode: true,
                      type: true,
                    },
                  },
                },
              },
            },
            orderBy: { issueDate: "asc" },
            take: 1000,
          }),
        ]);

        const creditNotes = [
          ...processedRefunds.map((ref, idx) => {
            const linkedInv = ref.payment.invoices[0];
            const ratio =
              linkedInv && linkedInv.amountMinor > 0
                ? Math.min(1, ref.amountMinor / linkedInv.amountMinor)
                : 0;
            return {
              creditNoteNumber: `CRN-REF-${String(idx + 1).padStart(4, "0")}-${ref.id.slice(-4).toUpperCase()}`,
              issueDate: ref.processedAt ?? ref.createdAt,
              currency: ref.currency,
              amountMinor: ref.amountMinor,
              taxMinor: linkedInv ? Math.round(linkedInv.taxMinor * ratio) : undefined,
              originalInvoiceNumber: linkedInv?.invoiceNumber ?? null,
              originalInvoiceDate: linkedInv?.issueDate ?? null,
              reason: ref.reason || "Processed Customer Refund",
              customer: ref.payment.customer ?? null,
            };
          }),
          ...cancelledRefundedInvoices.map((inv) => ({
            creditNoteNumber: `CRN-${inv.invoiceNumber}`,
            issueDate: inv.updatedAt,
            currency: inv.currency,
            amountMinor: inv.amountMinor,
            taxMinor: inv.taxMinor,
            originalInvoiceNumber: inv.invoiceNumber,
            originalInvoiceDate: inv.issueDate,
            reason: "Cancelled Invoice Credit Note",
            customer: inv.customer ?? null,
            items: inv.items,
          })),
        ];

        const addrObj =
          ctx.organization.address &&
          typeof ctx.organization.address === "object" &&
          !Array.isArray(ctx.organization.address)
            ? (ctx.organization.address as Record<string, unknown>)
            : {};
        const jsonPayload = buildGstEInvoiceJsonPayload({
          seller: {
            legalName: ctx.organization.legalName || ctx.organization.name,
            tradeName: ctx.organization.name,
            gstin: ctx.organization.gstin || ctx.organization.taxIdValue,
            addressLine1: typeof addrObj.line1 === "string" ? addrObj.line1 : null,
            city: typeof addrObj.city === "string" ? addrObj.city : null,
            postalCode: typeof addrObj.postalCode === "string" ? addrObj.postalCode : null,
            email: ctx.organization.supportEmail,
          },
          invoices: invoicesForIrp,
          creditNotes,
        });
        await incrementUsageMetric(orgId, "csv_exports");
        return new NextResponse(JSON.stringify(jsonPayload, null, 2), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="nyx-gst-einvoice-irp-${dateStamp}.json"`,
          },
        });
      }
    } else {
      baseName = "nyx-report";
      csv = toCsv(["Message"], [["Unsupported report type"]]);
    }

    // UTF-8 BOM makes Excel parse currency symbols (₹, €, £) cleanly without garbling
    const payload = format === "excel" ? `\uFEFF${csv}` : csv;
    const filename = format === "excel" ? `${baseName}-excel.csv` : `${baseName}.csv`;

    await incrementUsageMetric(orgId, "csv_exports");

    return new NextResponse(payload, {
      status: 200,
      headers: {
        "Content-Type":
          format === "excel"
            ? "application/vnd.ms-excel; charset=utf-8"
            : "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
