import { NextRequest, NextResponse } from "next/server";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { toCsv } from "@/lib/csv";
import {
  buildUnifiedWhereClause,
  syncGatewayPaymentsToUnifiedInbox,
} from "@/lib/payments/unified-sync";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reports:export");
    const url = new URL(req.url);

    await syncGatewayPaymentsToUnifiedInbox(ctx.organization.id);
    const where = buildUnifiedWhereClause(ctx.organization.id, url);

    const rows = await prisma.externalTransaction.findMany({
      where,
      include: {
        customer: { select: { name: true, email: true } },
        invoice: { select: { invoiceNumber: true } },
        paymentLink: { select: { shortCode: true } },
      },
      orderBy: { transactionDate: "desc" },
      take: 2000,
    });

    const csv = toCsv(
      [
        "NYX ID",
        "Provider",
        "Provider Transaction ID",
        "Source",
        "Customer",
        "Customer Email",
        "Gross Amount",
        "Fee Amount",
        "Tax Amount",
        "Net Amount",
        "Currency",
        "Method",
        "Status",
        "Reconciliation Status",
        "Invoice",
        "Payment Link",
        "Transaction Date (UTC)",
        "Mode",
      ],
      rows.map((r) => [
        r.id,
        r.provider.toUpperCase(),
        r.externalTransactionId,
        r.sourceType,
        r.customer?.name || "",
        r.customer?.email || "",
        formatMoney(r.grossAmountMinor, r.currency),
        formatMoney(r.feeMinor, r.currency),
        formatMoney(r.taxMinor, r.currency),
        formatMoney(r.netAmountMinor, r.currency),
        r.currency,
        r.paymentMethod,
        r.status,
        r.reconciliationStatus,
        r.invoice?.invoiceNumber || "",
        r.paymentLink?.shortCode || "",
        r.transactionDate.toISOString(),
        r.isSimulated ? "TEST/DEMO" : "LIVE",
      ])
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="nyx-all-payments.csv"',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
