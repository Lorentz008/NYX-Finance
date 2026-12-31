import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { encryptJson } from "@/lib/security/encryption";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import { generateShortCode } from "@/lib/crypto";
import {
  issueCustomerPortalToken,
  verifyCustomerPortalToken,
} from "@/lib/portal/portal-token";
import { PayPalCollectionAdapter } from "@/lib/integrations/paypal/adapter";
import { GET as getBranding, PUT as putBranding } from "@/app/api/v1/branding/route";
import {
  GET as getPortalLedger,
} from "@/app/api/portal/ledger/route";
import { GET as getPortalInvoicePdf } from "@/app/api/portal/invoices/[id]/pdf/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";
import { POST as submitPublicUtr } from "@/app/api/pay/[shortCode]/submit-utr/route";
import { PUT as putAutomation } from "@/app/api/v1/campus-fees/automation/route";
import { POST as runAutomationNow } from "@/app/api/v1/campus-fees/automation/run/route";
import {
  GET as getWhatsApp,
  POST as sendWhatsAppTest,
  PUT as putWhatsApp,
} from "@/app/api/v1/integrations/whatsapp/route";
import { PUT as putBankFeed } from "@/app/api/v1/integrations/bank-feed/route";
import { POST as bankFeedWebhook } from "@/app/api/webhooks/bank-feed/[orgSlug]/route";
import { PATCH as patchDispute } from "@/app/api/v1/disputes/[id]/route";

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

