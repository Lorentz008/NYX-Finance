import crypto from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateQrMatrix } from "@/lib/qr-matrix";
import {
  StripeCollectionAdapter,
  verifyStripeWebhookSignature,
} from "@/lib/integrations/stripe/adapter";
import { RazorpayCollectionAdapter } from "@/lib/integrations/razorpay/adapter";
import { MockCollectionAdapter } from "@/lib/integrations/mock/adapter";
import {
  syncGatewayPaymentsToUnifiedInbox,
  upsertExternalTransaction,
} from "@/lib/payments/unified-sync";
import { prisma } from "@/lib/prisma";

describe("Phase 2 — QR Matrix & Provider Capability Adapters", () => {
  it("generates valid Byte-mode QR matrix with finder patterns", () => {
    const matrix = generateQrMatrix("https://nyxfinance.app/pay/pay_123");
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(21);
    // Top-left 7x7 finder outer corners are dark
    expect(matrix[0]?.[0]).toBe(true);
    expect(matrix[0]?.[6]).toBe(true);
    expect(matrix[6]?.[0]).toBe(true);
    expect(matrix[3]?.[3]).toBe(true);
  });

  it("verifies Stripe webhook signatures and blocks tampering or stale timestamps", () => {
    const secret = "whsec_phase2_stripe_test";
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const now = Math.floor(Date.now() / 1000);
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${now}.${body}`)
      .digest("hex");

    expect(
      verifyStripeWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${now},v1=${sig}`,
        webhookSecret: secret,
      })
    ).toBe(true);

    expect(
      verifyStripeWebhookSignature({
        rawBody: body + "tampered",
        signatureHeader: `t=${now},v1=${sig}`,
        webhookSecret: secret,
      })
    ).toBe(false);

    const oldTs = now - 600;
    const oldSig = crypto
      .createHmac("sha256", secret)
      .update(`${oldTs}.${body}`)
      .digest("hex");
    expect(
      verifyStripeWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${oldTs},v1=${oldSig}`,
        webhookSecret: secret,
        toleranceSeconds: 300,
      })
    ).toBe(false);
  });

  it("enforces Stripe, Razorpay, and Mock capability constraints cleanly", async () => {
    const stripe = new StripeCollectionAdapter({ secretKey: "sk_test_mock_only" });
    await expect(
      stripe.createQrCode({
        title: "Invalid standalone QR",
        qrType: "STATIC",
        usageMode: "SINGLE_USE",
        currency: "USD",
      })
    ).rejects.toThrow(/does not support standalone UPI QR/i);

    await expect(
      stripe.createPaymentLink({
        title: "Partial link",
        amountMinor: 5000,
        currency: "USD",
        allowPartial: true,
      })
    ).rejects.toThrow(/partial payments/i);

    const wrapped = await stripe.createQrCode({
      title: "Stripe Checkout QR",
      qrType: "DYNAMIC",
      usageMode: "SINGLE_USE",
      currency: "USD",
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_123",
    });
    expect(wrapped.qrPayload).toBe("https://checkout.stripe.com/c/pay/cs_test_123");

    const rzp = new RazorpayCollectionAdapter({
      keyId: "rzp_test_123",
      keySecret: "rzp_secret_123",
    });
    await expect(
      rzp.createQrCode({
        title: "USD QR",
        qrType: "FIXED_AMOUNT",
        usageMode: "SINGLE_USE",
        amountMinor: 1000,
        currency: "USD",
      })
    ).rejects.toThrow(/INR only/i);

    const mockAdapter = new MockCollectionAdapter();
    await expect(
      mockAdapter.createQrCode({
        title: "Static Mock",
        qrType: "STATIC",
        usageMode: "MULTIPLE_USE",
        currency: "USD",
      })
    ).rejects.toThrow(/does not fabricate static/i);
  });

  it("calls Razorpay official endpoints and normalizes payment records via adapter", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/qr_codes")) {
        return new Response(
          JSON.stringify({
            id: "qr_RzpOfficial123",
            status: "active",
            image_url: "https://rzp.io/i/qr_test.png",
          }),
          { status: 200 }
        );
      }
      if (url.includes("/payments?")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "pay_Rzp999",
                order_id: "order_Rzp111",
                amount: 50000,
                fee: 1000,
                tax: 180,
                currency: "INR",
                status: "captured",
                method: "upi",
                created_at: 1760000000,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    });

    try {
      const rzp = new RazorpayCollectionAdapter({
        keyId: "rzp_test_123",
        keySecret: "rzp_secret_123",
      });
      const qr = await rzp.createQrCode({
        title: "Storefront UPI QR",
        qrType: "FIXED_AMOUNT",
        usageMode: "SINGLE_USE",
        amountMinor: 50000,
        currency: "INR",
      });
      expect(qr.providerQrId).toBe("qr_RzpOfficial123");
      expect(qr.qrImageUrl).toBe("https://rzp.io/i/qr_test.png");

      const batch = await rzp.fetchPayments();
      expect(batch.items).toHaveLength(1);
      expect(batch.items[0]?.status).toBe("SUCCESSFUL");
      expect(batch.items[0]?.netAmountMinor).toBe(49000);
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("Phase 2 — Unified Inbox Deduplication & Linked Status Updates (PostgreSQL)", () => {
  let orgAId = "";
  let orgBId = "";

  beforeAll(async () => {
    const orgA = await prisma.organization.create({
      data: {
        name: "Phase2 Org A",
        slug: `p2-org-a-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        name: "Phase2 Org B",
        slug: `p2-org-b-${Date.now()}`,
        country: "GB",
        currency: "GBP",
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

  it("deduplicates webhook + API sync transactions and updates linked QR/PaymentLink", async () => {
    const qr = await prisma.qRCode.create({
      data: {
        organizationId: orgAId,
        provider: "razorpay",
        providerQrId: "qr_test_link1",
        qrType: "FIXED_AMOUNT",
        usageMode: "SINGLE_USE",
        title: "Invoice QR",
        amountMinor: 25000,
        currency: "INR",
        status: "ACTIVE",
        isSimulated: true,
      },
    });

    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgAId,
        shortCode: `p2_${Date.now()}`,
        provider: "stripe",
        title: "Retainer Link",
        amountMinor: 25000,
        currency: "USD",
        status: "ACTIVE",
        isSimulated: true,
      },
    });

    // 1. Webhook ingestion arrives first
    await upsertExternalTransaction({
      organizationId: orgAId,
      qrCodeId: qr.id,
      paymentLinkId: link.id,
      provider: "stripe",
      sourceType: "WEBHOOK",
      externalTransactionId: "pi_dedup_001",
      grossAmountMinor: 25000,
      feeMinor: 725,
      netAmountMinor: 24275,
      currency: "USD",
      status: "SUCCESSFUL",
      transactionDate: new Date(),
      isSimulated: true,
    });

    // 2. Subsequent API sync sees the exact same provider transaction ID -> must NOT duplicate
    await upsertExternalTransaction({
      organizationId: orgAId,
      provider: "stripe",
      sourceType: "API_SYNC",
      externalTransactionId: "pi_dedup_001",
      grossAmountMinor: 25000,
      feeMinor: 725,
      netAmountMinor: 24275,
      currency: "USD",
      status: "SUCCESSFUL",
      transactionDate: new Date(),
      isSimulated: true,
    });

    const rows = await prisma.externalTransaction.findMany({
      where: { organizationId: orgAId, externalTransactionId: "pi_dedup_001" },
    });
    expect(rows).toHaveLength(1);

    const updatedQr = await prisma.qRCode.findUnique({ where: { id: qr.id } });
    const updatedLink = await prisma.paymentLink.findUnique({ where: { id: link.id } });
    expect(updatedQr?.status).toBe("PAID");
    expect(updatedLink?.status).toBe("PAID");

    // Org B isolation check
    const orgBRows = await prisma.externalTransaction.findMany({
      where: { organizationId: orgBId },
    });
    expect(orgBRows).toHaveLength(0);
  });

  it("projects legacy gateway payments into unified inbox without duplicating", async () => {
    const payment = await prisma.payment.create({
      data: {
        organizationId: orgAId,
        amountMinor: 12000,
        currency: "USD",
        status: "CAPTURED",
        method: "CARD_CREDIT",
        provider: "mock",
        providerPaymentId: `mock_pay_proj_${Date.now()}`,
        isSimulated: true,
        capturedAt: new Date(),
      },
    });

    await syncGatewayPaymentsToUnifiedInbox(orgAId);
    await syncGatewayPaymentsToUnifiedInbox(orgAId);

    const projected = await prisma.externalTransaction.findMany({
      where: {
        organizationId: orgAId,
        externalTransactionId: payment.providerPaymentId!,
      },
    });
    expect(projected).toHaveLength(1);
    expect(projected[0]?.status).toBe("SUCCESSFUL");
  });
});
