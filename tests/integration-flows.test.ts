import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  createOrderAndPayment,
  capturePaymentById,
  createRefundForPayment,
  createSimulatedSettlement,
} from "@/lib/payment-engine/service";
import { getPaymentProvider } from "@/lib/payment-engine/provider-registry";

let orgAId: string;
let orgBId: string;

beforeAll(async () => {
  const orgA = await prisma.organization.create({
    data: {
      name: "Vitest Tenant A",
      slug: `vitest-a-${Date.now()}`,
      mode: "TEST",
      isDemo: true,
    },
  });
  const orgB = await prisma.organization.create({
    data: {
      name: "Vitest Tenant B",
      slug: `vitest-b-${Date.now()}`,
      mode: "TEST",
      isDemo: true,
    },
  });
  orgAId = orgA.id;
  orgBId = orgB.id;
});

afterAll(async () => {
  if (orgAId) await prisma.organization.delete({ where: { id: orgAId } }).catch(() => {});
  if (orgBId) await prisma.organization.delete({ where: { id: orgBId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("NYX Payment Engine & Tenant Isolation (PostgreSQL)", () => {
  it("creates orders, captures authorized payments, and isolates tenants", async () => {
    const { payment } = await createOrderAndPayment({
      organizationId: orgAId,
      mode: "TEST",
      amountMinor: 100000,
      currency: "INR",
      method: "CARD_CREDIT",
      customerEmail: "alice@tenanta.test",
      customerName: "Alice A",
      simulateOutcome: "authorized",
    });

    expect(payment.status).toBe("AUTHORIZED");
    expect(payment.isSimulated).toBe(true);

    // Cross-tenant isolation check: Org B must not be able to capture Org A's payment
    await expect(
      capturePaymentById({
        organizationId: orgBId,
        paymentId: payment.id,
        mode: "TEST",
      })
    ).rejects.toThrow("Payment not found");

    // Org A captures successfully
    const captured = await capturePaymentById({
      organizationId: orgAId,
      paymentId: payment.id,
      mode: "TEST",
    });
    expect(captured.status).toBe("CAPTURED");
    expect(captured.feeMinor).toBe(2000); // 2.0% of 100000
    expect(captured.taxMinor).toBe(360);  // 18% GST on fee
  });

  it("supports partial and full refunds and blocks over-refunds", async () => {
    const { payment } = await createOrderAndPayment({
      organizationId: orgAId,
      mode: "TEST",
      amountMinor: 50000,
      currency: "INR",
      method: "UPI",
      customerEmail: "bob@tenanta.test",
      simulateOutcome: "captured",
    });

    const partial = await createRefundForPayment({
      organizationId: orgAId,
      paymentId: payment.id,
      mode: "TEST",
      amountMinor: 20000,
      reason: "Partial adjustment",
    });
    expect(partial.payment.status).toBe("PARTIALLY_REFUNDED");
    expect(partial.payment.refundedMinor).toBe(20000);

    // Over-refund must be rejected
    await expect(
      createRefundForPayment({
        organizationId: orgAId,
        paymentId: payment.id,
        mode: "TEST",
        amountMinor: 40000,
      })
    ).rejects.toThrow("exceeds refundable balance");

    const remainder = await createRefundForPayment({
      organizationId: orgAId,
      paymentId: payment.id,
      mode: "TEST",
      amountMinor: 30000,
    });
    expect(remainder.payment.status).toBe("REFUNDED");
    expect(remainder.payment.refundedMinor).toBe(50000);
  });

  it("batches unsettled captured payments into a settlement", async () => {
    const settlement = await createSimulatedSettlement({
      organizationId: orgAId,
    });
    expect(settlement.status).toBe("SETTLED");
    expect(settlement.paymentCount).toBeGreaterThanOrEqual(1);
    expect(settlement.netMinor).toBe(
      settlement.grossMinor - settlement.feeMinor - settlement.taxMinor
    );
  });

  it("fails closed in LIVE mode when authorized PSP credentials are not configured", async () => {
    const prevProvider = process.env.PAYMENT_PROVIDER;
    process.env.PAYMENT_PROVIDER = "razorpay";
    const liveProvider = getPaymentProvider("LIVE");
    await expect(
      liveProvider.createOrder({
        amountMinor: 10000,
        currency: "INR",
        receipt: "rcpt_live_test",
      })
    ).rejects.toThrow("requires authorized merchant credentials");
    process.env.PAYMENT_PROVIDER = prevProvider;
  });
});
