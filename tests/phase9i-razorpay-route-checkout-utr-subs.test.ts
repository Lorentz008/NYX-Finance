import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson, encryptString } from "@/lib/security/encryption";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import { generateShortCode } from "@/lib/crypto";
import {
  computeRouteTransferSplit,
  routeSplitConfigSchema,
} from "@/lib/integrations/razorpay/route-splits";
import { executeCsvImport } from "@/lib/integrations/csv/importer";
import {
  GET as getRouteSplits,
  PUT as putRouteSplits,
} from "@/app/api/v1/integrations/razorpay/route-splits/route";
import { POST as createRazorpayOrder } from "@/app/api/pay/[shortCode]/razorpay-order/route";
import { POST as verifyRazorpayOrder } from "@/app/api/pay/[shortCode]/razorpay-verify/route";
import { POST as submitPublicUtr } from "@/app/api/pay/[shortCode]/submit-utr/route";
import { POST as runUtrMatcherEndpoint } from "@/app/api/v1/reconciliation/utr-match/route";
import { POST as createPlan } from "@/app/api/v1/subscriptions/plans/route";
import { POST as createSub } from "@/app/api/v1/subscriptions/route";
import { PATCH as patchSub } from "@/app/api/v1/subscriptions/[id]/route";
import { POST as razorpayTenantWebhook } from "@/app/api/webhooks/razorpay/[connectionId]/route";

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  token?: string,
  extraHeaders?: Record<string, string>
) {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(extraHeaders || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Phase 9I — Razorpay Route Splits Unit Calculations", () => {
  it("validates Linked Account IDs and computes exact minor-unit commission splits", () => {
    expect(() =>
      routeSplitConfigSchema.parse({
        enabled: true,
        linkedAccountId: "invalid_acc",
        splitBps: 100,
      })
    ).toThrow(/Linked Account/i);

    const cfg = routeSplitConfigSchema.parse({
      enabled: true,
      linkedAccountId: "acc_NyxCampus01",
      recipientLabel: "IIIT Demo Portal",
      splitBps: 100,
      splitMode: "RETAIN_PLATFORM_COMMISSION",
    });

    // ₹5,00,000.00 = 50,000,000 paise -> 1% (100 bps) retained = 500,000 paise, 99% transferred = 49,500,000
    const split = computeRouteTransferSplit({
      grossAmountMinor: 50_000_000,
      config: { ...cfg, linkedAccountId: "acc_NyxCampus01", recipientLabel: "IIIT", updatedAt: null },
    });
    expect(split.shouldTransfer).toBe(true);
    expect(split.retainedAmountMinor).toBe(500_000);
    expect(split.transferAmountMinor).toBe(49_500_000);
    expect(split.retainedAmountMinor + split.transferAmountMinor).toBe(50_000_000);
  });
});

