import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { createOrderAndPayment } from "@/lib/payment-engine/service";
import { recordAuditLog } from "@/lib/audit";

const createSubSchema = z.object({
  planId: z.string().min(1),
  customerId: z.string().min(1),
  method: z
    .enum(["UPI", "CARD_CREDIT", "CARD_DEBIT", "NET_BANKING", "WALLET", "INTERNATIONAL"])
    .optional()
    .default("CARD_CREDIT"),
  totalCount: z.number().int().min(1).max(360).optional().default(120),
});

function addInterval(from: Date, interval: string): Date {
  const next = new Date(from);
  if (interval === "QUARTERLY") next.setMonth(next.getMonth() + 3);
  else if (interval === "ANNUAL") next.setFullYear(next.getFullYear() + 1);
  else next.setMonth(next.getMonth() + 1);
  return next;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:read");
    const subscriptions = await prisma.subscription.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        plan: true,
        customer: { select: { id: true, name: true, email: true } },
        payments: {
          select: { id: true, amountMinor: true, status: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 5,
        },
        _count: { select: { invoices: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ subscriptions });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createSubSchema.parse(await req.json());

    const [plan, customer] = await Promise.all([
      prisma.subscriptionPlan.findFirst({
        where: { id: parsed.planId, organizationId: ctx.organization.id, active: true },
      }),
      prisma.customer.findFirst({
        where: { id: parsed.customerId, organizationId: ctx.organization.id, deletedAt: null },
      }),
    ]);

    if (!plan) throw new HttpError(404, "PLAN_NOT_FOUND", "Subscription plan not found.");
    if (!customer) throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");

    const now = new Date();
    const isTrial = plan.trialDays > 0;
    const periodEnd = isTrial
      ? new Date(now.getTime() + plan.trialDays * 86_400_000)
      : addInterval(now, plan.interval);

    // Real Razorpay or Stripe Recurring Subscription path when plan is backed by a connected provider
    if (
      (plan.provider === "razorpay" || plan.provider === "stripe") &&
      plan.providerConnectionId &&
      plan.providerPlanId
    ) {
      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        plan.providerConnectionId
      );
      if (!adapter.createSubscription) {
        throw new HttpError(
          400,
          "PROVIDER_SUBSCRIPTION_UNSUPPORTED",
          "Connected provider does not support subscriptions."
        );
      }

      const remoteSub = await adapter.createSubscription({
        providerPlanId: plan.providerPlanId,
        totalCount: parsed.totalCount,
        trialDays: plan.trialDays,
        customerName: customer.name,
        customerEmail: customer.email,
        customerPhone: customer.phone || undefined,
        notes: {
          nyx_org_id: ctx.organization.id,
          nyx_customer_id: customer.id,
        },
      });

      const isStripe = connection.provider === "STRIPE";
      const mandateType = isStripe
        ? "STRIPE_RECURRING"
        : parsed.method === "UPI"
          ? "RAZORPAY_UPI_AUTOPAY"
          : "RAZORPAY_MANDATE";

      const subscription = await prisma.subscription.create({
        data: {
          organizationId: ctx.organization.id,
          planId: plan.id,
          customerId: customer.id,
          providerConnectionId: connection.id,
          provider: connection.provider.toLowerCase(),
          providerSubscriptionId: remoteSub.providerSubscriptionId,
          mode: connection.mode,
          status: isTrial ? "TRIALING" : "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          nextBillingAt: periodEnd,
          isSimulated: connection.mode === "TEST",
          mandateType,
        },
        include: { plan: true, customer: true },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: isStripe ? "subscription.stripe_created" : "subscription.razorpay_created",
        resourceType: "Subscription",
        resourceId: subscription.id,
        metadata: {
          provider: connection.provider.toLowerCase(),
          providerSubscriptionId: remoteSub.providerSubscriptionId,
          mandateType: subscription.mandateType,
        },
      });

      return NextResponse.json(
        {
          subscription,
          mandateUrl: remoteSub.shortUrl || null,
        },
        { status: 201 }
      );
    }

    const subscription = await prisma.subscription.create({
      data: {
        organizationId: ctx.organization.id,
        planId: plan.id,
        customerId: customer.id,
        status: isTrial ? "TRIALING" : "ACTIVE",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        nextBillingAt: periodEnd,
        isSimulated: true,
        mandateType: "SIMULATED_MANDATE",
      },
      include: { plan: true, customer: true },
    });

    const invoiceNumber = `INV-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;

    if (!isTrial) {
      const { payment } = await createOrderAndPayment({
        organizationId: ctx.organization.id,
        mode: ctx.organization.mode,
        amountMinor: plan.amountMinor,
        currency: plan.currency,
        method: parsed.method,
        customerId: customer.id,
        subscriptionId: subscription.id,
        description: `Simulated subscription initial charge: ${plan.name}`,
        simulateOutcome: "captured",
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
      });

      await prisma.invoice.create({
        data: {
          organizationId: ctx.organization.id,
          subscriptionId: subscription.id,
          customerId: customer.id,
          paymentId: payment.id,
          invoiceNumber,
          amountMinor: plan.amountMinor,
          taxMinor: 0,
          currency: plan.currency,
          status: payment.status === "CAPTURED" ? "PAID" : "ISSUED",
          periodStart: now,
          periodEnd,
          paidAt: payment.status === "CAPTURED" ? now : null,
          isSimulated: true,
        },
      });
    } else {
      await prisma.invoice.create({
        data: {
          organizationId: ctx.organization.id,
          subscriptionId: subscription.id,
          customerId: customer.id,
          invoiceNumber,
          amountMinor: 0,
          taxMinor: 0,
          currency: plan.currency,
          status: "PAID",
          periodStart: now,
          periodEnd,
          paidAt: now,
          isSimulated: true,
        },
      });
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "subscription.created",
      resourceType: "Subscription",
      resourceId: subscription.id,
    });

    return NextResponse.json({ subscription }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
