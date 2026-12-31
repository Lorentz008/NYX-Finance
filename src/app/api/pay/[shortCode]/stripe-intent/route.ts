import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptJson } from "@/lib/security/encryption";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import type { DecryptedProviderCredentials } from "@/lib/integrations/base/types";
import {
  computeStripeConnectFeeSplit,
  extractStripeSplitConfigFromAddress,
} from "@/lib/integrations/stripe/connect-splits";

const stripeIntentSchema = z.object({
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
    const parsed = stripeIntentSchema.parse(await req.json().catch(() => ({})));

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
        "STRIPE_CONNECTION_REQUIRED",
        "This payment link is not connected to a Stripe integration."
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
      link.providerConnectionId
    );
    if (connection.provider !== "STRIPE" || !adapter.createPaymentIntent) {
      throw new HttpError(
        400,
        "NOT_A_STRIPE_LINK",
        "Embedded Stripe checkout is only available for Stripe-connected links."
      );
    }

    let publishableKey: string | null = null;
    if (connection.encryptedCredentials) {
      const creds = decryptJson<DecryptedProviderCredentials>(connection.encryptedCredentials);
      if (creds.apiKeyId && creds.apiKeyId.trim().startsWith("pk_")) {
        publishableKey = creds.apiKeyId.trim();
      }
    }

    const splitConfig = extractStripeSplitConfigFromAddress(link.organization.address);
    const split = computeStripeConnectFeeSplit({
      grossAmountMinor: payAmount,
      config: splitConfig,
    });

    const intent = await adapter.createPaymentIntent({
      amountMinor: payAmount,
      currency: link.currency,
      description: link.title,
      referenceId: link.referenceId || link.shortCode,
      customerEmail: parsed.customerEmail || link.customerEmail || undefined,
      metadata: {
        shortCode: link.shortCode,
        paymentLinkId: link.id,
        nyxOrgId: link.organizationId,
      },
      connectSplit:
        split.shouldSplit && splitConfig.destinationAccountId
          ? {
              destinationAccountId: splitConfig.destinationAccountId,
              applicationFeeMinor: split.applicationFeeMinor,
            }
          : undefined,
    });

    await prisma.order.create({
      data: {
        organizationId: link.organizationId,
        customerId: link.customerId,
        receipt: `${link.shortCode}_${Date.now()}`,
        amountMinor: payAmount,
        currency: link.currency,
        status: "CREATED",
        description: link.title,
        providerOrderId: intent.paymentIntentId,
        notes: {
          shortCode: link.shortCode,
          customerName: parsed.customerName || link.customerName || null,
          customerEmail: parsed.customerEmail || link.customerEmail || null,
          stripeConnectSplitApplied: split.shouldSplit,
          applicationFeeMinor: split.applicationFeeMinor,
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({
      paymentIntentId: intent.paymentIntentId,
      clientSecret: intent.clientSecret,
      publishableKey,
      hostedCheckoutUrl: link.providerUrl,
      amountMinor: payAmount,
      currency: link.currency,
      mode: connection.mode,
      connectSplitApplied: split.shouldSplit,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
