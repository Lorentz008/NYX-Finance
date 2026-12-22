import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { processPaymentLinkAttempt } from "@/lib/payments/payment-link-checkout";

const payLinkSchema = z.object({
  method: z.enum([
    "UPI",
    "CARD_CREDIT",
    "CARD_DEBIT",
    "NET_BANKING",
    "WALLET",
    "INTERNATIONAL",
  ]),
  amountMinor: z.number().int().positive().optional(),
  customerName: z.string().min(1).max(100).optional(),
  customerEmail: z.string().email().optional(),
  simulateOutcome: z.enum(["captured", "failed"]).optional().default("captured"),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const viewRl = await enforceRateLimitPolicy("public_paylink_view_ip", getClientIp(req));
    if (!viewRl.allowed) return rateLimitExceededResponse(viewRl);

    const { shortCode } = await context.params;
    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
      include: {
        organization: {
          select: { name: true, supportEmail: true, mode: true, isDemo: true },
        },
        payments: {
          select: { id: true, amountMinor: true, status: true, method: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    // Auto-expire if past due
    let status = link.status;
    if (
      (status === "ACTIVE" || status === "PARTIALLY_PAID") &&
      link.expiresAt &&
      link.expiresAt < new Date()
    ) {
      await prisma.paymentLink.update({
        where: { id: link.id },
        data: { status: "EXPIRED" },
      });
      status = "EXPIRED";
    }

    await prisma.paymentLink.update({
      where: { id: link.id },
      data: { clicks: { increment: 1 } },
    });

    return NextResponse.json({
      paymentLink: {
        ...link,
        status,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = payLinkSchema.parse(await req.json());
    const idempotencyKey = req.headers.get("idempotency-key");

    const { payment, paymentLink, replayed } = await processPaymentLinkAttempt({
      shortCode,
      method: parsed.method,
      amountMinor: parsed.amountMinor,
      customerName: parsed.customerName,
      customerEmail: parsed.customerEmail,
      simulateOutcome: parsed.simulateOutcome,
      idempotencyKey,
    });

    return NextResponse.json(
      { payment, paymentLink },
      {
        status: replayed ? 200 : 201,
        ...(replayed ? { headers: { "X-Idempotent-Replay": "true" } } : {}),
      }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
