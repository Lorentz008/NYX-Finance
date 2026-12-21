import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { computeInvoiceTotals } from "@/lib/invoices/calculations";
import { generateInvoicePdfBuffer } from "@/lib/invoices/pdf";
import { StripeCollectionAdapter } from "@/lib/integrations/stripe/adapter";
import { RazorpayCollectionAdapter } from "@/lib/integrations/razorpay/adapter";
import { prisma } from "@/lib/prisma";

describe("Phase 3 — Invoice Math & PDF Generation", () => {
  it("computes multi-line milli-quantity invoices in integer minor units", () => {
    const res = computeInvoiceTotals(
      [
        {
          description: "Consulting Hours",
          quantityMilli: 2500, // 2.5 hrs
          unitPriceMinor: 10000, // $100.00/hr -> $250.00
          taxRateBps: 1000, // 10% -> $25.00
        },
        {
          description: "Setup Fee",
          quantityMilli: 1000,
          unitPriceMinor: 5000, // $50.00
          discountMinor: 1000, // -$10.00 discount -> $40.00 taxable
          taxRateBps: 1800, // 18% -> $7.20
        },
      ],
      500 // $5.00 invoice-level discount
    );

    expect(res.subtotalMinor).toBe(29000);
    expect(res.taxMinor).toBe(3220);
    expect(res.totalMinor).toBe(31720);
  });

  it("generates a valid PDF 1.4 binary buffer with invoice content", () => {
    const pdf = generateInvoicePdfBuffer({
      invoiceNumber: "INV-2026-TEST01",
      status: "ISSUED",
      issueDate: new Date("2026-12-16T00:00:00.000Z"),
      dueAt: new Date("2026-12-31T00:00:00.000Z"),
      currency: "USD",
      businessName: "Acme Global LLC",
      customerName: "Horizon Tech Inc",
      customerEmail: "ap@horizontech.example",
      subtotalMinor: 25000,
      discountMinor: 0,
      taxMinor: 2500,
      totalMinor: 27500,
      amountPaidMinor: 10000,
      paymentUrl: "https://nyxfinance.app/pay/inv_abc",
      items: [
        {
          description: "Platform Retainer",
          quantityMilli: 1000,
          unitPriceMinor: 25000,
          taxMinor: 2500,
          lineTotalMinor: 27500,
        },
      ],
    });

    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("INV-2026-TEST01");
    expect(text).toContain("Horizon Tech Inc");
    expect(text).toContain("xref");
    expect(text.trim().endsWith("%%EOF")).toBe(true);
  });

  it("initiates refunds cleanly via Stripe and Razorpay adapters", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.stripe.com/v1/refunds")) {
        return new Response(JSON.stringify({ id: "re_stripe_1", status: "succeeded" }), {
          status: 200,
        });
      }
      if (url.includes("api.razorpay.com/v1/payments/pay_rzp_1/refund")) {
        return new Response(JSON.stringify({ id: "rfnd_rzp_1", status: "processed" }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 404 });
    });

    try {
      const stripe = new StripeCollectionAdapter({ secretKey: "sk_test_123" });
      const sRef = await stripe.createRefund({
        providerPaymentId: "pi_123",
        amountMinor: 5000,
        currency: "USD",
      });
      expect(sRef.providerRefundId).toBe("re_stripe_1");
      expect(sRef.status).toBe("PROCESSED");

      const rzp = new RazorpayCollectionAdapter({ keyId: "rzp_test_1", keySecret: "sec_1" });
      const rRef = await rzp.createRefund({
        providerPaymentId: "pay_rzp_1",
        amountMinor: 5000,
        currency: "INR",
      });
      expect(rRef.providerRefundId).toBe("rfnd_rzp_1");
      expect(rRef.status).toBe("PROCESSED");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("Phase 3 — Products, Invoicing & Partial Payments (PostgreSQL)", () => {
  let orgId = "";
  let customerId = "";

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: {
        name: "Phase 3 Billing Co",
        slug: `p3-billing-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    orgId = org.id;

    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Northstar Client",
        email: `client-${Date.now()}@northstar.test`,
        taxId: "EIN-99-1234567",
        taxCountry: "US",
      },
    });
    customerId = cust.id;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("creates product catalog items, itemized invoices, and partial invoice payments", async () => {
    const prod = await prisma.product.create({
      data: {
        organizationId: orgId,
        name: "Compliance Audit",
        unitPriceMinor: 50000,
        currency: "USD",
        taxRateBps: 1000,
      },
    });

    const totals = computeInvoiceTotals([
      {
        productId: prod.id,
        description: prod.name,
        quantityMilli: 1000,
        unitPriceMinor: prod.unitPriceMinor,
        taxRateBps: prod.taxRateBps,
      },
    ]);

    const invoice = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId,
        invoiceNumber: `INV-P3-${Date.now()}`,
        subtotalMinor: totals.subtotalMinor,
        taxMinor: totals.taxMinor,
        amountMinor: totals.totalMinor, // 55000
        amountPaidMinor: 0,
        currency: "USD",
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        items: {
          create: totals.items.map((item) => ({
            organizationId: orgId,
            productId: item.productId || null,
            description: item.description,
            quantityMilli: item.quantityMilli,
            unitPriceMinor: item.unitPriceMinor,
            discountMinor: item.discountMinor,
            taxRateBps: item.taxRateBps,
            taxMinor: item.taxMinor,
            lineTotalMinor: item.lineTotalMinor,
          })),
        },
      },
      include: { items: true },
    });

    expect(invoice.amountMinor).toBe(55000);
    expect(invoice.items).toHaveLength(1);

    // Partial payment allocation 25000 -> PARTIALLY_PAID
    await prisma.$transaction([
      prisma.invoicePayment.create({
        data: {
          organizationId: orgId,
          invoiceId: invoice.id,
          allocatedMinor: 25000,
          currency: "USD",
          note: "Deposit 1",
        },
      }),
      prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          amountPaidMinor: 25000,
          invoiceStatus: "PARTIALLY_PAID",
          status: "PARTIALLY_PAID",
        },
      }),
    ]);

    const partial = await prisma.invoice.findUnique({ where: { id: invoice.id } });
    expect(partial?.invoiceStatus).toBe("PARTIALLY_PAID");
    expect(partial?.amountPaidMinor).toBe(25000);

    // Remaining 30000 -> PAID
    await prisma.$transaction([
      prisma.invoicePayment.create({
        data: {
          organizationId: orgId,
          invoiceId: invoice.id,
          allocatedMinor: 30000,
          currency: "USD",
          note: "Final balance",
        },
      }),
      prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          amountPaidMinor: 55000,
          invoiceStatus: "PAID",
          status: "PAID",
          paidAt: new Date(),
        },
      }),
    ]);

    const settled = await prisma.invoice.findUnique({ where: { id: invoice.id } });
    expect(settled?.invoiceStatus).toBe("PAID");
    expect(settled?.amountPaidMinor).toBe(55000);
  });
});
