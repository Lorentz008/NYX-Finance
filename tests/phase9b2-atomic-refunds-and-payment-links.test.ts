import crypto from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  createOrderAndPayment,
  createRefundForPayment,
} from "@/lib/payment-engine/service";
import {
  createExternalRefundWithReservation,
  type ExternalRefundExecutor,
} from "@/lib/refunds/external-refund";
import { processPaymentLinkAttempt } from "@/lib/payments/payment-link-checkout";
import {
  syncGatewayPaymentsToUnifiedInbox,
  upsertExternalTransaction,
} from "@/lib/payments/unified-sync";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("Phase 9B.2.1 — Atomic Refunds & Payment-Link Protection (PostgreSQL)", () => {
  let orgId = "";
  let connectionId = "";

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: {
        name: "Phase 9B2 Concurrency Corp",
        slug: `p9b2-conc-${Date.now()}`,
        country: "US",
        currency: "USD",
        mode: "TEST",
      },
    });
    orgId = org.id;

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "Stripe Sandbox",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        capabilities: { supportsRefunds: true },
      },
    });
    connectionId = conn.id;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("allows only one of two simultaneous full external refunds competing for the same balance", async () => {
    const tx = await prisma.externalTransaction.create({
      data: {
        organizationId: orgId,
        providerConnectionId: connectionId,
        provider: "stripe",
        sourceType: "API_SYNC",
        externalTransactionId: `ch_conc_full_${Date.now()}`,
        externalPaymentId: `pi_conc_full_${Date.now()}`,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 10000,
        feeMinor: 300,
        netAmountMinor: 9700,
        currency: "USD",
        status: "SUCCESSFUL",
        transactionDate: new Date(),
        isSimulated: true,
      },
    });

    let providerCalls = 0;
    const delayedExecutor: ExternalRefundExecutor = async ({ input }) => {
      providerCalls += 1;
      await sleep(30);
      return {
        providerName: "stripe",
        displayName: "Stripe Sandbox",
        mode: "TEST",
        supportsRefunds: true,
        result: {
          providerRefundId: `re_${crypto.randomBytes(6).toString("hex")}`,
          status: "PROCESSED",
          isSimulated: true,
          rawData: { amount: input.amountMinor },
        },
      };
    };

    const results = await Promise.allSettled([
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 10000,
        executor: delayedExecutor,
      }),
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 10000,
        executor: delayedExecutor,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(providerCalls).toBe(1);

    const updatedParent = await prisma.externalTransaction.findUniqueOrThrow({
      where: { id: tx.id },
    });
    expect(updatedParent.status).toBe("REFUNDED");
  });

  it("caps combined concurrent partial refunds to the refundable balance (3 x 5000 vs 10000)", async () => {
    const payId = `pi_conc_multi_${Date.now()}`;
    const tx = await prisma.externalTransaction.create({
      data: {
        organizationId: orgId,
        providerConnectionId: connectionId,
        provider: "stripe",
        sourceType: "API_SYNC",
        externalTransactionId: `ch_conc_multi_${Date.now()}`,
        externalPaymentId: payId,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 10000,
        feeMinor: 0,
        netAmountMinor: 10000,
        currency: "USD",
        status: "SUCCESSFUL",
        transactionDate: new Date(),
        isSimulated: true,
      },
    });

    const delayedExecutor: ExternalRefundExecutor = async ({ input }) => {
      await sleep(25);
      return {
        providerName: "stripe",
        displayName: "Stripe Sandbox",
        mode: "TEST",
        supportsRefunds: true,
        result: {
          providerRefundId: `re_${crypto.randomBytes(6).toString("hex")}`,
          status: "PROCESSED",
          isSimulated: true,
          rawData: { amount: input.amountMinor },
        },
      };
    };

    const results = await Promise.allSettled([
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 5000,
        executor: delayedExecutor,
      }),
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 5000,
        executor: delayedExecutor,
      }),
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 5000,
        executor: delayedExecutor,
      }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    const confirmedAgg = await prisma.externalTransaction.aggregate({
      where: {
        organizationId: orgId,
        transactionType: "REFUND",
        externalPaymentId: payId,
        status: "REFUNDED",
      },
      _sum: { grossAmountMinor: true },
    });
    expect(confirmedAgg._sum.grossAmountMinor).toBe(10000);
  });

  it("releases reservation when a provider refund fails so remaining balance can still be refunded", async () => {
    const payId = `pi_fail_rel_${Date.now()}`;
    const tx = await prisma.externalTransaction.create({
      data: {
        organizationId: orgId,
        providerConnectionId: connectionId,
        provider: "stripe",
        sourceType: "API_SYNC",
        externalTransactionId: `ch_fail_rel_${Date.now()}`,
        externalPaymentId: payId,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 8000,
        feeMinor: 0,
        netAmountMinor: 8000,
        currency: "USD",
        status: "SUCCESSFUL",
        transactionDate: new Date(),
        isSimulated: true,
      },
    });

    const failingExecutor: ExternalRefundExecutor = async () => ({
      providerName: "stripe",
      displayName: "Stripe Sandbox",
      mode: "TEST",
      supportsRefunds: true,
      result: {
        providerRefundId: "re_failed_ignored",
        status: "FAILED",
        isSimulated: true,
        rawData: {},
      },
    });

    await expect(
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 6000,
        executor: failingExecutor,
      })
    ).rejects.toThrow("rejected the refund request");

    const succeedingExecutor: ExternalRefundExecutor = async ({ input }) => ({
      providerName: "stripe",
      displayName: "Stripe Sandbox",
      mode: "TEST",
      supportsRefunds: true,
      result: {
        providerRefundId: `re_ok_${Date.now()}`,
        status: "PROCESSED",
        isSimulated: true,
        rawData: { amount: input.amountMinor },
      },
    });

    const recovered = await createExternalRefundWithReservation({
      organizationId: orgId,
      externalTransactionId: tx.id,
      amountMinor: 8000,
      executor: succeedingExecutor,
    });
    expect(recovered.providerStatus).toBe("PROCESSED");

    const parent = await prisma.externalTransaction.findUniqueOrThrow({ where: { id: tx.id } });
    expect(parent.status).toBe("REFUNDED");
  });

  it("prevents duplicate external refund calls on concurrent or sequential retries with same Idempotency-Key", async () => {
    const tx = await prisma.externalTransaction.create({
      data: {
        organizationId: orgId,
        providerConnectionId: connectionId,
        provider: "stripe",
        sourceType: "API_SYNC",
        externalTransactionId: `ch_idem_${Date.now()}`,
        externalPaymentId: `pi_idem_${Date.now()}`,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 7000,
        feeMinor: 0,
        netAmountMinor: 7000,
        currency: "USD",
        status: "SUCCESSFUL",
        transactionDate: new Date(),
        isSimulated: true,
      },
    });

    let calls = 0;
    const executor: ExternalRefundExecutor = async ({ input }) => {
      calls += 1;
      await sleep(25);
      return {
        providerName: "stripe",
        displayName: "Stripe Sandbox",
        mode: "TEST",
        supportsRefunds: true,
        result: {
          providerRefundId: `re_idem_${Date.now()}`,
          status: "PROCESSED",
          isSimulated: true,
          rawData: { amount: input.amountMinor },
        },
      };
    };

    const key = `idem-key-${Date.now()}`;
    const [r1, r2] = await Promise.allSettled([
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 3000,
        idempotencyKey: key,
        executor,
      }),
      createExternalRefundWithReservation({
        organizationId: orgId,
        externalTransactionId: tx.id,
        amountMinor: 3000,
        idempotencyKey: key,
        executor,
      }),
    ]);

    expect(calls).toBe(1);
    expect([r1, r2].filter((r) => r.status === "fulfilled")).toHaveLength(1);

    // Sequential replay returns existing refund without calling provider
    const replay = await createExternalRefundWithReservation({
      organizationId: orgId,
      externalTransactionId: tx.id,
      amountMinor: 3000,
      idempotencyKey: key,
      executor,
    });
    expect(calls).toBe(1);
    expect(replay.providerStatus).toBe("PROCESSED");
  });

  it("serializes simultaneous legacy Payment refunds cleanly without exceeding amountMinor", async () => {
    const { payment } = await createOrderAndPayment({
      organizationId: orgId,
      mode: "TEST",
      amountMinor: 12000,
      currency: "USD",
      method: "CARD_CREDIT",
      simulateOutcome: "captured",
    });

    const results = await Promise.allSettled([
      createRefundForPayment({
        organizationId: orgId,
        paymentId: payment.id,
        mode: "TEST",
        amountMinor: 8000,
      }),
      createRefundForPayment({
        organizationId: orgId,
        paymentId: payment.id,
        mode: "TEST",
        amountMinor: 8000,
      }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    const fresh = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(fresh.refundedMinor).toBe(8000);
    expect(fresh.status).toBe("PARTIALLY_REFUNDED");
  });

  it("blocks concurrent partial payment-link overpayment and releases failed reservations", async () => {
    const shortCode = `p9b2_${Date.now().toString(36)}`;
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        shortCode,
        title: "Concurrency Retainer Link",
        amountMinor: 10000,
        allowPartial: true,
        currency: "USD",
        status: "ACTIVE",
        isSimulated: true,
      },
    });

    const delayedCheckout = async (
      input: Parameters<typeof createOrderAndPayment>[0]
    ) => {
      await sleep(25);
      return createOrderAndPayment(input);
    };

    // Two concurrent 6000 partial attempts on a 10000 link: only 1 may succeed
    const attempts = await Promise.allSettled([
      processPaymentLinkAttempt({
        shortCode,
        method: "CARD_CREDIT",
        amountMinor: 6000,
        simulateOutcome: "captured",
        executor: delayedCheckout,
      }),
      processPaymentLinkAttempt({
        shortCode,
        method: "CARD_CREDIT",
        amountMinor: 6000,
        simulateOutcome: "captured",
        executor: delayedCheckout,
      }),
    ]);

    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((r) => r.status === "rejected")).toHaveLength(1);

    const afterFirst = await prisma.paymentLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(afterFirst.amountPaidMinor).toBe(6000);
    expect(afterFirst.status).toBe("PARTIALLY_PAID");

    // Failed attempt on remaining 4000 must release reservation cleanly
    const failedTry = await processPaymentLinkAttempt({
      shortCode,
      method: "CARD_CREDIT",
      amountMinor: 4000,
      simulateOutcome: "failed",
      executor: delayedCheckout,
    });
    expect(failedTry.payment.status).toBe("FAILED");
    expect(failedTry.paymentLink.amountPaidMinor).toBe(6000);
    expect(failedTry.paymentLink.status).toBe("PARTIALLY_PAID");

    // Idempotent retry settles final 4000 cleanly without double counting
    const idemKey = `link-final-${Date.now()}`;
    const finalOk = await processPaymentLinkAttempt({
      shortCode,
      method: "CARD_CREDIT",
      amountMinor: 4000,
      simulateOutcome: "captured",
      idempotencyKey: idemKey,
    });
    expect(finalOk.paymentLink.amountPaidMinor).toBe(10000);
    expect(finalOk.paymentLink.status).toBe("PAID");

    const finalReplay = await processPaymentLinkAttempt({
      shortCode,
      method: "CARD_CREDIT",
      amountMinor: 4000,
      simulateOutcome: "captured",
      idempotencyKey: idemKey,
    });
    expect(finalReplay.replayed).toBe(true);
    expect(finalReplay.paymentLink.amountPaidMinor).toBe(10000);

    // Unified sync + duplicate external webhook callbacks must NEVER double-count link paid amount
    await syncGatewayPaymentsToUnifiedInbox(orgId);

    const partialWebhookLink = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        shortCode: `p9b2_cb_${Date.now().toString(36)}`,
        title: "Webhook Replay Check Link",
        amountMinor: 10000,
        allowPartial: true,
        currency: "USD",
        status: "ACTIVE",
        isSimulated: true,
      },
    });
    const extTxId = `ch_dup_cb_${Date.now()}`;
    await upsertExternalTransaction({
      organizationId: orgId,
      paymentLinkId: partialWebhookLink.id,
      provider: "stripe",
      sourceType: "WEBHOOK",
      externalTransactionId: extTxId,
      grossAmountMinor: 3500,
      currency: "USD",
      status: "SUCCESSFUL",
      transactionDate: new Date(),
      isSimulated: true,
    });
    await upsertExternalTransaction({
      organizationId: orgId,
      paymentLinkId: partialWebhookLink.id,
      provider: "stripe",
      sourceType: "API_SYNC",
      externalTransactionId: extTxId,
      grossAmountMinor: 3500,
      currency: "USD",
      status: "SUCCESSFUL",
      transactionDate: new Date(),
      isSimulated: true,
    });

    const linkAfterDup = await prisma.paymentLink.findUniqueOrThrow({
      where: { id: partialWebhookLink.id },
    });
    expect(linkAfterDup.amountPaidMinor).toBe(3500);
    expect(linkAfterDup.status).toBe("PARTIALLY_PAID");

    const linkAfterSync = await prisma.paymentLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(linkAfterSync.amountPaidMinor).toBe(10000);
  });
});
