import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { createRefundForPayment } from "@/lib/payment-engine/service";
import { createExternalRefundWithReservation } from "@/lib/refunds/external-refund";
import { recordApiRequestLog } from "@/lib/audit";

const refundSchema = z
  .object({
    paymentId: z.string().min(1).optional(),
    externalTransactionId: z.string().min(1).optional(),
    amountMinor: z.number().int().positive().max(1_000_000_000).optional(),
    reason: z.string().max(240).optional(),
    speed: z.enum(["normal", "instant"]).optional().default("normal"),
  })
  .refine((v) => Boolean(v.paymentId || v.externalTransactionId), {
    message: "Either paymentId or externalTransactionId is required.",
  });

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "refunds:read");
    const [refunds, externalRefunds] = await Promise.all([
      prisma.refund.findMany({
        where: { organizationId: ctx.organization.id },
        include: {
          payment: {
            select: {
              id: true,
              amountMinor: true,
              method: true,
              status: true,
              customer: { select: { name: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.externalTransaction.findMany({
        where: { organizationId: ctx.organization.id, transactionType: "REFUND" },
        include: {
          customer: { select: { name: true, email: true } },
        },
        orderBy: { transactionDate: "desc" },
        take: 100,
      }),
    ]);

    return NextResponse.json({ refunds, externalRefunds });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  try {
    const ctx = await requireTenantContext(req, "refunds:write");
    const rl = await enforceRateLimitPolicy("refunds_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key");
    const replay = await checkIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/refunds",
      body,
    });
    if (replay) return replay;

    const parsed = refundSchema.parse(body);
    let result: Record<string, unknown>;

    if (parsed.paymentId) {
      result = await createRefundForPayment({
        organizationId: ctx.organization.id,
        paymentId: parsed.paymentId,
        mode: ctx.organization.mode,
        amountMinor: parsed.amountMinor,
        reason: parsed.reason,
        speed: parsed.speed,
        idempotencyKey,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
      });
    } else {
      result = await createExternalRefundWithReservation({
        organizationId: ctx.organization.id,
        externalTransactionId: parsed.externalTransactionId!,
        amountMinor: parsed.amountMinor,
        reason: parsed.reason,
        speed: parsed.speed,
        idempotencyKey,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
      });
    }

    await saveIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/refunds",
      body,
      statusCode: 201,
      responseBody: result,
    });

    await recordApiRequestLog({
      organizationId: ctx.organization.id,
      apiKeyId: ctx.apiKey?.id,
      method: "POST",
      path: "/api/v1/refunds",
      statusCode: 201,
      latencyMs: Date.now() - start,
      idempotencyKey,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
