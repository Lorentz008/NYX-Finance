import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { createOrderAndPayment } from "@/lib/payment-engine/service";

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
  _req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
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
    const rl = checkRateLimit(`paylink:${ip}`, 30, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl.resetAt);

    const { shortCode } = await context.params;
    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
      include: { organization: true },
    });

    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (link.status === "CANCELLED" || link.status === "EXPIRED" || link.status === "PAID") {
      throw new HttpError(
        400,
        "LINK_UNAVAILABLE",
        `Payment link cannot accept payments (status: ${link.status}).`
      );
    }
    if (link.expiresAt && link.expiresAt < new Date()) {
      await prisma.paymentLink.update({
        where: { id: link.id },
        data: { status: "EXPIRED" },
      });
      throw new HttpError(400, "LINK_EXPIRED", "Payment link has expired.");
    }

    const parsed = payLinkSchema.parse(await req.json());
    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    const payAmount = parsed.amountMinor ?? remainingMinor;

    if (!link.allowPartial && payAmount !== remainingMinor) {
      throw new HttpError(
        400,
        "PARTIAL_NOT_ALLOWED",
        "Partial payments are disabled for this link."
      );
    }
    if (payAmount <= 0 || payAmount > remainingMinor) {
      throw new HttpError(
        400,
        "INVALID_AMOUNT",
        `Amount must be between 1 and ${remainingMinor} minor units.`
      );
    }

    const { payment } = await createOrderAndPayment({
      organizationId: link.organizationId,
      mode: link.organization.mode,
      amountMinor: payAmount,
      currency: link.currency,
      method: parsed.method,
      customerId: link.customerId,
      customerName: parsed.customerName || link.customerName || "Link Checkout User",
      customerEmail: parsed.customerEmail || link.customerEmail || undefined,
      paymentLinkId: link.id,
      description: `Payment Link: ${link.title}`,
      simulateOutcome: parsed.simulateOutcome,
    });

    let updatedLink = link;
    if (payment.status === "CAPTURED") {
      const nextPaid = link.amountPaidMinor + payAmount;
      const nextStatus = nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID";
      updatedLink = await prisma.paymentLink.update({
        where: { id: link.id },
        data: {
          amountPaidMinor: nextPaid,
          status: nextStatus,
        },
        include: { organization: true },
      });
    }

    return NextResponse.json({ payment, paymentLink: updatedLink }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
