import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  buildUpiPaymentUri,
  extractReceivingProfileFromAddress,
  maskBankAccountNumber,
  receivingProfileSchema,
} from "@/lib/payments/upi-and-bank";
import {
  GET as getReceivingAccounts,
  PUT as putReceivingAccounts,
} from "@/app/api/v1/receiving-accounts/route";
import { PUT as putOnboarding } from "@/app/api/v1/onboarding/route";
import { POST as createQrCode } from "@/app/api/v1/qr-codes/route";
import { POST as recordQrPayment } from "@/app/api/v1/qr-codes/[id]/record-payment/route";
import { POST as createPaymentLink } from "@/app/api/v1/payment-links/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";
import { POST as submitPublicUtr } from "@/app/api/pay/[shortCode]/submit-utr/route";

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

describe("Phase 9G — Direct Bank & Real UPI QR Unit Validation", () => {
  it("builds official NPCI upi://pay deep links for fixed and open-amount QRs", () => {
    const fixedUri = buildUpiPaymentUri({
      upiVpa: "nyxmerchant@okhdfcbank",
      payeeName: "NYX Foods Pvt Ltd",
      amountMinor: 125050,
      currency: "INR",
      transactionRef: "QR_REF#2026!",
      transactionNote: "Invoice #INV-99",
    });
    expect(fixedUri.startsWith("upi://pay?")).toBe(true);
    const parsedFixed = new URL(fixedUri);
    expect(parsedFixed.searchParams.get("pa")).toBe("nyxmerchant@okhdfcbank");
    expect(parsedFixed.searchParams.get("pn")).toBe("NYX Foods Pvt Ltd");
    expect(parsedFixed.searchParams.get("cu")).toBe("INR");
    expect(parsedFixed.searchParams.get("am")).toBe("1250.50");
    expect(parsedFixed.searchParams.get("tr")).toBe("QR_REF2026");
    expect(parsedFixed.searchParams.get("tn")).toBe("Invoice #INV-99");

    const openUri = buildUpiPaymentUri({
      upiVpa: "nyxmerchant@ybl",
      payeeName: "NYX Store",
      currency: "INR",
      amountMinor: null,
    });
    const parsedOpen = new URL(openUri);
    expect(parsedOpen.searchParams.get("am")).toBeNull();
    expect(parsedOpen.searchParams.get("cu")).toBe("INR");
  });

  it("rejects non-INR currencies and invalid UPI VPAs", () => {
    expect(() =>
      buildUpiPaymentUri({
        upiVpa: "not-a-valid-vpa",
        payeeName: "Merchant",
        currency: "INR",
      })
    ).toThrow(/Invalid UPI VPA/i);

    expect(() =>
      buildUpiPaymentUri({
        upiVpa: "merchant@okicici",
        payeeName: "Merchant",
        currency: "USD",
      })
    ).toThrow(/only support INR/i);
  });

  it("validates receivingProfileSchema rules and masks bank account numbers", () => {
    expect(() =>
      receivingProfileSchema.parse({
        upiEnabled: true,
        upiVpa: "invalid_vpa_missing_at",
        upiPayeeName: "Merchant",
      })
    ).toThrow();

    expect(() =>
      receivingProfileSchema.parse({
        bankTransferEnabled: true,
        bankName: "HDFC Bank",
        accountHolderName: "Acme Ltd",
        accountNumber: "",
        iban: "",
      })
    ).toThrow();

    const valid = receivingProfileSchema.parse({
      upiEnabled: true,
      upiVpa: "acme.pay@okaxis",
      upiPayeeName: "Acme India",
      bankTransferEnabled: true,
      bankName: "HDFC Bank",
      accountHolderName: "Acme India Pvt Ltd",
      accountNumber: "50200012349876",
      ifscOrRoutingCode: "HDFC0001234",
      bankCurrency: "INR",
    });
    expect(valid.upiEnabled).toBe(true);
    expect(maskBankAccountNumber("50200012349876")).toBe("••••9876");
    expect(maskBankAccountNumber("1234")).toBe("••••");
    expect(maskBankAccountNumber(null)).toBeNull();
  });
});