describe("Phase 9K — Portal Tokens & PayPal Unit Tests", () => {
  it("issues, verifies, and rejects tampered/expired customer portal tokens", () => {
    const token = issueCustomerPortalToken({
      organizationId: "org_1",
      customerId: "cust_1",
      email: "Student@College.Edu",
      ttlSeconds: 3600,
    });
    const decoded = verifyCustomerPortalToken(token);
    expect(decoded).toMatchObject({
      oid: "org_1",
      cid: "cust_1",
      em: "student@college.edu",
    });

    const tampered = `${token.slice(0, -4)}XXXX`;
    expect(verifyCustomerPortalToken(tampered)).toBeNull();

    const expired = issueCustomerPortalToken({
      organizationId: "org_1",
      customerId: "cust_1",
      email: "a@b.com",
      ttlSeconds: -10,
    });
    expect(verifyCustomerPortalToken(expired)).toBeNull();
  });

  it("supports PayPal OAuth2 order link creation, payment verification, and refund via adapter", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/v1/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "pp_tok_test" }), { status: 200 });
      }
      if (urlStr.endsWith("/v2/checkout/orders")) {
        return new Response(
          JSON.stringify({
            id: "PP_ORDER_9K",
            status: "CREATED",
            links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=PP_ORDER_9K" }],
          }),
          { status: 201 }
        );
      }
      if (urlStr.endsWith("/v2/checkout/orders/PP_ORDER_9K")) {
        return new Response(
          JSON.stringify({
            id: "PP_ORDER_9K",
            status: "COMPLETED",
            purchase_units: [{ amount: { currency_code: "USD", value: "49.50" } }],
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/refund")) {
        return new Response(JSON.stringify({ id: "PP_REF_9K", status: "COMPLETED" }), {
          status: 201,
        });
      }
      throw new Error(`Unexpected PayPal fetch URL: ${urlStr}`);
    }) as typeof fetch;

    try {
      const pp = new PayPalCollectionAdapter({
        clientId: "pp_client_id",
        clientSecret: "pp_client_secret",
        sandbox: true,
      });
      const link = await pp.createPaymentLink({
        title: "Annual Membership",
        amountMinor: 4950,
        currency: "USD",
      });
      expect(link.providerLinkId).toBe("PP_ORDER_9K");
      expect(link.providerUrl).toContain("PP_ORDER_9K");

      const ver = await pp.verifyPayment("PP_ORDER_9K");
      expect(ver.verified).toBe(true);
      expect(ver.record?.grossAmountMinor).toBe(4950);

      const ref = await pp.createRefund({
        providerPaymentId: "CAP_1",
        amountMinor: 4950,
        currency: "USD",
      });
      expect(ref.providerRefundId).toBe("PP_REF_9K");
      expect(ref.status).toBe("PROCESSED");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("Phase 9K — Portal, Whitelabel, WhatsApp, Automation, Bank Feed & Dispute Push (PostgreSQL)", () => {
  let orgId = "";
  let orgSlug = "";
  let userId = "";
  let ownerToken = "";
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const hash = await bcrypt.hash("Phase9KPass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p9k-owner-${Date.now()}@nyx.dev`,
        name: "Phase 9K Principal",
        passwordHash: hash,
      },
    });
    userId = user.id;

    orgSlug = `p9k-org-${Date.now()}`;
    const org = await prisma.organization.create({
      data: {
        name: "Phase 9K Autonomous Campus",
        slug: orgSlug,
        country: "IN",
        currency: "INR",
        timezone: "Asia/Kolkata",
        mode: "LIVE",
        planTier: "BUSINESS",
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
        deviceName: "Vitest9K",
        platform: "ios",
      })
    ).accessToken;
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

  it("saves Whitelabel branding, enforces customer isolation in /portal + PDF receipts, and brands /pay/[shortCode]", async () => {
    const putBrandRes = await putBranding(
      jsonReq(
        "http://localhost/api/v1/branding",
        "PUT",
        {
          enabled: true,
          brandDisplayName: "Delhi Tech Bursar",
          customDomain: "fees.delhitech.example",
          primaryColorHex: "#1E40AF",
          logoUrl: "https://delhitech.example/crest.png",
          fromEmail: "fees@delhitech.example",
          replyToEmail: "accounts@delhitech.example",
          receiptFooterNote: "Authorized Academic Fee Receipt",
        },
        ownerToken
      )
    );
    expect(putBrandRes.status).toBe(200);

    const getBrandRes = await getBranding(
      jsonReq("http://localhost/api/v1/branding", "GET", undefined, ownerToken)
    );
    expect(getBrandRes.status).toBe(200);
    expect((await getBrandRes.json()).config.brandDisplayName).toBe("Delhi Tech Bursar");

    const custA = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Student Alpha",
        email: `alpha-${Date.now()}@college.edu`,
        metadata: { rollNumber: "2027CS01", program: "B.Tech CS" },
      },
    });
    const custB = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Student Beta",
        email: `beta-${Date.now()}@college.edu`,
      },
    });

    const shortCodeA = generateShortCode("wl");
    const linkA = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: custA.id,
        shortCode: shortCodeA,
        provider: "direct_bank_upi",
        mode: "LIVE",
        title: "Sem 1 Fee",
        amountMinor: 120000,
        currency: "INR",
        isSimulated: false,
      },
    });
    const invA = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: custA.id,
        paymentLinkId: linkA.id,
        invoiceNumber: `INV-A-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        amountMinor: 120000,
        isSimulated: false,
      },
    });
    const invB = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: custB.id,
        invoiceNumber: `INV-B-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        currency: "INR",
        amountMinor: 90000,
        isSimulated: false,
      },
    });

    // Public checkout reflects custom whitelabel branding
    const payGetRes = await getPublicPayLink(
      jsonReq(`http://localhost/api/pay/${shortCodeA}`, "GET"),
      { params: Promise.resolve({ shortCode: shortCodeA }) }
    );
    expect(payGetRes.status).toBe(200);
    const payJson = await payGetRes.json();
    expect(payJson.paymentLink.branding.brandDisplayName).toBe("Delhi Tech Bursar");
    expect(payJson.paymentLink.branding.primaryColorHex).toBe("#1E40AF");
    expect(payJson.paymentLink.branding.receiptFooterNote).toBe("Authorized Academic Fee Receipt");

    // Portal token returns ONLY Student Alpha invoices (never Student Beta)
    const tokenA = issueCustomerPortalToken({
      organizationId: orgId,
      customerId: custA.id,
      email: custA.email,
    });
    const ledgerRes = await getPortalLedger(
      jsonReq(`http://localhost/api/portal/ledger?token=${encodeURIComponent(tokenA)}`, "GET")
    );
    expect(ledgerRes.status).toBe(200);
    const ledgerJson = await ledgerRes.json();
    expect(ledgerJson.organization.name).toBe("Delhi Tech Bursar");
    expect(ledgerJson.customer.rollNumber).toBe("2027CS01");
    expect(ledgerJson.invoices.map((i: { id: string }) => i.id)).toEqual([invA.id]);

    // PDF receipt download succeeds for Alpha and returns 404 for Beta
    const pdfARes = await getPortalInvoicePdf(
      jsonReq(
        `http://localhost/api/portal/invoices/${invA.id}/pdf?token=${encodeURIComponent(tokenA)}`,
        "GET"
      ),
      { params: Promise.resolve({ id: invA.id }) }
    );
    expect(pdfARes.status).toBe(200);
    expect(pdfARes.headers.get("content-type")).toBe("application/pdf");

    const pdfBRes = await getPortalInvoicePdf(
      jsonReq(
        `http://localhost/api/portal/invoices/${invB.id}/pdf?token=${encodeURIComponent(tokenA)}`,
        "GET"
      ),
      { params: Promise.resolve({ id: invB.id }) }
    );
    expect(pdfBRes.status).toBe(404);
  });

  it("accrues idempotent daily late fees and triggers WhatsApp + Bank Feed UTR webhook settlement", async () => {
    // Configure WhatsApp Cloud API (token stored encrypted, never returned)
    const waPutRes = await putWhatsApp(
      jsonReq(
        "http://localhost/api/v1/integrations/whatsapp",
        "PUT",
        {
          enabled: true,
          phoneNumberId: "1234567890",
          accessToken: "EAAG_phase9k_secret_token",
          defaultCountryCode: "91",
        },
        ownerToken
      )
    );
    expect(waPutRes.status).toBe(200);
    const waGetRes = await getWhatsApp(
      jsonReq("http://localhost/api/v1/integrations/whatsapp", "GET", undefined, ownerToken)
    );
    const waGetJson = await waGetRes.json();
    expect(waGetJson.config.enabled).toBe(true);
    expect(waGetJson.config.hasAccessToken).toBe(true);
    expect(JSON.stringify(waGetJson)).not.toContain("EAAG_phase9k");

    // Stub Graph API calls
    let waMessagesSent = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.includes("graph.facebook.com")) {
        waMessagesSent += 1;
        return new Response(JSON.stringify({ messages: [{ id: `wamid_${waMessagesSent}` }] }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    }) as typeof fetch;

    const testSendRes = await sendWhatsAppTest(
      jsonReq(
        "http://localhost/api/v1/integrations/whatsapp",
        "POST",
        { toPhone: "9876543210", message: "Test fee alert" },
        ownerToken
      )
    );
    expect(testSendRes.status).toBe(200);
    expect(waMessagesSent).toBe(1);

    // Configure automation rules (₹100/day late fine, cap ₹500) + create 3-day overdue invoice
    const autoPutRes = await putAutomation(
      jsonReq(
        "http://localhost/api/v1/campus-fees/automation",
        "PUT",
        {
          autoRemindEnabled: true,
          remindDaysBeforeDue: 3,
          remindOnOverdue: true,
          autoLateFeeEnabled: true,
          lateFeeDailyMinor: 10000,
          lateFeeCapMinor: 50000,
        },
        ownerToken
      )
    );
    expect(autoPutRes.status).toBe(200);

    const custOverdue = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Riya LatePayer",
        email: `riya-${Date.now()}@college.edu`,
        phone: "9899887766",
      },
    });
    const linkCode = generateShortCode("late");
    const linkOverdue = await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: custOverdue.id,
        shortCode: linkCode,
        provider: "direct_bank_upi",
        mode: "LIVE",
        title: "Hostel Quarter 2",
        amountMinor: 100000,
        currency: "INR",
        isSimulated: false,
      },
    });
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000 - 3_600_000);
    const invOverdue = await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: custOverdue.id,
        paymentLinkId: linkOverdue.id,
        invoiceNumber: `INV-LATE-${Date.now()}`,
        status: "ISSUED",
        invoiceStatus: "ISSUED",
        dueAt: threeDaysAgo,
        currency: "INR",
        subtotalMinor: 100000,
        amountMinor: 100000,
        isSimulated: false,
      },
    });

    const run1Res = await runAutomationNow(
      jsonReq("http://localhost/api/v1/campus-fees/automation/run", "POST", {}, ownerToken)
    );
    expect(run1Res.status).toBe(200);
    const run1Json = await run1Res.json();
    expect(run1Json.lateFeesAppliedCount).toBe(1);
    expect(run1Json.lateFeeTotalAddedMinor).toBe(30000);
    expect(run1Json.whatsappDeliveredCount).toBe(1);

    const afterFineInv = await prisma.invoice.findUnique({ where: { id: invOverdue.id } });
    expect(afterFineInv?.amountMinor).toBe(130000);
    expect(afterFineInv?.invoiceStatus).toBe("OVERDUE");

    const afterFineLink = await prisma.paymentLink.findUnique({ where: { id: linkOverdue.id } });
    expect(afterFineLink?.amountMinor).toBe(130000);

    // Same-day rerun applies ZERO duplicate late fees or duplicate reminders
    const run2Res = await runAutomationNow(
      jsonReq("http://localhost/api/v1/campus-fees/automation/run", "POST", {}, ownerToken)
    );
    const run2Json = await run2Res.json();
    expect(run2Json.lateFeesAppliedCount).toBe(0);
    expect(run2Json.remindersSentCount).toBe(0);

    // Enable Live Bank Feed Webhook -> submit customer UTR -> verify signed bank feed settles updated 130000 balance
    const bfRes = await putBankFeed(
      jsonReq(
        "http://localhost/api/v1/integrations/bank-feed",
        "PUT",
        { enabled: true, providerLabel: "HDFC AA Webhook" },
        ownerToken
      )
    );
    expect(bfRes.status).toBe(200);
    const bfSecret = (await bfRes.json()).signingSecretOnce as string;
    expect(bfSecret).toMatch(/^nyx_bk_/);

    const utrRef = `AAUTR${Date.now()}`;
    const utrSubmitRes = await submitPublicUtr(
      jsonReq(`http://localhost/api/pay/${linkCode}/submit-utr`, "POST", {
        utrReference: utrRef,
        amountMinor: 130000,
        method: "BANK_TRANSFER",
        payerName: "Riya LatePayer",
      }),
      { params: Promise.resolve({ shortCode: linkCode }) }
    );
    expect(utrSubmitRes.status).toBe(201);

    const bfPayload = JSON.stringify({
      eventId: `evt_bf_${Date.now()}`,
      reference: utrRef,
      amountMinor: 130000,
      currency: "INR",
      remark: `NEFT CREDIT ${utrRef}`,
    });

    // Reject bad signature
    const badBfRes = await bankFeedWebhook(
      new NextRequest(`http://localhost/api/webhooks/bank-feed/${orgSlug}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-nyx-bank-signature": "invalid_sig",
        },
        body: bfPayload,
      }),
      { params: Promise.resolve({ orgSlug }) }
    );
    expect(badBfRes.status).toBe(401);

    // Accept valid HMAC signature -> auto-settles invoice + link to PAID
    const bfSig = crypto
      .createHmac("sha256", bfSecret)
      .update(bfPayload, "utf8")
      .digest("hex");
    const okBfRes = await bankFeedWebhook(
      new NextRequest(`http://localhost/api/webhooks/bank-feed/${orgSlug}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-nyx-bank-signature": bfSig,
        },
        body: bfPayload,
      }),
      { params: Promise.resolve({ orgSlug }) }
    );
    expect(okBfRes.status).toBe(200);
    const okBfJson = await okBfRes.json();
    expect(okBfJson.matched).toBe(true);

    const settledInv = await prisma.invoice.findUnique({ where: { id: invOverdue.id } });
    expect(settledInv?.invoiceStatus).toBe("PAID");
    expect(settledInv?.amountPaidMinor).toBe(130000);
  });

  it("pushes live dispute evidence to connected Stripe/Razorpay Dispute API", async () => {
    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "STRIPE",
        displayName: "Stripe Disputes Test",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        capabilities: getDefaultCapabilities("stripe") as unknown as object,
        encryptedCredentials: encryptJson({ apiKeyId: "pk_test_d", apiSecret: "sk_test_d" }),
      },
    });
    const pay = await prisma.payment.create({
      data: {
        organizationId: orgId,
        amountMinor: 25000,
        currency: "USD",
        status: "CAPTURED",
        method: "CARD_CREDIT",
        provider: "stripe",
        isSimulated: true,
      },
    });
    const dispute = await prisma.dispute.create({
      data: {
        organizationId: orgId,
        paymentId: pay.id,
        amountMinor: 25000,
        currency: "USD",
        reasonCode: "fraudulent",
        reasonDescription: "Customer claims unrecognized charge",
        dueBy: new Date(Date.now() + 7 * 86_400_000),
      },
    });

    let pushedToStripe = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/v1/disputes/dp_live_9k")) {
        pushedToStripe = true;
        return new Response(JSON.stringify({ id: "dp_live_9k", status: "under_review" }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected dispute fetch URL: ${urlStr}`);
    }) as typeof fetch;

    const patchRes = await patchDispute(
      jsonReq(
        `http://localhost/api/v1/disputes/${dispute.id}`,
        "PATCH",
        {
          evidenceSummary: "Signed student enrollment + attendance log attached.",
          pushToProvider: true,
          providerConnectionId: conn.id,
          providerDisputeId: "dp_live_9k",
        },
        ownerToken
      ),
      { params: Promise.resolve({ id: dispute.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(pushedToStripe).toBe(true);
    expect(patchJson.dispute.status).toBe("EVIDENCE_SUBMITTED");
    expect(patchJson.providerSubmission.submitted).toBe(true);
  });
});
