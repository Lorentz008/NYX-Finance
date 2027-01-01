import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson, encryptString } from "@/lib/security/encryption";
import { computeCoutureRunwayReport } from "@/lib/finance/couture-runway";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";
import { POST as checkPromoAndRto } from "@/app/api/pay/[shortCode]/promo-rto/route";
import { POST as createPayout } from "@/app/api/v1/payouts/route";
import { POST as razorpayTenantWebhook } from "@/app/api/webhooks/razorpay/[connectionId]/route";

function jsonReq(url: string, method: string, body?: unknown, token?: string) {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Phase 9R — Smart Collect VA Webhook, Promos, RTO Risk, Failover Router & TDS Payouts (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let orgId = "";
  let founderToken = "";
  let rzpConnectionId = "";
  const webhookSecret = "whsec_nyx_smart_collect_test_9r";
  let shortCode = "";
  let beneficiaryId = "";
  let riskyEmail = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxRazor!9r", 10);

    const user = await prisma.user.create({
      data: {
        name: "Brand Controller",
        email: `ctrl-9r-${stamp}@nyxtest.dev`,
        passwordHash: pw,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    riskyEmail = `risky-buyer-${stamp}@nyxtest.dev`;

    const org = await prisma.organization.create({
      data: {
        name: "Maison 9R Couture",
        slug: `maison-9r-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        address: {
          receivingProfile: {
            upiEnabled: true,
            upiVpa: "maison9r@icici",
            upiPayeeName: "Maison 9R Couture",
            bankTransferEnabled: true,
            bankName: "HDFC Bank",
            accountHolderName: "Maison 9R Pvt Ltd",
            accountNumber: "50200044556677",
            ifscOrRoutingCode: "HDFC0000123",
            bankCurrency: "INR",
          },
          promoRules: [
            {
              code: "UPI2",
              discountBps: 200, // 2% prepaid incentive
              maxDiscountMinor: 200_000, // capped at INR 2,000
              minOrderMinor: 100_000,
              prepaidOnly: true,
              active: true,
            },
          ],
        },
        members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
      },
    });
    orgId = org.id;
    createdOrgIds.push(org.id);

    const session = await issueMobileSession({
      userId: user.id,
      organizationId: orgId,
      deviceName: "Vitest",
      platform: "ios",
    });
    founderToken = session.accessToken;

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "RAZORPAY",
        displayName: "Razorpay Smart Collect Live",
        mode: "LIVE",
        connectionStatus: "CONNECTED",
        capabilities: { checkout: true, qr: true, virtualAccounts: true, webhooks: true },
        encryptedCredentials: encryptJson({
          apiKeyId: "rzp_live_testkey",
          apiKeySecret: "rzp_live_secret",
        }),
        webhookSecretEncrypted: encryptString(webhookSecret),
      },
    });
    rzpConnectionId = conn.id;

    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Repeat Risk Buyer",
        email: riskyEmail,
        phone: "+919820012345",
      },
    });

    // Seed 3 failed Razorpay attempts in last 24h on that customer -> triggers failover advisory + high RTO risk
    const now = new Date();
    await prisma.externalTransaction.createMany({
      data: [1, 2, 3].map((idx) => ({
        organizationId: orgId,
        providerConnectionId: rzpConnectionId,
        customerId: customer.id,
        provider: "razorpay",
        externalTransactionId: `pay_fail_9r_${idx}_${stamp}`,
        transactionType: "PAYMENT",
        paymentMethod: "CARD",
        grossAmountMinor: 2_500_000,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: 0,
        currency: "INR",
        status: "FAILED",
        transactionDate: now,
      })),
    });

    shortCode = `va9r_${stamp}`;
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        providerConnectionId: rzpConnectionId,
        shortCode,
        provider: "razorpay",
        title: "Bridal Trousseau Wire Order",
        amountMinor: 15_000_000, // INR 1,50,000
        currency: "INR",
        allowPartial: true,
        status: "ACTIVE",
        isSimulated: false,
      },
    });

    await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        paymentLinkId: link.id,
        invoiceNumber: `INV-9R-${stamp.toUpperCase()}`,
        subtotalMinor: 12_711_864,
        taxMinor: 2_288_136,
        amountMinor: 15_000_000,
        amountPaidMinor: 0,
        currency: "INR",
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        isSimulated: false,
      },
    });

    const ben = await prisma.beneficiary.create({
      data: {
        organizationId: orgId,
        name: "Master Zardozi Karigar",
        accountType: "BANK_ACCOUNT",
        accountMask: "XXXX6789",
        ifscCode: "HDFC0001234",
        bankName: "HDFC Bank",
      },
    });
    beneficiaryId = ben.id;
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("surfaces degraded gateway failover advisory & validates merchant promo + RTO risk cleanly", async () => {
    const payRes = await getPublicPayLink(
      new NextRequest(`http://localhost/api/pay/${shortCode}`),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(payRes.status).toBe(200);
    const payJson = await payRes.json();
    expect(payJson.paymentLink.hasActivePromos).toBe(true);
    expect(payJson.paymentLink.railAdvisory.hasDegradedGateway).toBe(true);
    expect(payJson.paymentLink.railAdvisory.recommendedFallback).toBe("DIRECT_BANK_UPI");

    // Valid prepaid promo + repeat-RTO customer check
    const checkRes = await checkPromoAndRto(
      jsonReq(`http://localhost/api/pay/${shortCode}/promo-rto`, "POST", {
        promoCode: "UPI2",
        buyerEmail: riskyEmail,
        isPrepaid: true,
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(checkRes.status).toBe(200);
    const checkJson = await checkRes.json();
    expect(checkJson.promo.valid).toBe(true);
    expect(checkJson.promo.discountMinor).toBe(200_000); // 2% of 1.5L = 3,000 capped at 2,000 (200,000 paise)
    expect(checkJson.promo.finalAmountMinor).toBe(14_800_000);
    expect(checkJson.rtoRisk.riskTier).toBe("HIGH");
    expect(checkJson.rtoRisk.recommendedMode).toBe("PREPAID_ONLY");

    // Unconfigured / bogus promo code must NOT grant discount
    const badPromoRes = await checkPromoAndRto(
      jsonReq(`http://localhost/api/pay/${shortCode}/promo-rto`, "POST", {
        promoCode: "FREE99",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(badPromoRes.status).toBe(200);
    const badPromoJson = await badPromoRes.json();
    expect(badPromoJson.promo.valid).toBe(false);
    expect(badPromoJson.promo.discountMinor).toBe(0);
  });

  it("auto-settles PaymentLink and Invoice via signed Razorpay virtual_account.credited webhook", async () => {
    const payload = {
      event: "virtual_account.credited",
      payload: {
        virtual_account: {
          entity: {
            id: "va_9r_test_001",
            status: "active",
            notes: { nyx_short_code: shortCode },
          },
        },
        payment: {
          entity: {
            id: `pay_va_9r_${Date.now().toString(36)}`,
            amount: 15_000_000,
            fee: 0,
            tax: 0,
            currency: "INR",
            status: "captured",
            method: "bank_transfer",
            created_at: Math.floor(Date.now() / 1000),
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const sig = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");

    const whRes = await razorpayTenantWebhook(
      new NextRequest(`http://localhost/api/webhooks/razorpay/${rzpConnectionId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": sig,
          "x-razorpay-event-id": `evt_va_9r_${Date.now().toString(36)}`,
        },
        body: rawBody,
      }),
      { params: Promise.resolve({ connectionId: rzpConnectionId }) }
    );
    expect(whRes.status).toBe(200);
    const whJson = await whRes.json();
    expect(whJson.received).toBe(true);

    const updatedLink = await prisma.paymentLink.findUniqueOrThrow({ where: { shortCode } });
    expect(updatedLink.amountPaidMinor).toBe(15_000_000);
    expect(updatedLink.status).toBe("PAID");

    const updatedInv = await prisma.invoice.findFirstOrThrow({
      where: { organizationId: orgId, paymentLinkId: updatedLink.id },
    });
    expect(updatedInv.amountPaidMinor).toBe(15_000_000);
    expect(updatedInv.invoiceStatus).toBe("PAID");

    // Verify Working Capital Credit Capacity reflects settled prepaid inflows
    const report = await computeCoutureRunwayReport({ organizationId: orgId, currency: "INR" });
    expect(report.eligibleWorkingCapitalMinor).toBe(3_000_000); // 20% of INR 1,50,000 = INR 30,000
  });

  it("computes statutory Indian TDS withholding (194J 10%) cleanly on vendor payouts", async () => {
    const res = await createPayout(
      jsonReq(
        "http://localhost/api/v1/payouts",
        "POST",
        {
          beneficiaryId,
          amountMinor: 5_000_000, // INR 50,000 gross
          currency: "INR",
          mode: "IMPS",
          purpose: "Bridal Zardozi Embroidery",
          tdsSection: "194J_10",
          executionRail: "SANDBOX",
        },
        founderToken
      )
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.tdsBreakdown.grossAmountMinor).toBe(5_000_000);
    expect(json.tdsBreakdown.tdsWithheldMinor).toBe(500_000); // 10% INR 5,000 withheld
    expect(json.tdsBreakdown.netDisbursementMinor).toBe(4_500_000); // INR 45,000 disbursed
    expect(json.payout.amountMinor).toBe(4_500_000);
  });
});
