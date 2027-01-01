import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  GET as getCourierConfig,
  PUT as putCourierConfig,
  POST as syncCourierNow,
} from "@/app/api/v1/integrations/courier/route";
import {
  GET as getMakerChecker,
  PUT as putMakerChecker,
} from "@/app/api/v1/payouts/maker-checker/route";
import { POST as createBeneficiary } from "@/app/api/v1/beneficiaries/route";
import { POST as createPayout } from "@/app/api/v1/payouts/route";
import { PATCH as patchPayout } from "@/app/api/v1/payouts/[id]/route";
import {
  GET as getPromos,
  POST as createPromo,
  DELETE as deletePromo,
} from "@/app/api/v1/promos/route";
import { GET as exportReport } from "@/app/api/v1/reports/export/route";
import { extractPromoRulesFromAddress } from "@/lib/payments/promo-and-rto";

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

describe("Phase 9U — Courier Sync, Maker-Checker Payouts, Promo Rules & GST CRN/HSN (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let orgId = "";
  let ownerToken = "";
  let financeToken = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxPhase9u!", 10);

    const [ownerUser, financeUser] = await Promise.all([
      prisma.user.create({
        data: {
          name: "Atelier Owner",
          email: `owner-9u-${stamp}@nyxtest.dev`,
          passwordHash: pw,
          emailVerified: new Date(),
        },
      }),
      prisma.user.create({
        data: {
          name: "Junior Finance",
          email: `finance-9u-${stamp}@nyxtest.dev`,
          passwordHash: pw,
          emailVerified: new Date(),
        },
      }),
    ]);
    createdUserIds.push(ownerUser.id, financeUser.id);

    const org = await prisma.organization.create({
      data: {
        name: "Kala Ghoda Couture Pvt Ltd",
        legalName: "Kala Ghoda Couture Pvt Ltd",
        slug: `kg-couture-9u-${stamp}`,
        country: "IN",
        currency: "INR",
        gstin: "27AAACK9999H1Z9",
        address: { line1: "Rampart Row", city: "Mumbai", postalCode: "400001" },
        members: {
          create: [
            { userId: ownerUser.id, role: "OWNER", status: "ACTIVE" },
            { userId: financeUser.id, role: "FINANCE", status: "ACTIVE" },
          ],
        },
      },
    });
    orgId = org.id;
    createdOrgIds.push(org.id);

    const [ownerSess, financeSess] = await Promise.all([
      issueMobileSession({
        userId: ownerUser.id,
        organizationId: orgId,
        deviceName: "VitestOwner",
        platform: "ios",
      }),
      issueMobileSession({
        userId: financeUser.id,
        organizationId: orgId,
        deviceName: "VitestFinance",
        platform: "android",
      }),
    ]);
    ownerToken = ownerSess.accessToken;
    financeToken = financeSess.accessToken;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("encrypts Shiprocket/Delhivery credentials and syncs live NDR/RTO/COD shipments into ExternalTransaction", async () => {
    const putRes = await putCourierConfig(
      jsonReq(
        "http://localhost/api/v1/integrations/courier",
        "PUT",
        {
          enabled: true,
          shiprocketEmail: "logistics@kgcouture.in",
          shiprocketPassword: "sr-secret-password-9u",
          delhiveryApiToken: "dlv-secret-token-1234567890",
        },
        ownerToken
      )
    );
    expect(putRes.status).toBe(200);
    const putJson = await putRes.json();
    expect(putJson.courier.enabled).toBe(true);
    expect(putJson.courier.hasShiprocketCredentials).toBe(true);
    expect(putJson.courier.hasDelhiveryToken).toBe(true);

    const getRes = await getCourierConfig(
      jsonReq("http://localhost/api/v1/integrations/courier", "GET", undefined, ownerToken)
    );
    const getJson = await getRes.json();
    expect(JSON.stringify(getJson)).not.toContain("sr-secret-password-9u");
    expect(JSON.stringify(getJson)).not.toContain("dlv-secret-token-1234567890");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("apiv2.shiprocket.in/v1/external/auth/login")) {
        return new Response(JSON.stringify({ token: "sr_bearer_jwt" }), { status: 200 });
      }
      if (url.includes("apiv2.shiprocket.in/v1/external/orders")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 901001,
                channel_order_id: "ORD-9U-01",
                total: "45000",
                payment_method: "COD",
                status: "RTO DELIVERED",
                ndr_status_description: "Customer refused COD parcel",
                shipments: [{ awb_code: "SR901001", courier: "Bluedart", status: "RTO DELIVERED" }],
              },
              {
                id: 901002,
                channel_order_id: "ORD-9U-02",
                total: "28000",
                payment_method: "COD",
                status: "DELIVERED",
                shipments: [{ awb_code: "SR901002", courier: "Delhivery", status: "DELIVERED" }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("track.delhivery.com/api/v1/packages/json/")) {
        return new Response(
          JSON.stringify({
            ShipmentData: [
              {
                Shipment: {
                  AWB: "DLV778899",
                  ReferenceNo: "ORD-9U-03",
                  OrderType: "COD",
                  CODAmount: 19500,
                  Status: {
                    Status: "Undelivered",
                    Instructions: "NDR: Consignee not reachable",
                    StatusLocation: "South Delhi",
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL in courier test: ${url}`);
    });

    const syncRes = await syncCourierNow(
      jsonReq(
        "http://localhost/api/v1/integrations/courier",
        "POST",
        { delhiveryWaybills: ["DLV778899"] },
        ownerToken
      )
    );
    expect(syncRes.status).toBe(200);
    const syncJson = await syncRes.json();
    expect(syncJson.summary.syncedCount).toBe(3);
    expect(syncJson.summary.shiprocketCount).toBe(2);
    expect(syncJson.summary.delhiveryCount).toBe(1);
    expect(syncJson.summary.rtoCount).toBe(1);
    expect(syncJson.summary.ndrCount).toBe(1);
    expect(syncJson.summary.codSettledMinor).toBe(2_800_000);
    expect(syncJson.summary.codAtRiskMinor).toBe(6_450_000);
    fetchSpy.mockRestore();

    const imported = await prisma.externalTransaction.findMany({
      where: { organizationId: orgId, provider: { in: ["shiprocket", "delhivery"] } },
    });
    expect(imported.length).toBe(3);
  });

  it("enforces Maker-Checker dual-control threshold, RBAC approval, and rejection", async () => {
    // Enable maker-checker at INR 5,000 (500,000 minor)
    const configRes = await putMakerChecker(
      jsonReq(
        "http://localhost/api/v1/payouts/maker-checker",
        "PUT",
        { enabled: true, thresholdMinor: 500_000, blockSelfApproval: true },
        ownerToken
      )
    );
    expect(configRes.status).toBe(200);

    const checkGet = await getMakerChecker(
      jsonReq("http://localhost/api/v1/payouts/maker-checker", "GET", undefined, financeToken)
    );
    const checkJson = await checkGet.json();
    expect(checkJson.canApprove).toBe(false);

    const benRes = await createBeneficiary(
      jsonReq(
        "http://localhost/api/v1/beneficiaries",
        "POST",
        {
          name: "Master Zardozi Karigar Workshop",
          accountType: "BANK_ACCOUNT",
          accountNumberOrVpa: "998877665544",
          ifscCode: "HDFC0001204",
          bankName: "HDFC Bank",
        },
        ownerToken
      )
    );
    expect(benRes.status).toBe(201);
    const benJson = await benRes.json();
    const beneficiaryId = benJson.beneficiary.id as string;

    // Junior FINANCE member creates high-value payout -> held for Checker Approval
    const p1Res = await createPayout(
      jsonReq(
        "http://localhost/api/v1/payouts",
        "POST",
        {
          beneficiaryId,
          amountMinor: 1_200_000,
          mode: "IMPS",
          purpose: "karigar_embroidery",
          simulateOutcome: "processed",
        },
        financeToken
      )
    );
    expect(p1Res.status).toBe(201);
    const p1Json = await p1Res.json();
    expect(p1Json.payout.status).toBe("QUEUED");
    expect(p1Json.payout.utr).toBeNull();
    expect(p1Json.payout.failureReason).toContain("MAKER_CHECKER_PENDING_APPROVAL:");

    // Junior FINANCE user cannot self-approve / cannot approve dual-control
    const forbiddenApprove = await patchPayout(
      jsonReq(
        `http://localhost/api/v1/payouts/${p1Json.payout.id}`,
        "PATCH",
        { status: "PROCESSED", approvalAction: "APPROVE" },
        financeToken
      ),
      { params: Promise.resolve({ id: p1Json.payout.id }) }
    );
    expect(forbiddenApprove.status).toBe(403);

    // OWNER approves -> releases payment with UTR
    const approvedRes = await patchPayout(
      jsonReq(
        `http://localhost/api/v1/payouts/${p1Json.payout.id}`,
        "PATCH",
        { status: "PROCESSED", approvalAction: "APPROVE" },
        ownerToken
      ),
      { params: Promise.resolve({ id: p1Json.payout.id }) }
    );
    expect(approvedRes.status).toBe(200);
    const approvedJson = await approvedRes.json();
    expect(approvedJson.payout.status).toBe("PROCESSED");
    expect(approvedJson.payout.utr).toMatch(/^NYXPAY/);
    expect(approvedJson.payout.failureReason).toBeNull();

    // Second held payout rejected by OWNER
    const p2Res = await createPayout(
      jsonReq(
        "http://localhost/api/v1/payouts",
        "POST",
        {
          beneficiaryId,
          amountMinor: 800_000,
          mode: "NEFT",
          purpose: "fabric_vendor",
        },
        financeToken
      )
    );
    const p2Json = await p2Res.json();
    const rejRes = await patchPayout(
      jsonReq(
        `http://localhost/api/v1/payouts/${p2Json.payout.id}`,
        "PATCH",
        { status: "FAILED", approvalAction: "REJECT", failureReason: "Duplicate invoice claim" },
        ownerToken
      ),
      { params: Promise.resolve({ id: p2Json.payout.id }) }
    );
    expect(rejRes.status).toBe(200);
    const rejJson = await rejRes.json();
    expect(rejJson.payout.status).toBe("FAILED");
    expect(rejJson.payout.failureReason).toContain("MAKER_CHECKER_REJECTED: Duplicate invoice claim");
  });

  it("supports self-serve promo rules CRUD while preserving sibling organization.address configs", async () => {
    const createRes = await createPromo(
      jsonReq(
        "http://localhost/api/v1/promos",
        "POST",
        {
          code: "bridal10",
          discountBps: 1000,
          maxDiscountMinor: 500_000,
          minOrderMinor: 2_500_000,
          prepaidOnly: true,
        },
        ownerToken
      )
    );
    expect(createRes.status).toBe(201);
    const createJson = await createRes.json();
    expect(createJson.promo.code).toBe("BRIDAL10");

    const listRes = await getPromos(
      jsonReq("http://localhost/api/v1/promos", "GET", undefined, ownerToken)
    );
    const listJson = await listRes.json();
    expect(listJson.promos.some((p: { code: string }) => p.code === "BRIDAL10")).toBe(true);

    // Ensure organization.address still retains courierConfig + makerCheckerConfig
    const orgRow = await prisma.organization.findUnique({ where: { id: orgId } });
    const extracted = extractPromoRulesFromAddress(orgRow?.address);
    expect(extracted.some((r) => r.code === "BRIDAL10")).toBe(true);
    expect((orgRow?.address as Record<string, unknown>)?.courierConfig).toBeTruthy();
    expect((orgRow?.address as Record<string, unknown>)?.makerCheckerConfig).toBeTruthy();

    const delRes = await deletePromo(
      jsonReq("http://localhost/api/v1/promos?code=BRIDAL10", "DELETE", undefined, ownerToken)
    );
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deletedCode).toBe("BRIDAL10");
  });

  it("emits product-specific HSN/SAC codes and GST Credit Notes (CRN) for processed refunds", async () => {
    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Diya Kapoor",
        email: "diya@example.com",
        taxId: "07AAACD1234E1Z2",
      },
    });

    const [fabricProduct, stylingProduct] = await Promise.all([
      prisma.product.create({
        data: {
          organizationId: orgId,
          name: "Handwoven Silk Organza Lehenga",
          type: "PRODUCT",
          unitPriceMinor: 10_000_000,
          currency: "INR",
          taxRateBps: 1200,
          taxCode: "5407",
        },
      }),
      prisma.product.create({
        data: {
          organizationId: orgId,
          name: "Bespoke Bridal Styling & Alterations",
          type: "SERVICE",
          unitPriceMinor: 1_000_000,
          currency: "INR",
          taxRateBps: 1800,
          taxCode: "998314",
        },
      }),
    ]);

    const payment = await prisma.payment.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        amountMinor: 12_380_000,
        currency: "INR",
        status: "PARTIALLY_REFUNDED",
        method: "UPI",
        provider: "mock",
        refundedMinor: 1_120_000,
        capturedAt: new Date(),
      },
    });

    await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        paymentId: payment.id,
        invoiceNumber: "INV-9U-001",
        currency: "INR",
        subtotalMinor: 11_000_000,
        taxMinor: 1_380_000,
        amountMinor: 12_380_000,
        amountPaidMinor: 12_380_000,
        invoiceStatus: "PAID",
        status: "PAID",
        items: {
          create: [
            {
              organizationId: orgId,
              productId: fabricProduct.id,
              description: "Handwoven Silk Organza Lehenga",
              quantityMilli: 1000,
              unitPriceMinor: 10_000_000,
              taxRateBps: 1200,
              taxMinor: 1_200_000,
              lineTotalMinor: 11_200_000,
            },
            {
              organizationId: orgId,
              productId: stylingProduct.id,
              description: "Bespoke Bridal Styling",
              quantityMilli: 1000,
              unitPriceMinor: 1_000_000,
              taxRateBps: 1800,
              taxMinor: 180_000,
              lineTotalMinor: 1_180_000,
            },
          ],
        },
      },
    });

    await prisma.refund.create({
      data: {
        organizationId: orgId,
        paymentId: payment.id,
        amountMinor: 1_120_000,
        currency: "INR",
        reason: "Duplicate accessory charge",
        status: "PROCESSED",
        processedAt: new Date(),
      },
    });

    const irpRes = await exportReport(
      jsonReq(
        "http://localhost/api/v1/reports/export?type=gst_einvoice_json&range=all",
        "GET",
        undefined,
        ownerToken
      )
    );
    expect(irpRes.status).toBe(200);
    const docs = await irpRes.json();
    expect(Array.isArray(docs)).toBe(true);

    const invDoc = docs.find((d: { DocDtls?: { No?: string } }) => d.DocDtls?.No === "INV-9U-001");
    expect(invDoc).toBeTruthy();
    expect(invDoc.DocDtls.Typ).toBe("INV");
    expect(invDoc.ItemList[0].HsnCd).toBe("5407");
    expect(invDoc.ItemList[0].IsServc).toBe("N");
    expect(invDoc.ItemList[1].HsnCd).toBe("998314");
    expect(invDoc.ItemList[1].IsServc).toBe("Y");

    const crnDoc = docs.find((d: { DocDtls?: { Typ?: string } }) => d.DocDtls?.Typ === "CRN");
    expect(crnDoc).toBeTruthy();
    expect(crnDoc.RefDtls?.PrecDocDtls?.[0]?.InvNo).toBe("INV-9U-001");
    expect(crnDoc.ValDtls.TotInvVal).toBe(11200);
  });
});
