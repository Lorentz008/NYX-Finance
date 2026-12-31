import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { createOrderAndPayment } from "@/lib/payment-engine/service";
import { recordAuditLog } from "@/lib/audit";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";

const actionSchema = z.object({
  action: z.enum([
    "cancel",
    "simulate_renewal",
    "simulate_failed_renewal",
    "mark_past_due",
    "complete",
  ]),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:read");
    const { id } = await context.params;
    const subscription = await prisma.subscription.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: {
        plan: true,
        customer: true,
        payments: {
          orderBy: { createdAt: "desc" },
        },
        invoices: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!subscription) {
      throw new HttpError(404, "SUBSCRIPTION_NOT_FOUND", "Subscription not found.");
    }
    return NextResponse.json({ subscription });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:write");
    const { id } = await context.params;
    const { action } = actionSchema.parse(await req.json());

    const sub = await prisma.subscription.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: { plan: true, customer: true },
    });
    if (!sub) {
      throw new HttpError(404, "SUBSCRIPTION_NOT_FOUND", "Subscription not found.");
    }

    if (action === "cancel") {
      if (
        (sub.provider === "razorpay" || sub.provider === "stripe") &&
        sub.providerConnectionId &&
        sub.providerSubscriptionId
      ) {
        const { adapter } = await loadTenantConnectionAdapter(
          ctx.organization.id,
          sub.providerConnectionId
        );
        if (adapter.cancelSubscription) {
          await adapter.cancelSubscription(sub.providerSubscriptionId);
        }
      }

      const updated = await prisma.subscription.update({
        where: { id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          nextBillingAt: null,
        },
      });
      await dispatchWebhookEvent({
        organizationId: ctx.organization.id,
        eventType: "subscription.cancelled",
        payload: { subscriptionId: id, isSimulated: true },
      });
      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "subscription.cancelled",
        resourceType: "Subscription",
        resourceId: id,
      });
      return NextResponse.json({ subscription: updated });
    }

    if (action === "mark_past_due") {
      const updated = await prisma.subscription.update({
        where: { id },
        data: { status: "PAST_DUE" },
      });
      return NextResponse.json({ subscription: updated });
    }

    if (action === "complete") {
      const updated = await prisma.subscription.update({
        where: { id },
        data: { status: "COMPLETED", nextBillingAt: null },
      });
      return NextResponse.json({ subscription: updated });
    }

    if (sub.status === "CANCELLED" || sub.status === "COMPLETED") {
      throw new HttpError(400, "INVALID_STATE", "Cannot renew a cancelled or completed subscription.");
    }

    const now = new Date();
    const nextEnd = new Date(now);
    if (sub.plan.interval === "QUARTERLY") nextEnd.setMonth(nextEnd.getMonth() + 3);
    else if (sub.plan.interval === "ANNUAL") nextEnd.setFullYear(nextEnd.getFullYear() + 1);
    else nextEnd.setMonth(nextEnd.getMonth() + 1);

    const isFail = action === "simulate_failed_renewal";
    const { payment } = await createOrderAndPayment({
      organizationId: ctx.organization.id,
      mode: ctx.organization.mode,
      amountMinor: sub.plan.amountMinor,
      currency: sub.plan.currency,
      method: "CARD_CREDIT",
      customerId: sub.customerId,
      subscriptionId: sub.id,
      description: isFail
        ? `Simulated failed recurring cycle: ${sub.plan.name}`
        : `Simulated recurring billing cycle: ${sub.plan.name}`,
      simulateOutcome: isFail ? "failed" : "captured",
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
    });

    const invoiceNumber = `INV-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;

    const invoice = await prisma.invoice.create({
      data: {
        organizationId: ctx.organization.id,
        subscriptionId: sub.id,
        customerId: sub.customerId,
        paymentId: payment.id,
        invoiceNumber,
        amountMinor: sub.plan.amountMinor,
        taxMinor: 0,
        currency: sub.plan.currency,
        status: isFail ? "PAST_DUE" : "PAID",
        periodStart: now,
        periodEnd: nextEnd,
        dueAt: nextEnd,
        paidAt: isFail ? null : now,
        isSimulated: true,
      },
    });

    const updated = await prisma.subscription.update({
      where: { id },
      data: {
        status: isFail ? "PAST_DUE" : "ACTIVE",
        currentPeriodStart: isFail ? sub.currentPeriodStart : now,
        currentPeriodEnd: isFail ? sub.currentPeriodEnd : nextEnd,
        nextBillingAt: nextEnd,
      },
    });

    await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: isFail ? "subscription.past_due" : "subscription.renewed",
      payload: {
        subscriptionId: updated.id,
        invoiceId: invoice.id,
        paymentId: payment.id,
        isSimulated: true,
      },
    });

    return NextResponse.json({ subscription: updated, payment, invoice });
  } catch (err) {
    return handleApiError(err);
  }
}
