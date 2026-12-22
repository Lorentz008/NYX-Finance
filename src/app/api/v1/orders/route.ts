import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateShortCode } from "@/lib/crypto";
import { getPaymentProvider } from "@/lib/payment-engine/provider-registry";
import { recordApiRequestLog, recordAuditLog } from "@/lib/audit";

const createOrderSchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).optional(),
  receipt: z.string().min(2).max(64).optional(),
  customerId: z.string().optional(),
  description: z.string().max(240).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const orders = await prisma.order.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        customer: { select: { id: true, name: true, email: true } },
        payments: {
          select: { id: true, status: true, method: true, amountMinor: true, createdAt: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return NextResponse.json({ orders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("orders_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key");
    const replay = await checkIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/orders",
      body,
    });
    if (replay) return replay;

    const parsed = createOrderSchema.parse(body);
    const currency = parsed.currency || ctx.organization.currency;
    const receipt = parsed.receipt || `rcpt_${generateShortCode("nyx")}`;

    if (parsed.customerId) {
      const cust = await prisma.customer.findFirst({
        where: {
          id: parsed.customerId,
          organizationId: ctx.organization.id,
          deletedAt: null,
        },
      });
      if (!cust) {
        return NextResponse.json(
          { error: { code: "CUSTOMER_NOT_FOUND", message: "Invalid customerId." } },
          { status: 404 }
        );
      }
    }

    const provider = getPaymentProvider(ctx.organization.mode);
    const providerOrder = await provider.createOrder({
      amountMinor: parsed.amountMinor,
      currency,
      receipt,
    });

    const order = await prisma.order.create({
      data: {
        organizationId: ctx.organization.id,
        customerId: parsed.customerId ?? null,
        receipt,
        amountMinor: parsed.amountMinor,
        currency,
        status: "CREATED",
        description: parsed.description ?? null,
        providerOrderId: providerOrder.providerOrderId,
      },
      include: { customer: { select: { id: true, name: true, email: true } } },
    });

    const responsePayload = { order, isSimulated: providerOrder.isSimulated };
    await saveIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/orders",
      body,
      statusCode: 201,
      responseBody: responsePayload,
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "order.created",
      resourceType: "Order",
      resourceId: order.id,
    });

    await recordApiRequestLog({
      organizationId: ctx.organization.id,
      apiKeyId: ctx.apiKey?.id,
      method: "POST",
      path: "/api/v1/orders",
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
