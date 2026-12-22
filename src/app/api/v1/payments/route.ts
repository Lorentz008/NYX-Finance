import { NextRequest, NextResponse } from "next/server";
import type { PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { createOrderAndPayment } from "@/lib/payment-engine/service";
import { recordApiRequestLog } from "@/lib/audit";

const createPaymentSchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).optional(),
  method: z.enum([
    "UPI",
    "CARD_CREDIT",
    "CARD_DEBIT",
    "NET_BANKING",
    "WALLET",
    "INTERNATIONAL",
  ]),
  customerId: z.string().optional(),
  customerName: z.string().max(100).optional(),
  customerEmail: z.string().email().optional(),
  description: z.string().max(240).optional(),
  simulateOutcome: z.enum(["captured", "authorized", "failed"]).optional().default("captured"),
  safeMethodDetails: z
    .object({
      brand: z.string().max(40).optional(),
      last4: z.string().max(4).optional(),
      vpaMasked: z.string().max(80).optional(),
      bankName: z.string().max(60).optional(),
      walletName: z.string().max(60).optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() || "";
    const status = url.searchParams.get("status") || "";
    const method = url.searchParams.get("method") || "";
    const dateRange = url.searchParams.get("range") || "all";
    const sortBy = url.searchParams.get("sortBy") || "createdAt";
    const sortDir = url.searchParams.get("sortDir") === "asc" ? "asc" : "desc";
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(url.searchParams.get("limit") || "25", 10) || 25)
    );
    const startDateParam = url.searchParams.get("startDate");
    const endDateParam = url.searchParams.get("endDate");
    const simulatedFilter = url.searchParams.get("simulated") || "ALL";

    const where: Prisma.PaymentWhereInput = {
      organizationId: ctx.organization.id,
    };

    if (status && status !== "ALL") {
      where.status = status as PaymentStatus;
    }
    if (method && method !== "ALL") {
      where.method = method as PaymentMethod;
    }
    if (simulatedFilter === "DEMO") {
      where.isSimulated = true;
    } else if (simulatedFilter === "LIVE") {
      where.isSimulated = false;
    }

    if (startDateParam || endDateParam) {
      const createdFilter: Prisma.DateTimeFilter = {};
      if (startDateParam) {
        const d = new Date(startDateParam);
        if (!Number.isNaN(d.getTime())) createdFilter.gte = d;
      }
      if (endDateParam) {
        const d = new Date(endDateParam);
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999);
          createdFilter.lte = d;
        }
      }
      if (Object.keys(createdFilter).length > 0) {
        where.createdAt = createdFilter;
      }
    } else if (dateRange !== "all") {
      const days =
        dateRange === "7d" ? 7 : dateRange === "30d" ? 30 : dateRange === "90d" ? 90 : 0;
      if (days > 0) {
        where.createdAt = { gte: new Date(Date.now() - days * 86_400_000) };
      }
    }
    if (search) {
      where.OR = [
        { id: { contains: search, mode: "insensitive" } },
        { providerPaymentId: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { customer: { name: { contains: search, mode: "insensitive" } } },
        { customer: { email: { contains: search, mode: "insensitive" } } },
        { order: { receipt: { contains: search, mode: "insensitive" } } },
      ];
    }

    const orderBy: Prisma.PaymentOrderByWithRelationInput =
      sortBy === "amountMinor"
        ? { amountMinor: sortDir }
        : sortBy === "status"
          ? { status: sortDir }
          : { createdAt: sortDir };

    const [total, payments] = await Promise.all([
      prisma.payment.count({ where }),
      prisma.payment.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, email: true, phone: true } },
          order: { select: { id: true, receipt: true } },
          settlement: { select: { id: true, utr: true, status: true } },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return NextResponse.json({
      payments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key");
    const replay = await checkIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/payments",
      body,
    });
    if (replay) return replay;

    const parsed = createPaymentSchema.parse(body);

    const { order, payment } = await createOrderAndPayment({
      organizationId: ctx.organization.id,
      mode: ctx.organization.mode,
      amountMinor: parsed.amountMinor,
      currency: parsed.currency || ctx.organization.currency,
      method: parsed.method,
      customerId: parsed.customerId,
      customerName: parsed.customerName,
      customerEmail: parsed.customerEmail,
      description: parsed.description,
      simulateOutcome: parsed.simulateOutcome,
      safeMethodDetails: parsed.safeMethodDetails,
      idempotencyKey,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
    });

    const responsePayload = { payment, order };
    await saveIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/payments",
      body,
      statusCode: 201,
      responseBody: responsePayload,
    });

    await recordApiRequestLog({
      organizationId: ctx.organization.id,
      apiKeyId: ctx.apiKey?.id,
      method: "POST",
      path: "/api/v1/payments",
      statusCode: 201,
      latencyMs: Date.now() - start,
      idempotencyKey,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(responsePayload, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
