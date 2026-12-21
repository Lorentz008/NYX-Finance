import { NextRequest, NextResponse } from "next/server";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { toCsv } from "@/lib/csv";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reports:export");
    const latestRun = await prisma.reconciliationRun.findFirst({
      where: { organizationId: ctx.organization.id },
      orderBy: { startedAt: "desc" },
    });

    const matches = latestRun
      ? await prisma.reconciliationMatch.findMany({
          where: { organizationId: ctx.organization.id, reconciliationRunId: latestRun.id },
          include: {
            externalTransaction: true,
            externalPayout: true,
          },
          orderBy: { createdAt: "desc" },
          take: 2000,
        })
      : [];

    const csv = toCsv(
      [
        "Match ID",
        "Provider",
        "Provider Tx ID",
        "Tx Net",
        "Payout ID",
        "Payout Net",
        "Status",
        "Stage",
        "Confidence",
        "Discrepancy Type",
        "Difference Minor",
        "Explanation",
        "Review Note",
      ],
      matches.map((m) => [
        m.id,
        m.externalTransaction.provider.toUpperCase(),
        m.externalTransaction.externalTransactionId,
        formatMoney(m.externalTransaction.netAmountMinor, m.externalTransaction.currency),
        m.externalPayout?.externalPayoutId || "",
        m.externalPayout
          ? formatMoney(m.externalPayout.netAmountMinor, m.externalPayout.currency)
          : "",
        m.matchStatus,
        m.matchStage,
        `${m.matchConfidence}%`,
        m.discrepancyType || "",
        m.differenceMinor,
        m.matchReason,
        m.reviewNote || "",
      ])
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="nyx-reconciliation-report.csv"',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
