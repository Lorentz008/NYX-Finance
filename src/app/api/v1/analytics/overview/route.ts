import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import {
  computeFinancialIntelligence,
  resolveFinOpsDateWindow,
} from "@/lib/finance/intelligence";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "analytics:read");
    const url = new URL(req.url);
    const range = url.searchParams.get("range") || "30d";
    const granularity = url.searchParams.get("granularity") || "daily";
    const startDateParam = url.searchParams.get("startDate");
    const endDateParam = url.searchParams.get("endDate");
    const providerParam = url.searchParams.get("provider");
    const currencyParam = url.searchParams.get("currency");

    const now = new Date();
    const window = resolveFinOpsDateWindow(range, startDateParam, endDateParam);
    const startDate = window.startDate ?? undefined;
    const endDate = window.endDate ?? now;
    const prevStartDate = startDate
      ? new Date(startDate.getTime() - Math.max(86_400_000, endDate.getTime() - startDate.getTime()))
      : undefined;

    const orgId = ctx.organization.id;
    const dateFilter = startDate
      ? window.endDate
        ? { gte: startDate, lte: window.endDate }
        : { gte: startDate }
      : undefined;

    const finops = await computeFinancialIntelligence({
      organizationId: orgId,
      defaultCurrency: ctx.organization.currency,
      range,
      startDate: startDateParam,
      endDate: endDateParam,
      provider: providerParam,
      currency: currencyParam,
    });

    const [
      payments,
      prevPayments,
      refunds,
      prevRefunds,
      customersCount,
      pendingSettlements,
      settledAgg,
      settlements,
      recentPayments,
      failedPayments,
      webhookEvents,
      apiLogs,
      openDisputesCount,
      activeApiKeysCount,
    ] = await Promise.all([
      prisma.payment.findMany({
        where: {
          organizationId: orgId,
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        orderBy: { createdAt: "asc" },
      }),
      prevStartDate && startDate
        ? prisma.payment.findMany({
            where: {
              organizationId: orgId,
              createdAt: { gte: prevStartDate, lt: startDate },
            },
          })
        : Promise.resolve([]),
      prisma.refund.findMany({
        where: {
          organizationId: orgId,
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
      }),
      prevStartDate && startDate
        ? prisma.refund.findMany({
            where: {
              organizationId: orgId,
              createdAt: { gte: prevStartDate, lt: startDate },
            },
          })
        : Promise.resolve([]),
      prisma.customer.count({
        where: { organizationId: orgId, deletedAt: null },
      }),
      prisma.payment.aggregate({
        where: {
          organizationId: orgId,
          status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
          settlementId: null,
        },
        _sum: { amountMinor: true, feeMinor: true, taxMinor: true, refundedMinor: true },
        _count: { id: true },
      }),
      prisma.settlement.aggregate({
        where: { organizationId: orgId, status: "SETTLED" },
        _sum: { netMinor: true },
      }),
      prisma.settlement.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.payment.findMany({
        where: { organizationId: orgId },
        include: {
          customer: { select: { id: true, name: true, email: true } },
          order: { select: { id: true, receipt: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.payment.findMany({
        where: { organizationId: orgId, status: "FAILED" },
        include: {
          customer: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.webhookEvent.findMany({
        where: { organizationId: orgId },
        select: { deliveryStatus: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.apiRequestLog.findMany({
        where: { organizationId: orgId },
        select: { statusCode: true, latencyMs: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.dispute.count({
        where: {
          organizationId: orgId,
          status: { in: ["OPEN", "UNDER_REVIEW", "EVIDENCE_SUBMITTED"] },
        },
      }),
      prisma.apiKey.count({
        where: { organizationId: orgId, revokedAt: null },
      }),
    ]);

    let grossVolumeMinor = 0;
    let successfulVolumeMinor = 0;
    let subscriptionRevenueMinor = 0;
    let successfulCount = 0;
    let failedCount = 0;
    let feeTotalMinor = 0;
    let taxTotalMinor = 0;

    const methodMap = new Map<string, { method: string; volumeMinor: number; count: number }>();
    const seriesMap = new Map<
      string,
      { label: string; volumeMinor: number; successfulCount: number; failedCount: number }
    >();

    for (const p of payments) {
      grossVolumeMinor += p.amountMinor;
      const isSuccess =
        p.status === "CAPTURED" ||
        p.status === "PARTIALLY_REFUNDED" ||
        p.status === "REFUNDED";
      if (isSuccess) {
        successfulVolumeMinor += p.amountMinor;
        successfulCount += 1;
        feeTotalMinor += p.feeMinor;
        taxTotalMinor += p.taxMinor;
        if (p.subscriptionId) {
          subscriptionRevenueMinor += Math.max(0, p.amountMinor - p.refundedMinor);
        }
      } else if (p.status === "FAILED") {
        failedCount += 1;
      }

      const prevMethod = methodMap.get(p.method) ?? {
        method: p.method,
        volumeMinor: 0,
        count: 0,
      };
      prevMethod.volumeMinor += p.amountMinor;
      prevMethod.count += 1;
      methodMap.set(p.method, prevMethod);

      const d = p.createdAt;
      let bucketKey = d.toISOString().slice(0, 10);
      if (granularity === "weekly") {
        const weekStart = new Date(d);
        weekStart.setDate(d.getDate() - d.getDay());
        bucketKey = weekStart.toISOString().slice(0, 10);
      } else if (granularity === "monthly") {
        bucketKey = d.toISOString().slice(0, 7);
      } else if (granularity === "yearly") {
        bucketKey = d.toISOString().slice(0, 4);
      }

      const prevSeries = seriesMap.get(bucketKey) ?? {
        label: bucketKey,
        volumeMinor: 0,
        successfulCount: 0,
        failedCount: 0,
      };
      if (isSuccess) {
        prevSeries.volumeMinor += p.amountMinor;
        prevSeries.successfulCount += 1;
      } else if (p.status === "FAILED") {
        prevSeries.failedCount += 1;
      }
      seriesMap.set(bucketKey, prevSeries);
    }

    const totalRefundsMinor = refunds.reduce((acc, r) => acc + r.amountMinor, 0);
    const totalAttempts = payments.length;
    const successRate =
      totalAttempts > 0 ? Math.round((successfulCount / totalAttempts) * 1000) / 10 : 0;
    const failureRate =
      totalAttempts > 0 ? Math.round((failedCount / totalAttempts) * 1000) / 10 : 0;
    const refundRate =
      successfulVolumeMinor > 0
        ? Math.round((totalRefundsMinor / successfulVolumeMinor) * 1000) / 10
        : 0;
    const avgTransactionMinor =
      successfulCount > 0 ? Math.round(successfulVolumeMinor / successfulCount) : 0;
    const netCollectedMinor = Math.max(
      0,
      successfulVolumeMinor - totalRefundsMinor - feeTotalMinor - taxTotalMinor
    );

    // Previous period comparison
    let prevGross = 0;
    let prevSuccessVol = 0;
    let prevSuccessCount = 0;
    let prevFee = 0;
    let prevTax = 0;
    for (const pp of prevPayments) {
      prevGross += pp.amountMinor;
      if (
        pp.status === "CAPTURED" ||
        pp.status === "PARTIALLY_REFUNDED" ||
        pp.status === "REFUNDED"
      ) {
        prevSuccessVol += pp.amountMinor;
        prevSuccessCount += 1;
        prevFee += pp.feeMinor;
        prevTax += pp.taxMinor;
      }
    }
    const prevRefundMinor = prevRefunds.reduce((acc, r) => acc + r.amountMinor, 0);
    const prevSuccessRate =
      prevPayments.length > 0
        ? Math.round((prevSuccessCount / prevPayments.length) * 1000) / 10
        : 0;
    const prevNetCollected = Math.max(
      0,
      prevSuccessVol - prevRefundMinor - prevFee - prevTax
    );

    const customerPaymentCounts = new Map<string, number>();
    for (const p of payments) {
      if (p.customerId && p.status !== "FAILED") {
        customerPaymentCounts.set(
          p.customerId,
          (customerPaymentCounts.get(p.customerId) ?? 0) + 1
        );
      }
    }
    const activeCustomersInPeriod = customerPaymentCounts.size;
    const repeatCustomers = Array.from(customerPaymentCounts.values()).filter((c) => c > 1).length;
    const repeatCustomerRate =
      activeCustomersInPeriod > 0
        ? Math.round((repeatCustomers / activeCustomersInPeriod) * 1000) / 10
        : 0;

    const pendingGross = pendingSettlements._sum.amountMinor ?? 0;
    const pendingFees = pendingSettlements._sum.feeMinor ?? 0;
    const pendingTax = pendingSettlements._sum.taxMinor ?? 0;
    const pendingRefunds = pendingSettlements._sum.refundedMinor ?? 0;
    const pendingNetSettlementMinor = Math.max(
      0,
      pendingGross - pendingFees - pendingTax - pendingRefunds
    );

    const deliveredWebhooks = webhookEvents.filter((w) => w.deliveryStatus === "DELIVERED").length;
    const webhookDeliveryRate =
      webhookEvents.length > 0
        ? Math.round((deliveredWebhooks / webhookEvents.length) * 1000) / 10
        : 100;
    const avgApiLatencyMs =
      apiLogs.length > 0
        ? Math.round(apiLogs.reduce((acc, l) => acc + l.latencyMs, 0) / apiLogs.length)
        : 0;
    const apiSuccessCount = apiLogs.filter((l) => l.statusCode < 400).length;
    const apiSuccessRate =
      apiLogs.length > 0 ? Math.round((apiSuccessCount / apiLogs.length) * 1000) / 10 : 100;

    return NextResponse.json({
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        currency: ctx.organization.currency,
        baseCurrency: ctx.organization.currency,
        timezone: ctx.organization.timezone || "UTC",
        mode: ctx.organization.mode,
        isDemo: ctx.organization.isDemo,
      },
      finops,
      metrics: {
        grossVolumeMinor,
        successfulVolumeMinor,
        netCollectedMinor,
        providerFeesMinor: feeTotalMinor,
        taxTotalMinor,
        subscriptionRevenueMinor,
        netSettledMinor: settledAgg._sum.netMinor ?? 0,
        totalPaymentsCount: totalAttempts,
        successfulPaymentsCount: successfulCount,
        failedPaymentsCount: failedCount,
        totalRefundsMinor,
        refundsCount: refunds.length,
        pendingSettlementMinor: pendingNetSettlementMinor,
        pendingSettlementCount: pendingSettlements._count.id,
        totalCustomers: customersCount,
        avgTransactionMinor,
        successRate,
        failureRate,
        refundRate,
        repeatCustomerRate,
      },
      previousMetrics: startDate
        ? {
            grossVolumeMinor: prevGross,
            successfulVolumeMinor: prevSuccessVol,
            netCollectedMinor: prevNetCollected,
            totalRefundsMinor: prevRefundMinor,
            successRate: prevSuccessRate,
            totalPaymentsCount: prevPayments.length,
          }
        : null,
      operationalHealth: {
        webhookDeliveryRate,
        webhookEventsSampled: webhookEvents.length,
        avgApiLatencyMs,
        apiSuccessRate,
        openDisputesCount,
        activeApiKeysCount,
      },
      volumeSeries: Array.from(seriesMap.values()),
      methodDistribution: Array.from(methodMap.values()),
      recentTransactions: recentPayments,
      failedAlerts: failedPayments,
      recentSettlements: settlements,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