describe("Phase 9I — Checkout.js, Route Splits, Bank CSV UTR Matching & Subscriptions (PostgreSQL)", () => {
  let orgId = "";
  let userId = "";
  let ownerToken = "";
  let connectionId = "";
  const testKeySecret = "rzp_secret_phase9i_verify";
  const testWebhookSecret = "whsec_phase9i_tenant_secret";
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const hash = await bcrypt.hash("Phase9IPass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p9i-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9I Merchant",
        passwordHash: hash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9I Campus & SaaS Corp",
        slug: `p9i-org-${Date.now()}`,
        country: "IN",
        currency: "INR",
        timezone: "Asia/Kolkata",
        mode: "LIVE",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.create({
      data: { organizationId: orgId, userId, role: "OWNER", status: "ACTIVE" },
    });

    ownerToken = (
      await issueMobileSession({
        userId,
        organizationId: orgId,
        deviceName: "Vitest9I",
        platform: "ios",
      })
    ).accessToken;

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "RAZORPAY",
        displayName: "Razorpay Live Route",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        capabilities: getDefaultCapabilities("razorpay") as unknown as object,
        encryptedCredentials: encryptJson({
          apiKeyId: "rzp_test_phase9i",
          apiSecret: testKeySecret,
        }),
        webhookSecretEncrypted: encryptString(testWebhookSecret),
      },
    });
    connectionId = conn.id;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("configures Route splits, creates split-enabled Razorpay Checkout order, verifies HMAC signature, and prevents double counting", async () => {
    // 1. Save Route split (retain 1% = 100 bps, send 99% to linked account)
    const putSplitRes = await putRouteSplits(
      jsonReq(
        "http://localhost/api/v1/integrations/razorpay/route-splits",
        "PUT",
        {
          enabled: true,
          linkedAccountId: "acc_NyxCampus99",
          recipientLabel: "Partner Institute Escrow",
          splitBps: 100,
          splitMode: "RETAIN_PLATFORM_COMMISSION",
          onHoldUntilSettlement: false,
        },
        ownerToken
      )
    );
    expect(putSplitRes.status).toBe(200);

    const getSplitRes = await getRouteSplits(
      jsonReq("http://localhost/api/v1/integrations/razorpay/route-splits", "GET", undefined, ownerToken)
    );
    expect(getSplitRes.status).toBe(200);
    const getSplitData = await getSplitRes.json();
    expect(getSplitData.config.enabled).toBe(true);
    expect(getSplitData.config.linkedAccountId).toBe("acc_NyxCampus99");

    // 2. Create invoice + Razorpay-connected PaymentLink
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Priya Kapoor",
        email: `priya-${Date.now()}@college.edu`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-9I-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        subtotalMinor: 100000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 100000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });
    const shortCode = generateShortCode("rzp");
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        providerConnectionId: connectionId,
        invoiceId: inv.id,
        shortCode,
        provider: "razorpay",
        mode: "TEST",
        title: "Semester Exam Fee",
        amountMinor: 100000,
        currency: "INR",
        allowPartial: false,
        isSimulated: true,
      },
    });

    // 3. Stub Razorpay /orders and /payments/{id}
    const capturedOrderBodies: Array<{ transfers?: unknown[] }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/orders")) {
        capturedOrderBodies.push(
          JSON.parse(String(init?.body || "{}")) as {
            transfers?: unknown[];
          }
        );
        return new Response(
          JSON.stringify({
            id: "order_rzp9i_001",
            amount: 100000,
            currency: "INR",
            status: "created",
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/payments/pay_rzp9i_001")) {
        return new Response(
          JSON.stringify({
            id: "pay_rzp9i_001",
            order_id: "order_rzp9i_001",
            amount: 100000,
            fee: 2360,
            tax: 360,
            currency: "INR",
            status: "captured",
            method: "upi",
            email: cust.email,
            created_at: Math.floor(Date.now() / 1000),
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL in Checkout test: ${urlStr}`);
    }) as typeof fetch;

    const orderRes = await createRazorpayOrder(
      jsonReq(`http://localhost/api/pay/${shortCode}/razorpay-order`, "POST", {}),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(orderRes.status).toBe(200);
    const orderData = await orderRes.json();
    expect(orderData.razorpayOrderId).toBe("order_rzp9i_001");
    expect(orderData.routeSplitApplied).toBe(true);
    // Verify 99,000 transfer (99% of 100,000) attached to Razorpay Order transfers array
    expect(capturedOrderBodies[0]?.transfers).toEqual([
      expect.objectContaining({
        account: "acc_NyxCampus99",
        amount: 99000,
        currency: "INR",
      }),
    ]);

    // 4. Reject invalid HMAC signature
    const badSigRes = await verifyRazorpayOrder(
      jsonReq(`http://localhost/api/pay/${shortCode}/razorpay-verify`, "POST", {
        razorpayOrderId: "order_rzp9i_001",
        razorpayPaymentId: "pay_rzp9i_001",
        razorpaySignature: "0".repeat(64),
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(badSigRes.status).toBe(400);

    // 5. Verify valid HMAC signature settles PaymentLink & Invoice cleanly
    const validSig = crypto
      .createHmac("sha256", testKeySecret)
      .update("order_rzp9i_001|pay_rzp9i_001")
      .digest("hex");

    const okVerifyRes = await verifyRazorpayOrder(
      jsonReq(`http://localhost/api/pay/${shortCode}/razorpay-verify`, "POST", {
        razorpayOrderId: "order_rzp9i_001",
        razorpayPaymentId: "pay_rzp9i_001",
        razorpaySignature: validSig,
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(okVerifyRes.status).toBe(200);
    const verifyData = await okVerifyRes.json();
    expect(verifyData.verified).toBe(true);
    expect(verifyData.alreadyProcessed).toBe(false);
    expect(verifyData.paymentLink.status).toBe("PAID");
    expect(verifyData.paymentLink.amountPaidMinor).toBe(100000);

    const updatedInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(updatedInv?.invoiceStatus).toBe("PAID");
    expect(updatedInv?.amountPaidMinor).toBe(100000);

    // 6. Replay callback must NOT double-count balances
    const replayRes = await verifyRazorpayOrder(
      jsonReq(`http://localhost/api/pay/${shortCode}/razorpay-verify`, "POST", {
        razorpayOrderId: "order_rzp9i_001",
        razorpayPaymentId: "pay_rzp9i_001",
        razorpaySignature: validSig,
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(replayRes.status).toBe(200);
    const replayData = await replayRes.json();
    expect(replayData.alreadyProcessed).toBe(true);
    expect(replayData.paymentLink.id).toBe(link.id);
  });

  it("auto-matches customer PENDING UTRs when a bank statement CSV is uploaded and marks discrepancies cleanly", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Vikram Singh",
        email: `vikram-${Date.now()}@college.edu`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `FEE-9I-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        subtotalMinor: 250000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 250000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });
    const linkCode = generateShortCode("utr");
    await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceId: inv.id,
        shortCode: linkCode,
        provider: "direct_bank_upi",
        referenceId: "2026ME108",
        mode: "LIVE",
        title: "Hostel Mess Fee",
        amountMinor: 250000,
        currency: "INR",
        allowPartial: false,
        isSimulated: false,
      },
    });

    // Customer submits UTR -> strictly PENDING
    const submittedUtr = `UTR9I${Date.now()}`;
    const subRes = await submitPublicUtr(
      jsonReq(`http://localhost/api/pay/${linkCode}/submit-utr`, "POST", {
        utrReference: submittedUtr,
        amountMinor: 250000,
        method: "UPI",
        payerName: "Vikram Singh",
      }),
      { params: Promise.resolve({ shortCode: linkCode }) }
    );
    expect(subRes.status).toBe(201);

    // Import bank TRANSACTIONS CSV containing the credited UTR -> autoMatchBankCsvUtrs settles it!
    const bankCsv = [
      "transaction_id,amount,currency,status,method,date,description",
      `${submittedUtr},2500.00,INR,successful,UPI,2026-12-31,UPI CREDIT ${submittedUtr}`,
    ].join("\n");

    const importRes = await executeCsvImport({
      organizationId: orgId,
      fileName: "hdfc-daily-credits.csv",
      rawCsv: bankCsv,
      importDomain: "TRANSACTIONS",
      uploadedById: userId,
      currencyFallback: "INR",
    });

    expect(importRes.importedFile.successfulRows).toBe(1);
    expect(importRes.utrMatchSummary?.matchedUtrCount).toBe(1);
    expect(importRes.utrMatchSummary?.allocatedLinkCount).toBe(1);

    // Verify link & invoice flipped to PAID
    const freshLink = await prisma.paymentLink.findUnique({ where: { shortCode: linkCode } });
    expect(freshLink?.status).toBe("PAID");
    expect(freshLink?.amountPaidMinor).toBe(250000);

    const freshInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(freshInv?.invoiceStatus).toBe("PAID");
    expect(freshInv?.amountPaidMinor).toBe(250000);

    // Calling on-demand /api/v1/reconciliation/utr-match returns cleanly with 0 remaining unlinked rows
    const matchApiRes = await runUtrMatcherEndpoint(
      jsonReq("http://localhost/api/v1/reconciliation/utr-match", "POST", {}, ownerToken)
    );
    expect(matchApiRes.status).toBe(200);
    const matchApiJson = await matchApiRes.json();
    expect(matchApiJson.matchedUtrCount).toBe(0);
  });

  it("creates Razorpay recurring plan & UPI AutoPay subscription, handles webhook status transitions, and cancels remotely", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Neha Coaching Student",
        email: `neha-${Date.now()}@student.in`,
        phone: "9876543210",
      },
    });

    let cancelCalled = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/plans")) {
        return new Response(JSON.stringify({ id: "plan_rzp9i_01" }), { status: 200 });
      }
      if (urlStr.endsWith("/subscriptions")) {
        return new Response(
          JSON.stringify({
            id: "sub_rzp9i_01",
            status: "created",
            short_url: "https://rzp.io/i/sub_rzp9i_01",
          }),
          { status: 200 }
        );
      }
      if (urlStr.endsWith("/subscriptions/sub_rzp9i_01/cancel")) {
        cancelCalled = true;
        return new Response(JSON.stringify({ id: "sub_rzp9i_01", status: "cancelled" }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch URL in Subscription test: ${urlStr}`);
    }) as typeof fetch;

    const planRes = await createPlan(
      jsonReq(
        "http://localhost/api/v1/subscriptions/plans",
        "POST",
        {
          name: "Monthly Coaching Installment",
          amountMinor: 500000,
          currency: "INR",
          interval: "MONTHLY",
          providerConnectionId: connectionId,
        },
        ownerToken
      )
    );
    expect(planRes.status).toBe(201);
    const planJson = await planRes.json();
    expect(planJson.plan.provider).toBe("razorpay");
    expect(planJson.plan.providerPlanId).toBe("plan_rzp9i_01");

    const subRes = await createSub(
      jsonReq(
        "http://localhost/api/v1/subscriptions",
        "POST",
        {
          planId: planJson.plan.id,
          customerId: cust.id,
          method: "UPI",
          totalCount: 12,
        },
        ownerToken
      )
    );
    expect(subRes.status).toBe(201);
    const subJson = await subRes.json();
    expect(subJson.subscription.providerSubscriptionId).toBe("sub_rzp9i_01");
    expect(subJson.subscription.mandateType).toBe("RAZORPAY_UPI_AUTOPAY");
    expect(subJson.mandateUrl).toBe("https://rzp.io/i/sub_rzp9i_01");

    // Verify signed Razorpay webhook moves subscription to PAST_DUE on subscription.halted
    const webhookBody = JSON.stringify({
      event: "subscription.halted",
      payload: {
        subscription: {
          entity: {
            id: "sub_rzp9i_01",
            status: "halted",
          },
        },
      },
    });
    const whSig = crypto
      .createHmac("sha256", testWebhookSecret)
      .update(webhookBody, "utf8")
      .digest("hex");

    const whReq = new NextRequest(
      `http://localhost/api/webhooks/razorpay/${connectionId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": whSig,
          "x-razorpay-event-id": `evt_sub_halt_${Date.now()}`,
        },
        body: webhookBody,
      }
    );
    const whRes = await razorpayTenantWebhook(whReq, {
      params: Promise.resolve({ connectionId }),
    });
    expect(whRes.status).toBe(200);

    const haltedSub = await prisma.subscription.findUnique({
      where: { id: subJson.subscription.id },
    });
    expect(haltedSub?.status).toBe("PAST_DUE");

    // Cancel invokes remote Razorpay subscription cancellation
    const cancelRes = await patchSub(
      jsonReq(
        `http://localhost/api/v1/subscriptions/${subJson.subscription.id}`,
        "PATCH",
        { action: "cancel" },
        ownerToken
      ),
      { params: Promise.resolve({ id: subJson.subscription.id }) }
    );
    expect(cancelRes.status).toBe(200);
    expect(cancelCalled).toBe(true);
    const cancelledSub = await prisma.subscription.findUnique({
      where: { id: subJson.subscription.id },
    });
    expect(cancelledSub?.status).toBe("CANCELLED");
  });

  it("atomically settles SINGLE_USE Razorpay QR and linked Invoice via asynchronous qr_code.credited webhook", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Kabir QR Payer",
        email: `kabir-qr-${Date.now()}@college.edu`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-QRWH-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        subtotalMinor: 75000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 75000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });
    const providerQrId = `qr_rzp9i_${Date.now()}`;
    const qr = await prisma.qRCode.create({
      data: {
        organizationId: orgId,
        providerConnectionId: connectionId,
        customerId: cust.id,
        invoiceId: inv.id,
        provider: "razorpay",
        providerQrId,
        mode: "TEST",
        qrType: "INVOICE_LINKED",
        usageMode: "SINGLE_USE",
        title: "Hostel Deposit QR",
        amountMinor: 75000,
        currency: "INR",
        status: "ACTIVE",
        isSimulated: true,
      },
    });

    const whBody = JSON.stringify({
      event: "qr_code.credited",
      payload: {
        qr_code: {
          entity: {
            id: providerQrId,
            status: "closed",
          },
        },
        payment: {
          entity: {
            id: `pay_qr_wh_${Date.now()}`,
            amount: 75000,
            fee: 1770,
            tax: 270,
            currency: "INR",
            status: "captured",
            method: "upi",
            email: cust.email,
            created_at: Math.floor(Date.now() / 1000),
          },
        },
      },
    });
    const sig = crypto
      .createHmac("sha256", testWebhookSecret)
      .update(whBody, "utf8")
      .digest("hex");

    const req = new NextRequest(
      `http://localhost/api/webhooks/razorpay/${connectionId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": sig,
          "x-razorpay-event-id": `evt_qr_cred_${Date.now()}`,
        },
        body: whBody,
      }
    );
    const res = await razorpayTenantWebhook(req, {
      params: Promise.resolve({ connectionId }),
    });
    expect(res.status).toBe(200);

    const updatedQr = await prisma.qRCode.findUnique({ where: { id: qr.id } });
    expect(updatedQr?.status).toBe("PAID");

    const updatedInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(updatedInv?.invoiceStatus).toBe("PAID");
    expect(updatedInv?.amountPaidMinor).toBe(75000);
  });
});
