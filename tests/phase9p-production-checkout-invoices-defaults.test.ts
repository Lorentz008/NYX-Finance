import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson } from "@/lib/security/encryption";
import { POST as createInvoice } from "@/app/api/v1/invoices/route";
import { POST as createCheckout } from "@/app/api/v1/checkout/route";
import { POST as simulatePublicPay } from "@/app/api/pay/[shortCode]/route";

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

describe("Phase 9P — Production Invoice Links, Direct Bank/UPI Checkout & Live Simulation Guard (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let tokenDirectOrg = "";
  let tokenPspOrg = "";
  let directOrgId = "";
  let pspOrgId = "";
  let directCustId = "";
  let pspCustId = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxLive!9p", 10);

    const user = await prisma.user.create({
      data: {
        name: "Brand Founder",
        email: `founder-9p-${stamp}@nyxtest.dev`,
        passwordHash: pw,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const [orgDirect, orgPsp] = await Promise.all([
      prisma.organization.create({
        data: {
          name: "Couture UPI Brand",
          slug: `couture-upi-${stamp}`,
          country: "IN",
          currency: "INR",
          mode: "LIVE",
          address: {
            receivingProfile: {
              upiEnabled: true,
              upiVpa: "atelier@icici",
              upiPayeeName: "Couture UPI Brand",
              bankTransferEnabled: true,
              bankName: "HDFC Bank",
              accountHolderName: "Couture UPI Brand Pvt Ltd",
              accountNumber: "50200011223344",
              ifscOrRoutingCode: "HDFC0001234",
              bankCurrency: "INR",
            },
          },
          members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
        },
      }),
      prisma.organization.create({
        data: {
          name: "Global Stripe Brand",
          slug: `global-stripe-${stamp}`,
          country: "US",
          currency: "USD",
          mode: "LIVE",
          members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
        },
      }),
    ]);
    createdOrgIds.push(orgDirect.id, orgPsp.id);
    directOrgId = orgDirect.id;
    pspOrgId = orgPsp.id;

    await prisma.providerConnection.create({
      data: {
        organizationId: pspOrgId,
        provider: "STRIPE",
        displayName: "Stripe US Live",
        mode: "LIVE",
        connectionStatus: "CONNECTED",
        capabilities: { checkout: true, links: true, webhooks: true },
        encryptedCredentials: encryptJson({
          apiKeyId: "pk_test_123456",
          apiKeySecret: "sk_test_123456",
        }),
      },
    });

    const [cDirect, cPsp] = await Promise.all([
      prisma.customer.create({
        data: {
          organizationId: directOrgId,
          name: "Meera Bride",
          email: `meera-${stamp}@nyxtest.dev`,
        },
      }),
      prisma.customer.create({
        data: {
          organizationId: pspOrgId,
          name: "Claire Buyer",
          email: `claire-${stamp}@nyxtest.dev`,
        },
      }),
    ]);
    directCustId = cDirect.id;
    pspCustId = cPsp.id;

    const [sDirect, sPsp] = await Promise.all([
      issueMobileSession({
        userId: user.id,
        organizationId: directOrgId,
        deviceName: "Vitest",
        platform: "ios",
      }),
      issueMobileSession({
        userId: user.id,
        organizationId: pspOrgId,
        deviceName: "Vitest",
        platform: "ios",
      }),
    ]);
    tokenDirectOrg = sDirect.accessToken;
    tokenPspOrg = sPsp.accessToken;
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("auto-attaches direct_bank_upi PaymentLink on invoices and blocks fake simulation POSTs", async () => {
    const invRes = await createInvoice(
      jsonReq(
        "http://localhost/api/v1/invoices",
        "POST",
        {
          customerId: directCustId,
          currency: "INR",
          issueImmediately: true,
          attachPaymentLink: true,
          items: [
            {
              description: "Bespoke Lehenga",
              quantityMilli: 1000,
              unitPriceMinor: 150_000_00,
              taxRateBps: 1800,
            },
          ],
        },
        tokenDirectOrg
      )
    );
    expect(invRes.status).toBe(201);
    const invJson = await invRes.json();
    expect(invJson.invoice.paymentLinkId).toBeTruthy();

    const attachedLink = await prisma.paymentLink.findUniqueOrThrow({
      where: { id: invJson.invoice.paymentLinkId },
    });
    expect(attachedLink.provider).toBe("direct_bank_upi");
    expect(attachedLink.isSimulated).toBe(false);

    // Reject simulation endpoint on non-simulated Direct Bank/UPI payment link
    const simRes = await simulatePublicPay(
      jsonReq(`http://localhost/api/pay/${attachedLink.shortCode}`, "POST", {
        method: "UPI",
        simulateOutcome: "captured",
      }),
      { params: Promise.resolve({ shortCode: attachedLink.shortCode }) }
    );
    expect(simRes.status).toBe(400);
    const simJson = await simRes.json();
    expect(simJson.error?.code).toBe("SIMULATION_DISABLED_ON_LIVE_LINK");
  });

  it("auto-attaches active Stripe ProviderConnection on invoices when no Direct Bank/UPI exists", async () => {
    const invRes = await createInvoice(
      jsonReq(
        "http://localhost/api/v1/invoices",
        "POST",
        {
          customerId: pspCustId,
          currency: "USD",
          issueImmediately: true,
          attachPaymentLink: true,
          items: [
            {
              description: "Trunk Show Gown",
              quantityMilli: 1000,
              unitPriceMinor: 2500_00,
              taxRateBps: 0,
            },
          ],
        },
        tokenPspOrg
      )
    );
    expect(invRes.status).toBe(201);
    const invJson = await invRes.json();
    const attachedLink = await prisma.paymentLink.findUniqueOrThrow({
      where: { id: invJson.invoice.paymentLinkId },
    });
    expect(attachedLink.provider).toBe("stripe");
    expect(attachedLink.providerConnectionId).toBeTruthy();
    expect(attachedLink.isSimulated).toBe(false);
  });

  it("supports LIVE hosted checkout creation via Direct Bank / UPI channel", async () => {
    const chkRes = await createCheckout(
      jsonReq(
        "http://localhost/api/v1/checkout",
        "POST",
        {
          amountMinor: 5000_00,
          currency: "INR",
          channel: "DIRECT_BANK_UPI",
          description: "Atelier Deposit",
        },
        tokenDirectOrg
      )
    );
    expect(chkRes.status).toBe(201);
    const chkJson = await chkRes.json();
    expect(chkJson.paymentRequest.provider).toBe("direct_bank_upi");
    expect(chkJson.paymentRequest.isSimulated).toBe(false);
    expect(chkJson.paymentRequest.checkoutUrl).toContain("/pay/");
  });
});
