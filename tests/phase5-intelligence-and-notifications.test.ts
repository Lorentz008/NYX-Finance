import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  computeFinancialIntelligence,
  resolveFinOpsDateWindow,
} from "@/lib/finance/intelligence";
import {
  dispatchNotification,
  sanitizePushBody,
  type ExpoPushMessage,
} from "@/lib/notifications/dispatch";

describe("Phase 5 — FinOps Windows & Push Privacy Redaction", () => {
  it("resolves today, yesterday, month, and custom UTC date windows accurately", () => {
    const today = resolveFinOpsDateWindow("today");
    expect(today.range).toBe("today");
    expect(today.startDate).toBeInstanceOf(Date);
    expect(today.endDate).toBeInstanceOf(Date);

    const lastMonth = resolveFinOpsDateWindow("last_month");
    expect(lastMonth.range).toBe("last_month");
    expect(lastMonth.startDate!.getUTCDate()).toBe(1);

    const custom = resolveFinOpsDateWindow("custom", "2026-12-01", "2026-12-10");
    expect(custom.range).toBe("custom");
    expect(custom.startDate?.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(custom.endDate?.toISOString().slice(0, 10)).toBe("2026-12-10");
  });

  it("scrubs currency symbols and numeric monetary values from lock-screen push alerts", () => {
    const clean1 = sanitizePushBody("Payment captured for $1,450.00 via Stripe.");
    expect(clean1).not.toContain("1,450.00");
    expect(clean1).toContain("[amount hidden]");

    const clean2 = sanitizePushBody("UPI QR payment ₹49,900 received · Ref 8821");
    expect(clean2).not.toContain("49,900");
    expect(clean2).toContain("[amount hidden]");

    const clean3 = sanitizePushBody("Settlement batch completed for 12500 JPY.");
    expect(clean3).not.toContain("12500 JPY");
    expect(clean3).toContain("[amount hidden]");
  });
});

describe("Phase 5 — Financial Intelligence & Notification Dispatcher (PostgreSQL)", () => {
  let orgAId = "";
  let orgBId = "";
  let userAId = "";

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("TestPass123!", 4);
    const userA = await prisma.user.create({
      data: {
        email: `p5-user-${Date.now()}@nyx.dev`,
        name: "Phase 5 Finance Lead",
        passwordHash,
      },
    });
    userAId = userA.id;

    const orgA = await prisma.organization.create({
      data: {
        name: "Phase 5 Intelligence Corp",
        slug: `p5-intel-${Date.now()}`,
        country: "US",
        currency: "USD",
        timezone: "America/New_York",
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        name: "Phase 5 Isolated Org B",
        slug: `p5-isolated-${Date.now()}`,
        country: "GB",
        currency: "GBP",
        timezone: "Europe/London",
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    await prisma.organizationMember.create({
      data: {
        organizationId: orgAId,
        userId: userAId,
        role: "OWNER",
        status: "ACTIVE",
      },
    });

    const custA = await prisma.customer.create({
      data: {
        organizationId: orgAId,
        name: "Global SaaS Buyer",
        email: "buyer@globalsass.test",
      },
    });

    const invIssued = await prisma.invoice.create({
      data: {
        organizationId: orgAId,
        customerId: custA.id,
        invoiceNumber: "INV-P5-001",
        subtotalMinor: 10000,
        amountMinor: 10000,
        amountPaidMinor: 10000,
        currency: "USD",
        invoiceStatus: "PAID",
        issueDate: new Date("2026-12-10T10:00:00Z"),
      },
    });

    await prisma.invoice.create({
      data: {
        organizationId: orgAId,
        customerId: custA.id,
        invoiceNumber: "INV-P5-002",
        subtotalMinor: 5000,
        amountMinor: 5000,
        amountPaidMinor: 1000,
        currency: "USD",
        invoiceStatus: "PARTIALLY_PAID",
        issueDate: new Date("2026-12-11T10:00:00Z"),
      },
    });

    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: orgAId,
          customerId: custA.id,
          invoiceId: invIssued.id,
          provider: "stripe",
          sourceType: "API_SYNC",
          externalTransactionId: "ch_p5_usd_1",
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 10000,
          feeMinor: 300,
          taxMinor: 0,
          netAmountMinor: 9700,
          currency: "USD",
          status: "SUCCESSFUL",
          transactionDate: new Date("2026-12-10T12:00:00Z"),
        },
        {
          organizationId: orgAId,
          customerId: custA.id,
          provider: "stripe",
          sourceType: "API_SYNC",
          externalTransactionId: "ch_p5_usd_2",
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 6000,
          feeMinor: 200,
          taxMinor: 0,
          netAmountMinor: 5800,
          currency: "USD",
          status: "SUCCESSFUL",
          transactionDate: new Date("2026-12-11T12:00:00Z"),
        },
        {
          organizationId: orgAId,
          provider: "stripe",
          sourceType: "API_SYNC",
          externalTransactionId: "re_p5_usd_1",
          transactionType: "REFUND",
          paymentMethod: "CARD",
          grossAmountMinor: 1500,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: -1500,
          currency: "USD",
          status: "REFUNDED",
          transactionDate: new Date("2026-12-12T12:00:00Z"),
        },
        // EUR payment must NEVER be silently summed into USD metrics
        {
          organizationId: orgAId,
          provider: "stripe",
          sourceType: "API_SYNC",
          externalTransactionId: "ch_p5_eur_1",
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 9900,
          feeMinor: 290,
          taxMinor: 0,
          netAmountMinor: 9610,
          currency: "EUR",
          status: "SUCCESSFUL",
          transactionDate: new Date("2026-12-12T14:00:00Z"),
        },
      ],
    });

    await prisma.externalPayout.createMany({
      data: [
        {
          organizationId: orgAId,
          provider: "stripe",
          externalPayoutId: "po_p5_verified",
          grossAmountMinor: 10000,
          feeMinor: 300,
          netAmountMinor: 9700,
          currency: "USD",
          payoutStatus: "PAID",
          settlementStage: "BANK_VERIFIED",
          actualArrivalDate: new Date("2026-12-12T09:00:00Z"),
        },
        {
          organizationId: orgAId,
          provider: "stripe",
          externalPayoutId: "po_p5_pending",
          grossAmountMinor: 6000,
          feeMinor: 200,
          netAmountMinor: 5800,
          currency: "USD",
          payoutStatus: "IN_TRANSIT",
          settlementStage: "SETTLEMENT_INITIATED",
        },
      ],
    });

    await prisma.expense.create({
      data: {
        organizationId: orgAId,
        vendor: "Cloud Hosting Inc",
        category: "SOFTWARE",
        amountMinor: 2500,
        currency: "USD",
        expenseDate: new Date("2026-12-12T10:00:00Z"),
        sourceType: "MANUAL",
      },
    });

    await prisma.notificationPreference.create({
      data: {
        organizationId: orgAId,
        userId: userAId,
        eventType: "PAYMENT_CAPTURED",
        inAppEnabled: true,
        emailEnabled: false,
        pushEnabled: true,
      },
    });

    await prisma.pushDeviceToken.create({
      data: {
        organizationId: orgAId,
        userId: userAId,
        token: `ExponentPushToken[p5-test-${Date.now()}]`,
        platform: "ios",
        active: true,
      },
    });
  });

  afterAll(async () => {
    if (orgAId) await prisma.organization.delete({ where: { id: orgAId } }).catch(() => {});
    if (orgBId) await prisma.organization.delete({ where: { id: orgBId } }).catch(() => {});
    if (userAId) await prisma.user.delete({ where: { id: userAId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("isolates currencies and accurately separates collected, revenue, settled, bank-verified, expenses, and profit", async () => {
    const usdReport = await computeFinancialIntelligence({
      organizationId: orgAId,
      defaultCurrency: "USD",
      range: "all",
    });

    expect(usdReport.targetCurrency).toBe("USD");
    expect(usdReport.hasMixedCurrencies).toBe(true);
    expect(usdReport.availableCurrencies).toEqual(expect.arrayContaining(["USD", "EUR"]));

    // USD payments: 10000 + 6000 = 16000 (EUR 9900 excluded)
    expect(usdReport.summary.totalCollectedMinor).toBe(16000);
    expect(usdReport.summary.processingFeesMinor).toBe(500);
    expect(usdReport.summary.refundsMinor).toBe(1500);
    // Net collected = 16000 - 1500 - 500 = 14000
    expect(usdReport.summary.netCollectedMinor).toBe(14000);
    // Recognized revenue = invoiced(10000 + 5000) + nonInvoice(6000) - refunds(1500) = 19500
    expect(usdReport.summary.grossRevenueMinor).toBe(19500);
    // Outstanding invoices = 5000 - 1000 = 4000
    expect(usdReport.summary.outstandingInvoicesMinor).toBe(4000);
    // Bank-verified & settled vs pending
    expect(usdReport.summary.settledAmountMinor).toBe(9700);
    expect(usdReport.summary.bankVerifiedAmountMinor).toBe(9700);
    expect(usdReport.summary.pendingSettlementMinor).toBe(5800);
    // Recorded expenses & estimated operating profit = 14000 - 2500 = 11500
    expect(usdReport.summary.recordedExpensesMinor).toBe(2500);
    expect(usdReport.summary.estimatedOperatingProfitMinor).toBe(11500);

    // Explicit EUR query isolates EUR records cleanly
    const eurReport = await computeFinancialIntelligence({
      organizationId: orgAId,
      defaultCurrency: "USD",
      range: "all",
      currency: "EUR",
    });
    expect(eurReport.targetCurrency).toBe("EUR");
    expect(eurReport.summary.totalCollectedMinor).toBe(9900);
    expect(eurReport.summary.recordedExpensesMinor).toBe(0);

    // Cross-tenant isolation check
    const orgBReport = await computeFinancialIntelligence({
      organizationId: orgBId,
      defaultCurrency: "GBP",
      range: "all",
    });
    expect(orgBReport.summary.totalCollectedMinor).toBe(0);
    expect(orgBReport.summary.recordedExpensesMinor).toBe(0);
  });

  it("dispatches channel notifications respecting user preferences and redacting monetary amounts from push", async () => {
    const sentPushBatches: ExpoPushMessage[][] = [];

    const result = await dispatchNotification({
      organizationId: orgAId,
      eventType: "PAYMENT_CAPTURED",
      title: "New payment captured",
      message: "Captured $100.00 via Stripe from Global SaaS Buyer.",
      type: "SUCCESS",
      link: "/dashboard/payments",
      pushSender: async (messages) => {
        sentPushBatches.push(messages);
      },
    });

    expect(result.inAppCount).toBe(1);
    expect(result.emailsSent).toBe(0); // opted out via NotificationPreference
    expect(result.pushQueuedCount).toBe(1);
    expect(sentPushBatches).toHaveLength(1);
    const pushMsg = sentPushBatches[0]?.[0];
    expect(pushMsg?.body).toContain("[amount hidden]");
    expect(pushMsg?.body).not.toContain("100.00");

    const storedInApp = await prisma.notification.findMany({
      where: { organizationId: orgAId, userId: userAId },
    });
    expect(storedInApp).toHaveLength(1);
    expect(storedInApp[0]?.message).toContain("$100.00");
  });
});