describe("Phase 9G — Direct Bank & Real UPI QR PostgreSQL Integration", () => {
  let orgId = "";
  let userId = "";
  let ownerToken = "";

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Phase9GPass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p9g-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9G Merchant",
        passwordHash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9G Direct Collect Co",
        slug: `p9g-org-${Date.now()}`,
        country: "IN",
        currency: "INR",
        timezone: "Asia/Kolkata",
        mode: "LIVE",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.create({
      data: {
        organizationId: orgId,
        userId,
        role: "OWNER",
        status: "ACTIVE",
      },
    });

    ownerToken = (
      await issueMobileSession({
        userId,
        organizationId: orgId,
        deviceName: "Vitest9G",
        platform: "ios",
      })
    ).accessToken;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("saves receiving UPI + Bank profile and preserves it when updating onboarding settings", async () => {
    const putRes = await putReceivingAccounts(
      jsonReq(
        "http://localhost/api/v1/receiving-accounts",
        "PUT",
        {
          upiEnabled: true,
          upiVpa: "nyxbiz@okhdfcbank",
          upiPayeeName: "NYX Direct Collect",
          bankTransferEnabled: true,
          bankName: "HDFC Bank",
          accountHolderName: "NYX Direct Collect Pvt Ltd",
          accountNumber: "50200088991122",
          ifscOrRoutingCode: "hdfc0000456",
          bankCurrency: "INR",
          instructions: "Mention invoice number in remarks.",
        },
        ownerToken
      )
    );
    expect(putRes.status).toBe(200);
    const putData = await putRes.json();
    expect(putData.upiReady).toBe(true);
    expect(putData.bankReady).toBe(true);
    expect(putData.profile.ifscOrRoutingCode).toBe("HDFC0000456");

    // Update onboarding settings and verify receivingProfile is preserved inside Organization.address
    const onboardRes = await putOnboarding(
      jsonReq(
        "http://localhost/api/v1/onboarding",
        "PUT",
        {
          name: "Phase 9G Direct Collect Co",
          businessStructure: "PRIVATE_COMPANY",
          country: "IN",
          currency: "INR",
          timezone: "Asia/Kolkata",
          address: {
            city: "Bengaluru",
            state: "KA",
            postalCode: "560001",
          },
        },
        ownerToken
      )
    );
    expect(onboardRes.status).toBe(200);

    const getRes = await getReceivingAccounts(
      jsonReq("http://localhost/api/v1/receiving-accounts", "GET", undefined, ownerToken)
    );
    expect(getRes.status).toBe(200);
    const getData = await getRes.json();
    expect(getData.upiReady).toBe(true);
    expect(getData.profile.upiVpa).toBe("nyxbiz@okhdfcbank");
    expect(getData.profile.accountNumber).toBe("50200088991122");

    const freshOrg = await prisma.organization.findUnique({ where: { id: orgId } });
    expect((freshOrg?.address as Record<string, unknown>)?.city).toBe("Bengaluru");
    expect(extractReceivingProfileFromAddress(freshOrg?.address).upiVpa).toBe("nyxbiz@okhdfcbank");
  });

  it("generates a real NPCI UPI QR in LIVE mode, blocks USD, and records a merchant-verified UTR onto an invoice", async () => {
    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Karan Mehta",
        email: `karan-${Date.now()}@example.in`,
      },
    });
    const inv = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-9G-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        subtotalMinor: 50000,
        taxMinor: 0,
        discountMinor: 0,
        amountMinor: 50000,
        amountPaidMinor: 0,
        isSimulated: false,
      },
    });

    // Reject non-INR Direct UPI QR
    const badCurrencyRes = await createQrCode(
      jsonReq(
        "http://localhost/api/v1/qr-codes",
        "POST",
        {
          channel: "DIRECT_UPI",
          title: "Invalid USD UPI QR",
          qrType: "DYNAMIC",
          usageMode: "SINGLE_USE",
          amountMinor: 50000,
          currency: "USD",
        },
        ownerToken
      )
    );
    expect(badCurrencyRes.status).toBe(400);

    // Valid INR Direct UPI QR
    const qrRes = await createQrCode(
      jsonReq(
        "http://localhost/api/v1/qr-codes",
        "POST",
        {
          channel: "DIRECT_UPI",
          title: "Retainer Invoice QR",
          description: "Pay via any UPI app",
          qrType: "DYNAMIC",
          usageMode: "SINGLE_USE",
          amountMinor: 50000,
          currency: "INR",
          invoiceId: inv.id,
          customerId: cust.id,
        },
        ownerToken
      )
    );
    expect(qrRes.status).toBe(201);
    const qrData = await qrRes.json();
    expect(qrData.qrCode.provider).toBe("direct_upi");
    expect(qrData.qrCode.isSimulated).toBe(false);
    expect(qrData.qrCode.qrPayload.startsWith("upi://pay?")).toBe(true);
    const upiUrl = new URL(qrData.qrCode.qrPayload);
    expect(upiUrl.searchParams.get("pa")).toBe("nyxbiz@okhdfcbank");
    expect(upiUrl.searchParams.get("am")).toBe("500.00");

    // Merchant records verified bank UTR
    const utrRef = `UTR9G${Date.now()}`;
    const recRes = await recordQrPayment(
      jsonReq(
        `http://localhost/api/v1/qr-codes/${qrData.qrCode.id}/record-payment`,
        "POST",
        {
          utrReference: utrRef,
          amountMinor: 50000,
          paymentMethod: "UPI",
          payerName: "Karan Mehta",
        },
        ownerToken
      ),
      { params: Promise.resolve({ id: qrData.qrCode.id }) }
    );
    expect(recRes.status).toBe(201);
    const recData = await recRes.json();
    expect(recData.transaction.status).toBe("SUCCESSFUL");
    expect(recData.transaction.sourceType).toBe("MANUAL_UTR");
    expect(recData.transaction.isSimulated).toBe(false);
    expect(recData.qrStatus).toBe("PAID");

    const updatedInv = await prisma.invoice.findUnique({ where: { id: inv.id } });
    expect(updatedInv?.amountPaidMinor).toBe(50000);
    expect(updatedInv?.invoiceStatus).toBe("PAID");

    // Duplicate UTR prevention on another active QR
    const qr2Res = await createQrCode(
      jsonReq(
        "http://localhost/api/v1/qr-codes",
        "POST",
        {
          channel: "DIRECT_UPI",
          title: "Counter Static QR",
          qrType: "STATIC",
          usageMode: "MULTIPLE_USE",
          currency: "INR",
        },
        ownerToken
      )
    );
    expect(qr2Res.status).toBe(201);
    const qr2Data = await qr2Res.json();

    const dupRes = await recordQrPayment(
      jsonReq(
        `http://localhost/api/v1/qr-codes/${qr2Data.qrCode.id}/record-payment`,
        "POST",
        {
          utrReference: utrRef,
          amountMinor: 50000,
          paymentMethod: "UPI",
        },
        ownerToken
      ),
      { params: Promise.resolve({ id: qr2Data.qrCode.id }) }
    );
    expect(dupRes.status).toBe(409);
  });

  it("creates DIRECT_BANK_UPI payment link, exposes real UPI URI + bank details publicly, and records customer UTR as PENDING only", async () => {
    const linkRes = await createPaymentLink(
      jsonReq(
        "http://localhost/api/v1/payment-links",
        "POST",
        {
          title: "Annual SaaS Subscription",
          channel: "DIRECT_BANK_UPI",
          amountMinor: 199900,
          currency: "INR",
          allowPartial: false,
        },
        ownerToken
      )
    );
    expect(linkRes.status).toBe(201);
    const linkData = await linkRes.json();
    expect(linkData.paymentLink.provider).toBe("direct_bank_upi");
    expect(linkData.paymentLink.isSimulated).toBe(false);
    const shortCode: string = linkData.paymentLink.shortCode;

    // Public GET exposes UPI deep link + bank account transfer coordinates
    const pubGetRes = await getPublicPayLink(
      jsonReq(`http://localhost/api/pay/${shortCode}`, "GET"),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(pubGetRes.status).toBe(200);
    const pubData = await pubGetRes.json();
    expect(pubData.paymentLink.receivingChannels.upiVpa).toBe("nyxbiz@okhdfcbank");
    expect(pubData.paymentLink.receivingChannels.upiUri).toContain("upi://pay?");
    expect(pubData.paymentLink.receivingChannels.upiUri).toContain("am=1999.00");
    expect(pubData.paymentLink.receivingChannels.bankTransfer.bankName).toBe("HDFC Bank");
    expect(pubData.paymentLink.receivingChannels.bankTransfer.ifscOrRoutingCode).toBe("HDFC0000456");

    // Public customer submits UTR reference -> must remain PENDING until verified
    const custUtr = `CUSTUTR${Date.now()}`;
    const utrRes = await submitPublicUtr(
      jsonReq(`http://localhost/api/pay/${shortCode}/submit-utr`, "POST", {
        utrReference: custUtr,
        amountMinor: 199900,
        method: "UPI",
        payerName: "Aarav Sharma",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(utrRes.status).toBe(201);
    const utrData = await utrRes.json();
    expect(utrData.transaction.status).toBe("PENDING");

    // Verify link is NOT falsely marked PAID and notification was emitted
    const freshLink = await prisma.paymentLink.findUnique({ where: { shortCode } });
    expect(freshLink?.status).toBe("ACTIVE");
    expect(freshLink?.amountPaidMinor).toBe(0);

    const notif = await prisma.notification.findFirst({
      where: { organizationId: orgId, eventType: "payment.utr_submitted" },
    });
    expect(notif?.message).toContain(custUtr);

    // Duplicate UTR blocked with 409
    const dupUtrRes = await submitPublicUtr(
      jsonReq(`http://localhost/api/pay/${shortCode}/submit-utr`, "POST", {
        utrReference: custUtr,
        amountMinor: 199900,
        method: "UPI",
      }),
      { params: Promise.resolve({ shortCode }) }
    );
    expect(dupUtrRes.status).toBe(409);
  });
});
