import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import {
  computeRouteTransferSplit,
  extractRouteSplitConfigFromAddress,
} from "@/lib/integrations/razorpay/route-splits";

const createOrderSchema = z.object({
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
    const parsed = createOrderSchema.parse(await req.json().catch(() => ({})));

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
      include: {
        organization: { select: { id: true, name: true, address: true } },
      },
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
    if (!link.providerConnectionId) {
      throw new HttpError(
        400,
        "RAZORPAY_CONNECTION_REQUIRED",
        "This payment link is not connected to a live Razorpay gateway account."
      );
    }

    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    if (remainingMinor <= 0) {
      throw new HttpError(400, "LINK_ALREADY_PAID", "Payment link has no remaining balance.");
    }

    const payAmount = link.allowPartial
      ? parsed.amountMinor ?? remainingMinor
      : remainingMinor;
    if (payAmount <= 0 || payAmount > remainingMinor) {
      throw new HttpError(
        400,
        "INVALID_PAY_AMOUNT",
        "Requested amount exceeds remaining payment link balance."
      );
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      link.organizationId,
      link.providerConnectionId
    );
    if (connection.provider !== "RAZORPAY") {
      throw new HttpError(
        400,
        "NOT_A_RAZORPAY_LINK",
        "Online Razorpay checkout is only available for Razorpay-connected links."
      );
    }

    const splitConfig = extractRouteSplitConfigFromAddress(link.organization.address);
    const split = computeRouteTransferSplit({
      grossAmountMinor: payAmount,
      config: splitConfig,
    });

    const appUrl =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    const session = await adapter.createCheckoutSession({
      amountMinor: payAmount,
      currency: link.currency,
      description: link.title,
      referenceId: `${link.shortCode}_${Date.now()}`,
      customerEmail: parsed.customerEmail || link.customerEmail || undefined,
      successUrl: `${appUrl}/pay/${link.shortCode}`,
      cancelUrl: `${appUrl}/pay/${link.shortCode}`,
      transfers:
        split.shouldTransfer && splitConfig.linkedAccountId
          ? [
              {
                account: splitConfig.linkedAccountId,
                amount: split.transferAmountMinor,
                currency: link.currency,
                on_hold: splitConfig.onHoldUntilSettlement,
                notes: {
                  nyx_short_code: link.shortCode,
                  retained_commission_minor: String(split.retainedAmountMinor),
                },
              },
            ]
          : undefined,
    });

    const raw = session.rawData as { razorpayKeyId?: string };
    const receiptRef = `${link.shortCode}_${Date.now()}`;
    await prisma.order.create({
      data: {
        organizationId: link.organizationId,
        customerId: link.customerId,
        receipt: receiptRef,
        amountMinor: payAmount,
        currency: link.currency,
        status: "CREATED",
        description: link.title,
        providerOrderId: session.providerSessionId,
        notes: {
          shortCode: link.shortCode,
          customerName: parsed.customerName || link.customerName || null,
          customerEmail: parsed.customerEmail || link.customerEmail || null,
          routeSplitApplied: split.shouldTransfer,
          routeTransferMinor: split.transferAmountMinor,
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({
      razorpayOrderId: session.providerSessionId,
      keyId: raw.razorpayKeyId || "",
      amountMinor: payAmount,
      currency: link.currency,
      businessName: link.organization.name,
      title: link.title,
      description: link.description || link.title,
      prefill: {
        name: parsed.customerName || link.customerName || "",
        email: parsed.customerEmail || link.customerEmail || "",
      },
      mode: connection.mode,
      routeSplitApplied: split.shouldTransfer,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
