import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { createSimulatedSettlement } from "@/lib/payment-engine/service";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:read");

    const [settlements, externalPayouts, unsettledAgg] = await Promise.all([
      prisma.settlement.findMany({
        where: { organizationId: ctx.organization.id },
        orderBy: { createdAt: "desc" },
      }),
      prisma.externalPayout.findMany({
        where: { organizationId: ctx.organization.id },
        include: {
          providerConnection: { select: { id: true, displayName: true, mode: true } },
        },
        orderBy: [{ initiatedAt: "desc" }, { createdAt: "desc" }],
        take: 100,
      }),
      prisma.payment.aggregate({
        where: {
          organizationId: ctx.organization.id,
          status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
          settlementId: null,
        },
        _sum: { amountMinor: true, feeMinor: true, taxMinor: true, refundedMinor: true },
        _count: { id: true },
      }),
    ]);

    const gross = unsettledAgg._sum.amountMinor ?? 0;
    const fee = unsettledAgg._sum.feeMinor ?? 0;
    const tax = unsettledAgg._sum.taxMinor ?? 0;
    const refundDeductions = unsettledAgg._sum.refundedMinor ?? 0;

    return NextResponse.json({
      currency: ctx.organization.currency,
      settlements,
      externalPayouts,
      pendingBatch: {
        paymentCount: unsettledAgg._count.id,
        grossMinor: gross,
        feeMinor: fee,
        taxMinor: tax,
        refundDeductionsMinor: refundDeductions,
        netMinor: Math.max(0, gross - fee - tax - refundDeductions),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:write");
    const rl = await enforceRateLimitPolicy("payouts_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const settlement = await createSimulatedSettlement({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
    });
    return NextResponse.json({ settlement }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
