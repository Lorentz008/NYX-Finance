import type { PaymentMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { createOrderAndPayment } from "@/lib/payment-engine/service";

export type PaymentLinkExecutor = typeof createOrderAndPayment;

export async function processPaymentLinkAttempt(params: {
  shortCode: string;
  method: PaymentMethod;
  amountMinor?: number;
  customerName?: string;
  customerEmail?: string;
  simulateOutcome?: "captured" | "failed";
  idempotencyKey?: string | null;
  executor?: PaymentLinkExecutor;
}) {
  const executor = params.executor ?? createOrderAndPayment;

  // Step 1: Short PostgreSQL row-locked reservation (committed before calling provider)
  const reserved = await prisma.$transaction(async (tx) => {
    const lockRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "PaymentLink"
      WHERE "shortCode" = ${params.shortCode}
      FOR UPDATE
    `;
    if (lockRows.length === 0) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    const link = await tx.paymentLink.findUnique({
      where: { shortCode: params.shortCode },
      include: { organization: true },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    if (link.expiresAt && link.expiresAt < new Date()) {
      await tx.paymentLink.updateMany({
        where: { id: link.id, status: { in: ["ACTIVE", "PARTIALLY_PAID"] } },
        data: { status: "EXPIRED" },
      });
      throw new HttpError(400, "LINK_EXPIRED", "Payment link has expired.");
    }

    const scopedIdemKey = params.idempotencyKey
      ? `paylink:${link.id}:${params.idempotencyKey}`
      : null;

    if (scopedIdemKey) {
      const existingPayment = await tx.payment.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: link.organizationId,
            idempotencyKey: scopedIdemKey,
          },
        },
        include: { customer: true, order: true },
      });
      if (existingPayment) {
        if (
          params.amountMinor !== undefined &&
          existingPayment.amountMinor !== params.amountMinor
        ) {
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key was already used with a different payment amount."
          );
        }
        if (existingPayment.status !== "FAILED" && existingPayment.status !== "CANCELLED") {
          return {
            replay: true as const,
            payment: existingPayment,
            paymentLink: link,
          };
        }
        // Suffix failed key so an explicit retry after failure is allowed safely
        await tx.payment.update({
          where: { id: existingPayment.id },
          data: { idempotencyKey: `${scopedIdemKey}:failed:${existingPayment.id}` },
        });
      }
    }

    if (
      link.status === "CANCELLED" ||
      link.status === "EXPIRED" ||
      link.status === "PAID"
    ) {
      throw new HttpError(
        400,
        "LINK_UNAVAILABLE",
        `Payment link cannot accept payments (status: ${link.status}).`
      );
    }

    if (!link.isSimulated) {
      throw new HttpError(
        400,
        "SIMULATION_DISABLED_ON_LIVE_LINK",
        "Simulated checkout is disabled for Direct Bank/UPI and live gateway payment links. Pay via the configured payment channel or submit a UTR reference."
      );
    }

    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    const payAmount = params.amountMinor ?? remainingMinor;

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

    const updated = await tx.paymentLink.updateMany({
      where: {
        id: link.id,
        status: { in: ["ACTIVE", "PARTIALLY_PAID"] },
        amountPaidMinor: { lte: link.amountMinor - payAmount },
      },
      data: {
        amountPaidMinor: { increment: payAmount },
      },
    });
    if (updated.count !== 1) {
      throw new HttpError(
        409,
        "LINK_BALANCE_CONFLICT",
        "Payment link balance changed concurrently. Please retry."
      );
    }

    return {
      replay: false as const,
      link,
      payAmount,
      scopedIdemKey,
    };
  });

  if (reserved.replay) {
    return {
      payment: reserved.payment,
      paymentLink: reserved.paymentLink,
      replayed: true,
    };
  }

  // Step 2: Execute payment outside open DB lock/transaction
  let paymentResult: Awaited<ReturnType<PaymentLinkExecutor>>;
  try {
    paymentResult = await executor({
      organizationId: reserved.link.organizationId,
      mode: reserved.link.organization.mode,
      amountMinor: reserved.payAmount,
      currency: reserved.link.currency,
      method: params.method,
      customerId: reserved.link.customerId,
      customerName:
        params.customerName || reserved.link.customerName || "Link Checkout User",
      customerEmail:
        params.customerEmail || reserved.link.customerEmail || undefined,
      paymentLinkId: reserved.link.id,
      description: `Payment Link: ${reserved.link.title}`,
      simulateOutcome: params.simulateOutcome,
      idempotencyKey: reserved.scopedIdemKey,
    });
  } catch (err) {
    await releasePaymentLinkReservation({
      linkId: reserved.link.id,
      payAmount: reserved.payAmount,
    });
    throw err;
  }

  // Step 3: Finalize link status ONLY on confirmed CAPTURED payment; release reservation otherwise
  if (paymentResult.payment.status === "CAPTURED") {
    const updatedLink = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "PaymentLink" WHERE id = ${reserved.link.id} FOR UPDATE
      `;
      const current = await tx.paymentLink.findUniqueOrThrow({
        where: { id: reserved.link.id },
      });
      const nextStatus =
        current.status === "CANCELLED" || current.status === "EXPIRED"
          ? current.status
          : current.amountPaidMinor >= current.amountMinor
            ? "PAID"
            : "PARTIALLY_PAID";
      return tx.paymentLink.update({
        where: { id: current.id },
        data: { status: nextStatus },
        include: { organization: true },
      });
    });

    return {
      payment: paymentResult.payment,
      paymentLink: updatedLink,
      replayed: false,
    };
  }

  // Payment failed, cancelled, or is pending async capture/webhook: release temporary reservation
  const releasedLink = await releasePaymentLinkReservation({
    linkId: reserved.link.id,
    payAmount: reserved.payAmount,
  });

  return {
    payment: paymentResult.payment,
    paymentLink: releasedLink,
    replayed: false,
  };
}

async function releasePaymentLinkReservation(params: {
  linkId: string;
  payAmount: number;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "PaymentLink" WHERE id = ${params.linkId} FOR UPDATE
    `;
    const current = await tx.paymentLink.findUniqueOrThrow({
      where: { id: params.linkId },
      include: { organization: true },
    });
    const nextPaid = Math.max(0, current.amountPaidMinor - params.payAmount);
    const preservedTerminal =
      current.status === "CANCELLED" || current.status === "EXPIRED";
    const nextStatus = preservedTerminal
      ? current.status
      : nextPaid >= current.amountMinor
        ? "PAID"
        : nextPaid > 0
          ? "PARTIALLY_PAID"
          : "ACTIVE";

    return tx.paymentLink.update({
      where: { id: current.id },
      data: {
        amountPaidMinor: nextPaid,
        status: nextStatus,
      },
      include: { organization: true },
    });
  });
}
