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
    await tx.$queryRaw`
      SELECT id FROM "Payment"
      WHERE id = ${existing.id} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;
    const attemptCount = await tx.paymentAttempt.count({ where: { paymentId: existing.id } });
    const transitioned = await tx.payment.updateMany({
      where: {
        id: existing.id,
        organizationId: params.organizationId,
        status: "AUTHORIZED",
      },
      data: {
        status: "CAPTURED",
        feeMinor,
        taxMinor,
        capturedAt: new Date(),
      },
    });
    if (transitioned.count !== 1) {
      throw new HttpError(
        409,
        "INVALID_STATE",
        "Payment state changed concurrently before capture completed."
      );
    }
    const p = await tx.payment.findUniqueOrThrow({ where: { id: existing.id } });
    if (existing.orderId) {
      await tx.order.update({
        where: { id: existing.orderId },
        data: { status: "PAID", amountPaidMinor: existing.amountMinor },
      });
    }
    if (existing.paymentLinkId) {
      await tx.$queryRaw`
        SELECT id FROM "PaymentLink"
        WHERE id = ${existing.paymentLinkId} AND "organizationId" = ${params.organizationId}
        FOR UPDATE
      `;
      const link = await tx.paymentLink.findUnique({ where: { id: existing.paymentLinkId } });
      if (link) {
        const nextPaid = Math.min(link.amountMinor, link.amountPaidMinor + existing.amountMinor);
        await tx.paymentLink.update({
          where: { id: link.id },
          data: {
            amountPaidMinor: nextPaid,
            status: nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
          },
        });
      }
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
  // Step 1: Short PostgreSQL row-locked reservation (committed before external provider call)
  const reservation = await prisma.$transaction(async (tx) => {
    const locks = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Payment"
      WHERE id = ${params.paymentId} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;
    if (locks.length === 0) {
      throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }

    const payment = await tx.payment.findFirst({
      where: { id: params.paymentId, organizationId: params.organizationId },
    });
    if (!payment) {
      throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }

    if (params.idempotencyKey) {
      const existingByKey = await tx.refund.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: params.organizationId,
            idempotencyKey: params.idempotencyKey,
          },
        },
      });
      if (existingByKey) {
        if (existingByKey.status === "PROCESSED") {
          return { replay: true as const, refund: existingByKey, payment };
        }
        if (existingByKey.status === "PENDING") {
          throw new HttpError(
            409,
            "REFUND_IN_PROGRESS",
            "A refund with this Idempotency-Key is currently processing."
          );
        }
        // Previous attempt with same key failed cleanly; suffix old key so retry can re-reserve
        await tx.refund.update({
          where: { id: existingByKey.id },
          data: { idempotencyKey: `${params.idempotencyKey}:failed:${existingByKey.id}` },
        });
      }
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
        `Refund amount exceeds refundable balance (${Math.max(0, refundableMinor)} minor units).`
      );
    }

    const reservedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        refundedMinor: { increment: refundAmount },
      },
    });

    const pendingRefund = await tx.refund.create({
      data: {
        organizationId: params.organizationId,
        paymentId: payment.id,
        amountMinor: refundAmount,
        currency: payment.currency,
        reason: params.reason || "Requested by merchant",
        status: "PENDING",
        speed: params.speed || "normal",
        idempotencyKey: params.idempotencyKey ?? null,
        isSimulated: params.mode === "TEST",
      },
    });

    return {
      replay: false as const,
      payment: reservedPayment,
      refund: pendingRefund,
      refundAmount,
    };
  });

  if (reservation.replay) {
    return { refund: reservation.refund, payment: reservation.payment };
  }

  // Step 2: Execute external provider refund outside open DB transaction
  let providerRefund: Awaited<ReturnType<ReturnType<typeof getPaymentProvider>["createRefund"]>>;
  try {
    const provider = getPaymentProvider(params.mode);
    providerRefund = await provider.createRefund({
      providerPaymentId: reservation.payment.providerPaymentId || reservation.payment.id,
      amountMinor: reservation.refundAmount,
      currency: reservation.payment.currency,
      reason: params.reason,
      speed: params.speed,
    });
  } catch (err) {
    await releaseFailedPaymentRefundReservation({
      organizationId: params.organizationId,
      paymentId: reservation.payment.id,
      refundId: reservation.refund.id,
      refundAmount: reservation.refundAmount,
    });
    throw err;
  }

  if (providerRefund.status === "FAILED") {
    await releaseFailedPaymentRefundReservation({
      organizationId: params.organizationId,
      paymentId: reservation.payment.id,
      refundId: reservation.refund.id,
      refundAmount: reservation.refundAmount,
    });
    throw new HttpError(502, "PROVIDER_REFUND_FAILED", "Provider rejected the refund request.");
  }

  // Step 3: Finalize confirmed/pending provider refund & payment status atomically
  const { refund, updatedPayment } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "Payment"
      WHERE id = ${reservation.payment.id} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;

    const r = await tx.refund.update({
      where: { id: reservation.refund.id },
      data: {
        status: providerRefund.status,
        providerRefundId: providerRefund.providerRefundId,
        isSimulated: providerRefund.isSimulated,
        processedAt: providerRefund.status === "PROCESSED" ? new Date() : null,
      },
    });

    const pFresh = await tx.payment.findUniqueOrThrow({
      where: { id: reservation.payment.id },
    });

    let p = pFresh;
    if (providerRefund.status === "PROCESSED") {
      const processedSum = await tx.refund.aggregate({
        where: {
          organizationId: params.organizationId,
          paymentId: pFresh.id,
          status: "PROCESSED",
        },
        _sum: { amountMinor: true },
      });
      const confirmedMinor = processedSum._sum.amountMinor ?? 0;
      const nextStatus =
        confirmedMinor >= pFresh.amountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
      p = await tx.payment.update({
        where: { id: pFresh.id },
        data: { status: nextStatus },
      });
    }

    return { refund: r, updatedPayment: p };
  });

  await dispatchWebhookEvent({
    organizationId: params.organizationId,
    eventType: "refund.processed",
    externalEventId: `${refund.id}_processed`,
    payload: {
      refundId: refund.id,
      paymentId: updatedPayment.id,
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
      paymentId: updatedPayment.id,
      amountMinor: refund.amountMinor,
    },
  });

  await createNotification({
    organizationId: params.organizationId,
    title: refund.isSimulated ? "Simulated Refund Processed" : "Refund Processed",
    message: `Refund ${refund.id} for payment ${updatedPayment.id} processed.`,
    type: "INFO",
    link: `/dashboard/refunds`,
  });

  return { refund, payment: updatedPayment };
}

async function releaseFailedPaymentRefundReservation(params: {
  organizationId: string;
  paymentId: string;
  refundId: string;
  refundAmount: number;
}) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "Payment"
      WHERE id = ${params.paymentId} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;

    const markedFailed = await tx.refund.updateMany({
      where: {
        id: params.refundId,
        organizationId: params.organizationId,
        status: "PENDING",
      },
      data: {
        status: "FAILED",
      },
    });

    if (markedFailed.count === 1) {
      const current = await tx.payment.findUnique({ where: { id: params.paymentId } });
      if (current) {
        const nextRefunded = Math.max(0, current.refundedMinor - params.refundAmount);
        const processedAgg = await tx.refund.aggregate({
          where: {
            organizationId: params.organizationId,
            paymentId: params.paymentId,
            status: "PROCESSED",
          },
          _sum: { amountMinor: true },
        });
        const confirmed = processedAgg._sum.amountMinor ?? 0;
        await tx.payment.update({
          where: { id: current.id },
          data: {
            refundedMinor: nextRefunded,
            status:
              confirmed >= current.amountMinor
                ? "REFUNDED"
                : confirmed > 0
                  ? "PARTIALLY_REFUNDED"
                  : "CAPTURED",
          },
        });
      }
    }
  });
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
