import { NextRequest, NextResponse } from "next/server";
import type { ReconciliationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { runOrganizationReconciliation } from "@/lib/reconciliation/engine";
import { incrementUsageMetric } from "@/lib/billing/entitlements";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reconciliation:read");
    const url = new URL(req.url);
    const statusFilter = url.searchParams.get("status") || "ALL";

    const [runs, latestRun] = await Promise.all([
      prisma.reconciliationRun.findMany({
        where: { organizationId: ctx.organization.id },
        orderBy: { startedAt: "desc" },
        take: 15,
      }),
      prisma.reconciliationRun.findFirst({
        where: { organizationId: ctx.organization.id },
        orderBy: { startedAt: "desc" },
      }),
    ]);

    const matches = latestRun
      ? await prisma.reconciliationMatch.findMany({
          where: {
            organizationId: ctx.organization.id,
            reconciliationRunId: latestRun.id,
            ...(statusFilter !== "ALL"
              ? { matchStatus: statusFilter as ReconciliationStatus }
              : {}),
          },
          include: {
            externalTransaction: {
              select: {
                id: true,
                provider: true,
                externalTransactionId: true,
                externalPayoutRef: true,
                grossAmountMinor: true,
                feeMinor: true,
                netAmountMinor: true,
                currency: true,
                status: true,
                transactionDate: true,
              },
            },
            externalPayout: {
              select: {
                id: true,
                provider: true,
                externalPayoutId: true,
                netAmountMinor: true,
                currency: true,
                settlementStage: true,
                initiatedAt: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 250,
        })
      : [];

    const total = latestRun?.totalTransactions ?? 0;
    const matchPercentage =
      total > 0 ? Math.round(((latestRun?.matchedCount ?? 0) / total) * 1000) / 10 : 0;

    return NextResponse.json({
      latestRun,
      matchPercentage,
      runs,
      matches,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reconciliation:write");
    const run = await runOrganizationReconciliation(ctx.organization.id, ctx.userId);
    await incrementUsageMetric(ctx.organization.id, "reconciliation_runs");

    if (run.discrepancyCount > 0) {
      await prisma.notification.create({
        data: {
          organizationId: ctx.organization.id,
          eventType: "reconciliation.discrepancy",
          title: `${run.discrepancyCount} Reconciliation Discrepancy Detected`,
          message: `Reconciliation run matched ${run.matchedCount}/${run.totalTransactions} transactions with ${run.discrepancyCount} exception(s).`,
          type: "WARNING",
          link: "/dashboard/reconciliation",
        },
      });
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "reconciliation.executed",
      resourceType: "ReconciliationRun",
      resourceId: run.id,
      metadata: {
        total: run.totalTransactions,
        matched: run.matchedCount,
        discrepancies: run.discrepancyCount,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
