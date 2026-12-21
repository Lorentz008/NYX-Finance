import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import {
  buildUnifiedWhereClause,
  syncGatewayPaymentsToUnifiedInbox,
} from "@/lib/payments/unified-sync";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const url = new URL(req.url);

    await syncGatewayPaymentsToUnifiedInbox(ctx.organization.id);

    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(url.searchParams.get("limit") || "25", 10) || 25)
    );
    const sortBy = url.searchParams.get("sortBy") || "transactionDate";
    const sortDir = url.searchParams.get("sortDir") === "asc" ? "asc" : "desc";

    const where = buildUnifiedWhereClause(ctx.organization.id, url);

    const orderBy: Prisma.ExternalTransactionOrderByWithRelationInput =
      sortBy === "grossAmountMinor"
        ? { grossAmountMinor: sortDir }
        : sortBy === "netAmountMinor"
          ? { netAmountMinor: sortDir }
          : sortBy === "status"
            ? { status: sortDir }
            : sortBy === "provider"
              ? { provider: sortDir }
              : { transactionDate: sortDir };

    const [transactions, total, providersRows, currencyRows] = await Promise.all([
      prisma.externalTransaction.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, email: true } },
          paymentLink: { select: { id: true, shortCode: true, title: true } },
          qrCode: { select: { id: true, title: true, qrType: true } },
          invoice: { select: { id: true, invoiceNumber: true } },
          providerConnection: { select: { id: true, displayName: true, mode: true } },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.externalTransaction.count({ where }),
      prisma.externalTransaction.findMany({
        where: { organizationId: ctx.organization.id },
        distinct: ["provider"],
        select: { provider: true },
      }),
      prisma.externalTransaction.findMany({
        where: { organizationId: ctx.organization.id },
        distinct: ["currency"],
        select: { currency: true },
      }),
    ]);

    return NextResponse.json({
      transactions,
      facets: {
        providers: providersRows.map((p) => p.provider),
        currencies: currencyRows.map((c) => c.currency),
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      timezone: ctx.organization.timezone,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
