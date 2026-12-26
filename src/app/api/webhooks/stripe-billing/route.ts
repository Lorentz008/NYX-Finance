import type { PlanTier, SubscriptionStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { changeOrganizationPlan } from "@/lib/billing/entitlements";
import { verifyStripeBillingSignature } from "@/lib/billing/stripe-billing";
import { recordAuditLog } from "@/lib/audit";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

function mapStripeStatus(status?: string): SubscriptionStatus {
  const s = (status || "").toLowerCase();
  if (s === "trialing") return "TRIALING";
  if (s === "past_due" || s === "unpaid") return "PAST_DUE";
  if (s === "canceled" || s === "cancelled") return "CANCELLED";
  return "ACTIVE";
}

function normalizeTier(tier?: string): PlanTier {
  const u = (tier || "").toUpperCase();
  if (u === "STARTER" || u === "GROWTH" || u === "BUSINESS") return u;
  return "FREE";
}

export async function POST(req: NextRequest) {
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);

  const secret = process.env.STRIPE_BILLING_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: { code: "WEBHOOK_NOT_CONFIGURED", message: "STRIPE_BILLING_WEBHOOK_SECRET is not set." } },
      { status: 503 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const sig = req.headers.get("stripe-signature");
  if (!verifyStripeBillingSignature(rawBody, sig, secret)) {
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Stripe billing webhook signature verification failed." } },
      { status: 400 }
    );
  }

  let event: {
    id: string;
    type: string;
    data?: {
      object?: {
        id?: string;
        customer?: string;
        subscription?: string;
        status?: string;
        cancel_at_period_end?: boolean;
        current_period_end?: number;
        metadata?: Record<string, string>;
      };
    };
  };

  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid webhook payload." } },
      { status: 400 }
    );
  }

  const existing = await prisma.incomingProviderEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: "stripe_billing",
        externalEventId: event.id,
      },
    },
  });
  if (existing) {
    return NextResponse.json({ received: true, deduplicated: true });
  }

  const obj = event.data?.object;
  const orgId = obj?.metadata?.organizationId;

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: orgId || null,
        provider: "stripe_billing",
        externalEventId: event.id,
        eventType: event.type,
        payload: JSON.parse(rawBody),
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, deduplicated: true });
    }
    throw err;
  }

  if (orgId) {
    const targetTier = normalizeTier(obj?.metadata?.targetTier);

    if (
      event.type === "checkout.session.completed" ||
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated"
    ) {
      await changeOrganizationPlan({
        organizationId: orgId,
        targetTier,
        status: mapStripeStatus(obj?.status),
        stripeCustomerId: obj?.customer ?? undefined,
        stripeSubscriptionId: obj?.subscription ?? obj?.id ?? undefined,
        currentPeriodEnd: obj?.current_period_end
          ? new Date(obj.current_period_end * 1000)
          : undefined,
        cancelAtPeriodEnd: obj?.cancel_at_period_end ?? false,
      });

      await recordAuditLog({
        organizationId: orgId,
        action: `billing.stripe_${event.type}`,
        resourceType: "OrganizationSubscription",
        metadata: { eventId: event.id, planTier: targetTier },
      });
    } else if (event.type === "customer.subscription.deleted") {
      await changeOrganizationPlan({
        organizationId: orgId,
        targetTier: "FREE",
        status: "CANCELLED",
        cancelAtPeriodEnd: false,
      });
    } else if (event.type === "invoice.payment_failed") {
      await prisma.organizationSubscription.updateMany({
        where: { organizationId: orgId },
        data: { status: "PAST_DUE" },
      });
    }
  }

  return NextResponse.json({ received: true });
}
