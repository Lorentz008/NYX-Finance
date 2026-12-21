import type { PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { calculatePlatformFeeMinor, calculateTaxMinor } from "@/lib/money";
import { generateShortCode, generateUtr } from "@/lib/crypto";
import { getPaymentProvider } from "./provider-registry";
import { dispatchWebhookEvent } from "./webhooks";
import { createNotification, recordAuditLog } from "@/lib/audit";

export async function createOrderAndPayment(params: {
  organizationId: string;
  mode: "TEST" | "LIVE";
  amountMinor: number;
  currency: string;
  method: PaymentMethod;
  customerId?: string | null;
  customerName?: string;
  customerEmail?: string;
  paymentLinkId?: string | null;
  subscriptionId?: string | null;
  description?: string;
  simulateOutcome?: "captured" | "authorized" | "failed";
  safeMethodDetails?: {
    brand?: string;
    last4?: string;
    vpaMasked?: string;
    bankName?: string;
    walletName?: string;
  };
  idempotencyKey?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
}) {
  const provider = getPaymentProvider(params.mode);

  let resolvedCustomerId = params.customerId ?? null;
  if (!resolvedCustomerId && params.customerEmail) {
    const email = params.customerEmail.trim().toLowerCase();
    const existingCustomer = await prisma.customer.findUnique({
      where: {
        organizationId_email: {
          organizationId: params.organizationId,
          email,
        },
      },
    });
    if (existingCustomer) {
      resolvedCustomerId = existingCustomer.id;
    } else {
      const created = await prisma.customer.create({
        data: {
          organizationId: params.organizationId,
          name: params.customerName?.trim() || email.split("@")[0] || "Customer",
          email,
          segment: "Standard",
        },
      });
      resolvedCustomerId = created.id;
    }
  } else if (resolvedCustomerId) {
    const ownedCustomer = await prisma.customer.findFirst({
      where: {
        id: resolvedCustomerId,
        organizationId: params.organizationId,
        deletedAt: null,
      },
    });
    if (!ownedCustomer) {
      throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer does not belong to this organization.");
    }
  }

  const receipt = `rcpt_${generateShortCode("nyx")}`;
  const providerOrder = await provider.createOrder({
    amountMinor: params.amountMinor,
    currency: params.currency,
    receipt,
  });

  const providerResult = await provider.initiatePayment({
    amountMinor: params.amountMinor,
    currency: params.currency,
    method: params.method,
    providerOrderId: providerOrder.providerOrderId,
    customerEmail: params.customerEmail,
    safeMethodDetails: params.safeMethodDetails,
    simulateOutcome: params.simulateOutcome,
  });

  const feeMinor =
    providerResult.status === "CAPTURED"
      ? calculatePlatformFeeMinor(params.amountMinor, params.method)
      : 0;
  const taxMinor = feeMinor > 0 ? calculateTaxMinor(feeMinor) : 0;

  const { order, payment } = await prisma.$transaction(async (tx) => {
    const createdOrder = await tx.order.create({
      data: {
        organizationId: params.organizationId,
        customerId: resolvedCustomerId,
        receipt,
        amountMinor: params.amountMinor,
        amountPaidMinor: providerResult.status === "CAPTURED" ? params.amountMinor : 0,
        currency: params.currency,
        status:
          providerResult.status === "CAPTURED"
            ? "PAID"
            : providerResult.status === "FAILED"
              ? "ATTEMPTED"
              : "CREATED",
        description: params.description,
        providerOrderId: providerOrder.providerOrderId,
      },
    });

    const createdPayment = await tx.payment.create({
      data: {
        organizationId: params.organizationId,
        orderId: createdOrder.id,
        customerId: resolvedCustomerId,
        paymentLinkId: params.paymentLinkId ?? null,
        subscriptionId: params.subscriptionId ?? null,
        amountMinor: params.amountMinor,
        feeMinor,
        taxMinor,
        currency: params.currency,
        status: providerResult.status,
        method: params.method,
        provider: providerResult.provider,
        providerPaymentId: providerResult.providerPaymentId,
        idempotencyKey: params.idempotencyKey ?? null,
        description: params.description,
        failureCode: providerResult.failureCode ?? null,
        failureReason: providerResult.failureReason ?? null,
        isSimulated: providerResult.isSimulated,
        safeMethodDetails: (providerResult.safeMethodDetails ?? {}) as Prisma.InputJsonValue,
        capturedAt: providerResult.status === "CAPTURED" ? new Date() : null,
      },
      include: {
        customer: true,
        order: true,
      },
    });

    await tx.paymentAttempt.create({
      data: {
        organizationId: params.organizationId,
        paymentId: createdPayment.id,
        attemptNumber: 1,
        method: params.method,
        status: providerResult.status,
        providerRef: providerResult.providerPaymentId,
        errorCode: providerResult.failureCode ?? null,
        errorMessage: providerResult.failureReason ?? null,
        latencyMs: providerResult.latencyMs,
      },
    });

    return { order: createdOrder, payment: createdPayment };
  });

  const eventType =
    payment.status === "CAPTURED"
      ? "payment.captured"
      : payment.status === "AUTHORIZED"
        ? "payment.authorized"
        : payment.status === "FAILED"
          ? "payment.failed"
          : "payment.created";

  await dispatchWebhookEvent({
    organizationId: params.organizationId,
    eventType,
    externalEventId: `${payment.id}_${eventType}`,
    payload: {
      paymentId: payment.id,
      orderId: order.id,
      providerOrderId: order.providerOrderId,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      status: payment.status,
      method: payment.method,
      isSimulated: payment.isSimulated,
    },
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: `payment.${payment.status.toLowerCase()}`,
    resourceType: "Payment",
    resourceId: payment.id,
    metadata: {
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      method: payment.method,
      isSimulated: payment.isSimulated,
    },
  });

  if (payment.status === "FAILED") {
    await createNotification({
      organizationId: params.organizationId,
      title: payment.isSimulated ? "Simulated Payment Failed" : "Payment Failed",
      message: `Payment ${payment.id} failed (${payment.failureCode ?? "DECLINED"}).`,
      type: "WARNING",
      link: `/dashboard/payments/${payment.id}`,
    });
  }

  return { order, payment };
}

export async function capturePaymentById(params: {
  organizationId: string;
  paymentId: string;
  mode: "TEST" | "LIVE";
  actorId?: string | null;
  actorEmail?: string | null;
}) {
  const existing = await prisma.payment.findFirst({
    where: { id: params.paymentId, organizationId: params.organizationId },
  });

  if (!existing) {
    throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
  }
  if (existing.status !== "AUTHORIZED") {
    throw new HttpError(
      400,
      "INVALID_STATE",
      `Only AUTHORIZED payments can be captured (current: ${existing.status}).`
    );
  }

  const provider = getPaymentProvider(params.mode);
  await provider.capturePayment(
    existing.providerPaymentId || existing.id,
    existing.amountMinor,
    existing.currency
  );

  const feeMinor = calculatePlatformFeeMinor(existing.amountMinor, existing.method);
  const taxMinor = calculateTaxMinor(feeMinor);

  const updated = await prisma.$transaction(async (tx) => {
    const attemptCount = await tx.paymentAttempt.count({ where: { paymentId: existing.id } });
    const p = await tx.payment.update({
      where: { id: existing.id },
      data: {
        status: "CAPTURED",
        feeMinor,
        taxMinor,
        capturedAt: new Date(),
      },
    });
    if (existing.orderId) {
      await tx.order.update({
        where: { id: existing.orderId },
        data: { status: "PAID", amountPaidMinor: existing.amountMinor },
      });
    }
    await tx.paymentAttempt.create({
      data: {
        organizationId: params.organizationId,
        paymentId: existing.id,
        attemptNumber: attemptCount + 1,
        method: existing.method,
        status: "CAPTURED",
        providerRef: existing.providerPaymentId,
        latencyMs: 48,
      },
    });
    return p;
  });

  await dispatchWebhookEvent({
    organizationId: params.organizationId,
    eventType: "payment.captured",
    externalEventId: `${updated.id}_captured`,
    payload: {
      paymentId: updated.id,
      amountMinor: updated.amountMinor,
      currency: updated.currency,
      status: updated.status,
      isSimulated: updated.isSimulated,
    },
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: "payment.captured",
    resourceType: "Payment",
    resourceId: updated.id,
  });

  return updated;
}

export async function cancelPaymentById(params: {
  organizationId: string;
  paymentId: string;
  mode: "TEST" | "LIVE";
  reason?: string;
  actorId?: string | null;
  actorEmail?: string | null;
}) {
  const existing = await prisma.payment.findFirst({
    where: { id: params.paymentId, organizationId: params.organizationId },
  });

  if (!existing) {
    throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
  }

  if (
    existing.status !== "CREATED" &&
    existing.status !== "PENDING" &&
    existing.status !== "AUTHORIZED"
  ) {
    throw new HttpError(
      400,
      "INVALID_STATE",
      `Only CREATED, PENDING, or AUTHORIZED payments can be cancelled (current: ${existing.status}).`
    );
  }

  const provider = getPaymentProvider(params.mode);
  await provider.cancelPayment(existing.providerPaymentId || existing.id);

  const updated = await prisma.$transaction(async (tx) => {
    const attemptCount = await tx.paymentAttempt.count({ where: { paymentId: existing.id } });
    const p = await tx.payment.update({
      where: { id: existing.id },
      data: {
        status: "CANCELLED",
        failureReason: params.reason || "Cancelled by merchant",
      },
    });
    if (existing.orderId) {
      await tx.order.updateMany({
        where: { id: existing.orderId, status: { in: ["CREATED", "ATTEMPTED"] } },
        data: { status: "CANCELLED" },
      });
    }
    await tx.paymentAttempt.create({
      data: {
        organizationId: params.organizationId,
        paymentId: existing.id,
        attemptNumber: attemptCount + 1,
        method: existing.method,
        status: "CANCELLED",
        providerRef: existing.providerPaymentId,
        errorMessage: params.reason || "Cancelled by merchant",
      },
    });
    return p;
  });

  await dispatchWebhookEvent({
    organizationId: params.organizationId,
    eventType: "payment.cancelled",
    externalEventId: `${updated.id}_cancelled`,
    payload: {
      paymentId: updated.id,
      amountMinor: updated.amountMinor,
      currency: updated.currency,
      status: updated.status,
      isSimulated: updated.isSimulated,
    },
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: "payment.cancelled",
    resourceType: "Payment",
    resourceId: updated.id,
    metadata: { reason: params.reason || "Cancelled by merchant" },
  });

  return updated;
}

export async function createRefundForPayment(params: {
  organizationId: string;
  paymentId: string;
  mode: "TEST" | "LIVE";
  amountMinor?: number;
  reason?: string;
  speed?: string;
  idempotencyKey?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
}) {
  const payment = await prisma.payment.findFirst({
    where: { id: params.paymentId, organizationId: params.organizationId },
  });

  if (!payment) {
    throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
  }

  if (payment.status !== "CAPTURED" && payment.status !== "PARTIALLY_REFUNDED") {
    throw new HttpError(
      400,
      "PAYMENT_NOT_REFUNDABLE",
      `Cannot refund a payment with status ${payment.status}.`
    );
  }

  const refundableMinor = payment.amountMinor - payment.refundedMinor;
  const refundAmount = params.amountMinor ?? refundableMinor;

  if (refundAmount <= 0 || refundAmount > refundableMinor) {
    throw new HttpError(
      400,
      "INVALID_REFUND_AMOUNT",
      `Refund amount exceeds refundable balance (${refundableMinor} minor units).`
    );
  }

  const provider = getPaymentProvider(params.mode);
  const providerRefund = await provider.createRefund({
    providerPaymentId: payment.providerPaymentId || payment.id,
    amountMinor: refundAmount,
    currency: payment.currency,
    reason: params.reason,
    speed: params.speed,
  });

  const nextRefundedMinor = payment.refundedMinor + refundAmount;
  const nextStatus =
    nextRefundedMinor >= payment.amountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";

  const { refund, updatedPayment } = await prisma.$transaction(async (tx) => {
    const r = await tx.refund.create({
      data: {
        organizationId: params.organizationId,
        paymentId: payment.id,
        amountMinor: refundAmount,
        currency: payment.currency,
        reason: params.reason || "Requested by merchant",
        status: providerRefund.status,
        speed: params.speed || "normal",
        providerRefundId: providerRefund.providerRefundId,
        idempotencyKey: params.idempotencyKey ?? null,
        isSimulated: providerRefund.isSimulated,
        processedAt: providerRefund.status === "PROCESSED" ? new Date() : null,
      },
    });

    const p = await tx.payment.update({
      where: { id: payment.id },
      data: {
        refundedMinor: nextRefundedMinor,
        status: nextStatus,
      },
    });

    return { refund: r, updatedPayment: p };
  });

  await dispatchWebhookEvent({
    organizationId: params.organizationId,
    eventType: "refund.processed",
    externalEventId: `${refund.id}_processed`,
    payload: {
      refundId: refund.id,
      paymentId: payment.id,
      amountMinor: refund.amountMinor,
      currency: refund.currency,
      status: refund.status,
      isSimulated: refund.isSimulated,
    },
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: "refund.created",
    resourceType: "Refund",
    resourceId: refund.id,
    metadata: {
      paymentId: payment.id,
      amountMinor: refund.amountMinor,
    },
  });

  await createNotification({
    organizationId: params.organizationId,
    title: refund.isSimulated ? "Simulated Refund Processed" : "Refund Processed",
    message: `Refund ${refund.id} for payment ${payment.id} processed.`,
    type: "INFO",
    link: `/dashboard/refunds`,
  });

  return { refund, payment: updatedPayment };
}

export async function createSimulatedSettlement(params: {
  organizationId: string;
  actorId?: string | null;
  actorEmail?: string | null;
}) {
  const unsettled = await prisma.payment.findMany({
    where: {
      organizationId: params.organizationId,
      status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
      settlementId: null,
    },
    orderBy: { createdAt: "asc" },
  });

  if (unsettled.length === 0) {
    throw new HttpError(
      400,
      "NO_UNSETTLED_PAYMENTS",
      "There are no unsettled captured payments available to settle."
    );
  }

  let grossMinor = 0;
  let feeMinor = 0;
  let taxMinor = 0;
  let refundDeductionsMinor = 0;
  for (const p of unsettled) {
    grossMinor += p.amountMinor;
    feeMinor += p.feeMinor;
    taxMinor += p.taxMinor;
    refundDeductionsMinor += p.refundedMinor;
  }
  const netMinor = Math.max(
    0,
    grossMinor - feeMinor - taxMinor - refundDeductionsMinor
  );
  const now = new Date();
  const expectedSettledAt = new Date(now.getTime() + 86_400_000);

  const settlement = await prisma.$transaction(async (tx) => {
    const s = await tx.settlement.create({
      data: {
        organizationId: params.organizationId,
        utr: generateUtr("NYXSET"),
        providerSettlementRef: `settle_mock_${generateShortCode("st")}`,
        grossMinor,
        feeMinor,
        taxMinor,
        refundDeductionsMinor,
        netMinor,
        currency: unsettled[0]?.currency || "INR",
        status: "SETTLED",
        paymentCount: unsettled.length,
        periodStart: unsettled[0]?.createdAt ?? now,
        periodEnd: unsettled[unsettled.length - 1]?.createdAt ?? now,
        expectedSettledAt,
        settledAt: now,
        isSimulated: true,
      },
    });

    await tx.payment.updateMany({
      where: {
        id: { in: unsettled.map((p) => p.id) },
      },
      data: {
        settlementId: s.id,
      },
    });

    return s;
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: "settlement.settled",
    resourceType: "Settlement",
    resourceId: settlement.id,
    metadata: {
      netMinor: settlement.netMinor,
      refundDeductionsMinor,
      paymentCount: settlement.paymentCount,
    },
  });

  return settlement;
}
