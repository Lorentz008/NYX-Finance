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
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
  verifyUserTwoFactorChallenge,
} from "@/lib/security/totp";
import {
  GET as getTwoFactor,
  POST as postTwoFactor,
  DELETE as deleteTwoFactor,
} from "@/app/api/v1/auth/2fa/route";
import { GET as resolveBranding } from "@/app/api/branding/resolve/route";
import { POST as requestPortalLink } from "@/app/api/portal/request-link/route";
import { POST as createPayPalOrder } from "@/app/api/pay/[shortCode]/paypal-order/route";
import { POST as verifyPayPalOrder } from "@/app/api/pay/[shortCode]/paypal-verify/route";
import { POST as paypalWebhook } from "@/app/api/webhooks/paypal/[connectionId]/route";
import { executeLiveVendorPayout } from "@/lib/payouts/executor";
import { POST as createPayout } from "@/app/api/v1/payouts/route";
import { computeBpsAmountMinor } from "@/lib/billing/platform-commission";
import { verifyRazorpaySaasSignature } from "@/lib/billing/stripe-billing";
import { GET as getBillingSubscription } from "@/app/api/v1/billing/subscription/route";
import { GET as exportReport } from "@/app/api/v1/reports/export/route";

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

describe("Phase 9L — Pure Security, TOTP, Payout & Commission Unit Tests", () => {
  it("generates and validates RFC 6238 TOTP codes across drift windows", () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUri({
      issuer: "NYX Finance",
      accountName: "owner@college.edu",
      secret,
    });
    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain(`secret=${secret}`);

    const nowMs = 1_760_000_000_000;
    const validCode = generateTotpCode(secret, nowMs);
    const prevStepCode = generateTotpCode(secret, nowMs - 30_000);
    const staleCode = generateTotpCode(secret, nowMs - 150_000);

    expect(verifyTotpCode({ secret, token: validCode, timestampMs: nowMs })).toBe(true);
    expect(verifyTotpCode({ secret, token: prevStepCode, timestampMs: nowMs })).toBe(true);
    expect(verifyTotpCode({ secret, token: staleCode, timestampMs: nowMs })).toBe(false);
    expect(verifyTotpCode({ secret, token: "not-a-code", timestampMs: nowMs })).toBe(false);
  });

  it("computes 1% (100 bps) platform fee accurately and verifies Razorpay SaaS signatures", () => {
    expect(computeBpsAmountMinor(1_550_000_000_00, 100)).toBe(15_500_000_00);
    expect(computeBpsAmountMinor(50_000, 100)).toBe(500);
    expect(computeBpsAmountMinor(0, 100)).toBe(0);

    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_saas_secret_123";
    try {
      const sig = crypto
        .createHmac("sha256", "rzp_test_saas_secret_123")
        .update("order_saas_1|pay_saas_1")
        .digest("hex");
      expect(
        verifyRazorpaySaasSignature({
          orderId: "order_saas_1",
          paymentId: "pay_saas_1",
          signature: sig,
        })
      ).toBe(true);
      expect(
        verifyRazorpaySaasSignature({
          orderId: "order_saas_1",
          paymentId: "pay_saas_1",
          signature: "deadbeef",
        })
      ).toBe(false);
    } finally {
      process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  it("shapes live RazorpayX and Stripe vendor payouts and rejects missing credentials", async () => {
    await expect(
      executeLiveVendorPayout({
        organizationId: "org_missing",
        rail: "STRIPE",
        amountMinor: 10_000,
        currency: "USD",
        mode: "NEFT",
        purpose: "vendor_payout",
        beneficiary: {
          id: "ben_1",
          name: "Acme Cloud",
          accountType: "BANK_ACCOUNT",
          accountMask: "XXXX1234",
        },
      })
    ).rejects.toThrow();

    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/v1/contacts")) {
        return new Response(JSON.stringify({ id: "cont_123" }), { status: 200 });
      }
      if (u.includes("/v1/fund_accounts")) {
        return new Response(JSON.stringify({ id: "fa_456" }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: "pout_rpx_789",
          status: "processed",
          utr: "UTR99887766",
          fees: 590,
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_ID = "rzp_live_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_live_secret";
    try {
      const res = await executeLiveVendorPayout(
        {
          organizationId: "org_1",
          rail: "RAZORPAYX",
          amountMinor: 500_000,
          currency: "INR",
          mode: "IMPS",
          purpose: "vendor_payout",
          razorpayxAccountNumber: "23232300112233",
          accountNumberOrVpa: "123456789012",
          beneficiary: {
            id: "ben_2",
            name: "Hostel Caterers",
            accountType: "BANK_ACCOUNT",
            accountMask: "XXXX9012",
            ifscCode: "HDFC0001204",
          },
          idempotencyKey: "idem_rpx_1",
        },
        mockFetch
      );
      expect(res.provider).toBe("razorpayx");
      expect(res.providerPayoutId).toBe("pout_rpx_789");
      expect(res.utr).toBe("UTR99887766");
      expect(res.status).toBe("PROCESSED");
      expect(res.isSimulated).toBe(false);
    } finally {
      process.env.RAZORPAY_KEY_ID = prevId;
      process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });
});

describe("Phase 9L — End-to-End Integration Tests (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdEmails: string[] = [];
  let ownerToken = "";
  let ownerEmail = "";
  let orgId = "";
  let orgSlug = "";
  let customerId = "";
  let paypalConnId = "";
  let payLinkShortCode = "";
  let linkedInvoiceId = "";
  let beneficiaryId = "";

  const origFetch = globalThis.fetch;

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    ownerEmail = `phase9l-owner-${stamp}@nyxtest.dev`;
    createdEmails.push(ownerEmail);
    const passwordHash = await bcrypt.hash("NyxPhase9L!234", 10);

    const user = await prisma.user.create({
      data: {
        name: "Phase9L Owner",
        email: ownerEmail,
        passwordHash,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Phase9L Institute",
        slug: `phase9l-inst-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        gstin: "07AABCU9603R1ZM",
        address: {
          whitelabelConfig: {
            enabled: true,
            customDomain: `fees-${stamp}.college.edu`,
            brandDisplayName: "Phase9L Engineering Fees",
            primaryColorHex: "#1E40AF",
            logoUrl: "https://cdn.example.com/logo.png",
            receiptFooterNote: "Phase9L Official Receipt",
          },
        },
        members: {
          create: { userId: user.id, role: "OWNER", status: "ACTIVE" },
        },
      },
    });
    createdOrgIds.push(org.id);
    orgId = org.id;
    orgSlug = org.slug;

    await prisma.user.update({
      where: { id: user.id },
      data: { activeOrganizationId: org.id },
    });

    const session = await issueMobileSession({
      userId: user.id,
      organizationId: org.id,
      deviceName: "phase9l-vitest",
      platform: "vitest",
    });
    ownerToken = session.accessToken;

    const customer = await prisma.customer.create({
      data: {
        organizationId: org.id,
        name: "Ananya Verma",
        email: `ananya-${stamp}@college.edu`,
        taxId: "07ABCDE1234F1Z5",
      },
    });
    customerId = customer.id;

    const paypalConn = await prisma.providerConnection.create({
      data: {
        organizationId: org.id,
        provider: "PAYPAL",
        mode: "TEST",
        displayName: "PayPal Tuition",
        connectionStatus: "CONNECTED",
        capabilities: getDefaultCapabilities("paypal") as object,
        webhookSecretEncrypted: encryptString("pp_wh_secret_9l"),
        encryptedCredentials: encryptJson({
          apiKeyId: "pp_client_9l",
          apiSecret: "pp_secret_9l",
        }),
      },
    });
    paypalConnId = paypalConn.id;

    payLinkShortCode = generateShortCode();
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: org.id,
        customerId: customer.id,
        providerConnectionId: paypalConn.id,
        title: "Hostel Tuition Semester 1",
        shortCode: payLinkShortCode,
        amountMinor: 100_000,
        currency: "USD",
        allowPartial: false,
        status: "ACTIVE",
        provider: "paypal",
        isSimulated: false,
      },
    });

    const inv = await prisma.invoice.create({
      data: {
        organizationId: org.id,
        customerId: customer.id,
        paymentLinkId: link.id,
        invoiceNumber: `INV-9L-${stamp}`,
        currency: "USD",
        subtotalMinor: 84_746,
        taxMinor: 15_254,
        amountMinor: 100_000,
        invoiceStatus: "ISSUED",
        items: {
          create: {
            organizationId: org.id,
            description: "Semester Fee",
            quantityMilli: 1000,
            unitPriceMinor: 84_746,
            taxRateBps: 1800,
            taxMinor: 15_254,
            lineTotalMinor: 100_000,
          },
        },
      },
    });
    linkedInvoiceId = inv.id;

    const ben = await prisma.beneficiary.create({
      data: {
        organizationId: org.id,
        name: "Campus Vendor Ltd",
        accountType: "BANK_ACCOUNT",
        accountMask: "XXXX4321",
        ifscCode: "ICIC0000011",
        bankName: "ICICI Bank",
      },
    });
    beneficiaryId = ben.id;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  afterAll(async () => {
    await prisma.verificationToken.deleteMany({
      where: { email: { in: createdEmails } },
    });
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    for (const id of createdUserIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  });

  it("enables 2FA via TOTP, consumes single-use recovery code, and disables cleanly", async () => {
    const startRes = await postTwoFactor(
      jsonReq("http://localhost:3000/api/v1/auth/2fa", "POST", { action: "start_setup" }, ownerToken)
    );
    expect(startRes.status).toBe(200);
    const startJson = await startRes.json();
    expect(startJson.secret).toBeTruthy();

    const code = generateTotpCode(startJson.secret, Date.now());
    const confirmRes = await postTwoFactor(
      jsonReq(
        "http://localhost:3000/api/v1/auth/2fa",
        "POST",
        { action: "confirm_setup", code },
        ownerToken
      )
    );
    expect(confirmRes.status).toBe(200);
    const confirmJson = await confirmRes.json();
    expect(confirmJson.enabled).toBe(true);
    expect(confirmJson.recoveryCodes).toHaveLength(8);

    const statusRes = await getTwoFactor(
      jsonReq("http://localhost:3000/api/v1/auth/2fa", "GET", undefined, ownerToken)
    );
    expect((await statusRes.json()).twoFactor.enabled).toBe(true);

    // Recovery code works once, then rejects reuse
    const firstRecovery = confirmJson.recoveryCodes[0] as string;
    const recCheck1 = await verifyUserTwoFactorChallenge({
      email: ownerEmail,
      code: firstRecovery,
    });
    expect(recCheck1.verified).toBe(true);
    expect(recCheck1.usedRecoveryCode).toBe(true);

    const recCheck2 = await verifyUserTwoFactorChallenge({
      email: ownerEmail,
      code: firstRecovery,
    });
    expect(recCheck2.verified).toBe(false);

    // Disable with second recovery code
    const delRes = await deleteTwoFactor(
      jsonReq(
        "http://localhost:3000/api/v1/auth/2fa",
        "DELETE",
        { code: confirmJson.recoveryCodes[1] },
        ownerToken
      )
    );
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).disabled).toBe(true);
  });

  it("resolves custom domain branding and portal request without explicit slug", async () => {
    const customDomain = `fees-${orgSlug.split("-").pop()}.college.edu`;
    const brandRes = await resolveBranding(
      new NextRequest("http://localhost:3000/api/branding/resolve", {
        headers: { "x-nyx-custom-domain": customDomain },
      })
    );
    expect(brandRes.status).toBe(200);
    const brandJson = await brandRes.json();
    expect(brandJson.resolved.slug).toBe(orgSlug);
    expect(brandJson.resolved.branding.brandDisplayName).toBe("Phase9L Engineering Fees");
    expect(brandJson.resolved.branding.primaryColorHex).toBe("#1E40AF");

    const reqRes = await requestPortalLink(
      jsonReq(
        "http://localhost:3000/api/portal/request-link",
        "POST",
        { email: `ananya-${orgSlug.split("-").pop()}@college.edu` },
        undefined,
        { "x-nyx-custom-domain": customDomain }
      )
    );
    expect(reqRes.status).toBe(200);
    expect((await reqRes.json()).ok).toBe(true);
  });

  it("completes PayPal order creation, atomic capture settlement, and deduplicated webhook", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/v1/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "pp_tok_test" }), { status: 200 });
      }
      if (u.endsWith("/v2/checkout/orders")) {
        return new Response(
          JSON.stringify({
            id: "PP_ORDER_9L_1",
            status: "CREATED",
            links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=PP_ORDER_9L_1" }],
          }),
          { status: 201 }
        );
      }
      if (u.endsWith("/v2/checkout/orders/PP_ORDER_9L_1")) {
        return new Response(
          JSON.stringify({
            id: "PP_ORDER_9L_1",
            status: "APPROVED",
            purchase_units: [{ amount: { currency_code: "USD", value: "1000.00" } }],
          }),
          { status: 200 }
        );
      }
      if (u.endsWith("/v2/checkout/orders/PP_ORDER_9L_1/capture")) {
        return new Response(
          JSON.stringify({
            id: "PP_ORDER_9L_1",
            status: "COMPLETED",
            purchase_units: [
              {
                payments: {
                  captures: [
                    {
                      id: "PP_CAP_9L_1",
                      status: "COMPLETED",
                      amount: { currency_code: "USD", value: "1000.00" },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const orderRes = await createPayPalOrder(
      jsonReq(`http://localhost:3000/api/pay/${payLinkShortCode}/paypal-order`, "POST", {}),
      { params: Promise.resolve({ shortCode: payLinkShortCode }) }
    );
    expect(orderRes.status).toBe(200);
    const orderJson = await orderRes.json();
    expect(orderJson.paypalOrderId).toBe("PP_ORDER_9L_1");

    const verifyRes = await verifyPayPalOrder(
      jsonReq(`http://localhost:3000/api/pay/${payLinkShortCode}/paypal-verify`, "POST", {
        paypalOrderId: "PP_ORDER_9L_1",
      }),
      { params: Promise.resolve({ shortCode: payLinkShortCode }) }
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = await verifyRes.json();
    expect(verifyJson.verified).toBe(true);
    expect(verifyJson.paymentLink.status).toBe("PAID");

    const invAfter = await prisma.invoice.findUnique({ where: { id: linkedInvoiceId } });
    expect(invAfter?.invoiceStatus).toBe("PAID");
    expect(invAfter?.amountPaidMinor).toBe(100_000);

    // Webhook signature & duplicate suppression
    const whBody = JSON.stringify({
      id: "WH_EVT_PP_9L_1",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: "PP_CAP_9L_2",
        amount: { currency_code: "USD", value: "250.00" },
      },
    });
    const whSig = crypto.createHmac("sha256", "pp_wh_secret_9l").update(whBody, "utf8").digest("hex");

    const badSigRes = await paypalWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/paypal/${paypalConnId}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-nyx-paypal-signature": "bad" },
        body: whBody,
      }),
      { params: Promise.resolve({ connectionId: paypalConnId }) }
    );
    expect(badSigRes.status).toBe(401);

    const whRes1 = await paypalWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/paypal/${paypalConnId}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-nyx-paypal-signature": whSig },
        body: whBody,
      }),
      { params: Promise.resolve({ connectionId: paypalConnId }) }
    );
    expect(whRes1.status).toBe(200);

    const whRes2 = await paypalWebhook(
      new NextRequest(`http://localhost:3000/api/webhooks/paypal/${paypalConnId}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-nyx-paypal-signature": whSig },
        body: whBody,
      }),
      { params: Promise.resolve({ connectionId: paypalConnId }) }
    );
    expect((await whRes2.json()).duplicate).toBe(true);
  });

  it("executes live payout route, calculates 1% commission summary, and exports GST register CSV", async () => {
    const prevStripeKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_payout_9l";
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ id: "po_live_9l_1", status: "paid" }), { status: 200 })
    ) as unknown as typeof fetch;

    try {
      const payoutRes = await createPayout(
        jsonReq(
          "http://localhost:3000/api/v1/payouts",
          "POST",
          {
            beneficiaryId,
            amountMinor: 25_000,
            currency: "USD",
            executionRail: "STRIPE",
          },
          ownerToken
        )
      );
      expect(payoutRes.status).toBe(201);
      const payoutJson = await payoutRes.json();
      expect(payoutJson.payout.isSimulated).toBe(false);
      expect(payoutJson.payout.utr).toBe("po_live_9l_1");
    } finally {
      process.env.STRIPE_SECRET_KEY = prevStripeKey;
    }

    await prisma.externalTransaction.create({
      data: {
        organizationId: orgId,
        provider: "stripe",
        sourceType: "WEBHOOK",
        externalTransactionId: `pi_live_9l_${Date.now()}`,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 500_000,
        feeMinor: 10_000,
        taxMinor: 0,
        netAmountMinor: 490_000,
        currency: "USD",
        currencyDecimals: 2,
        status: "SUCCESSFUL",
        transactionDate: new Date(),
        isSimulated: false,
      },
    });

    const billingRes = await getBillingSubscription(
      jsonReq("http://localhost:3000/api/v1/billing/subscription", "GET", undefined, ownerToken)
    );
    expect(billingRes.status).toBe(200);
    const billingJson = await billingRes.json();
    expect(billingJson.platformFeeSummary.feeRateBps).toBe(100);
    expect(billingJson.platformFeeSummary.allTimeGrossMinor).toBe(500_000);
    expect(billingJson.platformFeeSummary.allTimeCommissionMinor).toBe(5_000);

    const gstRes = await exportReport(
      jsonReq(
        "http://localhost:3000/api/v1/reports/export?type=accounting_gst_summary&range=all",
        "GET",
        undefined,
        ownerToken
      )
    );
    expect(gstRes.status).toBe(200);
    const csvText = await gstRes.text();
    expect(csvText).toContain("Ledger Entry Type");
    expect(csvText).toContain("07ABCDE1234F1Z5");
    expect(csvText).toContain("152.54");
    void orgId;
    void customerId;
  });
});
