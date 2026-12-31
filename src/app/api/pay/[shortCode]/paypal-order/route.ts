import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";

const paypalOrderSchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000).optional(),
  customerName: z.string().trim().max(100).optional(),
  customerEmail: z.string().email().optional().or(z.literal("")),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = paypalOrderSchema.parse(await req.json().catch(() => ({})));

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (link.status === "PAID" || link.status === "CANCELLED" || link.status === "EXPIRED") {
      throw new HttpError(400, "LINK_NOT_PAYABLE", `Payment link is ${link.status}.`);
    }
    if (link.expiresAt && link.expiresAt < new Date()) {
      throw new HttpError(400, "LINK_EXPIRED", "Payment link has expired.");
    }

    const connId =
      link.providerConnectionId ||
      (
        await prisma.providerConnection.findFirst({
          where: {
            organizationId: link.organizationId,
            provider: "PAYPAL",
            connectionStatus: { not: "DISCONNECTED" },
          },
          select: { id: true },
        })
      )?.id;

    if (!connId) {
      throw new HttpError(
        400,
        "PAYPAL_CONNECTION_REQUIRED",
        "No connected PayPal integration is configured for this payment link."
      );
    }

    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    if (remainingMinor <= 0) {
      throw new HttpError(400, "LINK_ALREADY_PAID", "Payment link has no remaining balance.");
    }

    const payAmount = link.allowPartial ? parsed.amountMinor ?? remainingMinor : remainingMinor;
    if (payAmount <= 0 || payAmount > remainingMinor) {
      throw new HttpError(
        400,
        "INVALID_PAY_AMOUNT",
        "Requested amount exceeds remaining payment link balance."
      );
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      link.organizationId,
      connId
    );
    if (connection.provider !== "PAYPAL") {
      throw new HttpError(400, "NOT_A_PAYPAL_LINK", "Selected provider connection is not PayPal.");
    }

    const reqOrigin = new URL(req.url).origin;
    const baseReturnUrl = `${reqOrigin}/pay/${encodeURIComponent(shortCode)}`;

    const checkout = await adapter.createCheckoutSession({
      amountMinor: payAmount,
      currency: link.currency,
      description: link.title,
      referenceId: `${link.shortCode}_${Date.now()}`,
      customerEmail: parsed.customerEmail || link.customerEmail || undefined,
      successUrl: `${baseReturnUrl}?paypalReturn=1`,
      cancelUrl: `${baseReturnUrl}?paypalCancelled=1`,
    });

    await prisma.order.create({
      data: {
        organizationId: link.organizationId,
        customerId: link.customerId,
        receipt: `${link.shortCode}_pp_${Date.now()}`,
        amountMinor: payAmount,
        currency: link.currency,
        status: "CREATED",
        description: link.title,
        providerOrderId: checkout.providerSessionId,
        notes: {
          shortCode: link.shortCode,
          provider: "paypal",
          providerConnectionId: connection.id,
          customerName: parsed.customerName || link.customerName || null,
          customerEmail: parsed.customerEmail || link.customerEmail || null,
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({
      paypalOrderId: checkout.providerSessionId,
      approvalUrl: checkout.checkoutUrl,
      amountMinor: payAmount,
      currency: link.currency,
      mode: connection.mode,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
