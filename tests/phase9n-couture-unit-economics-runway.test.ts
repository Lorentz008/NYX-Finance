import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { computeCoutureUnitEconomics } from "@/lib/finance/couture-runway";
import {
  CSV_PRESET_TEMPLATES,
  suggestColumnMapping,
} from "@/lib/integrations/csv/parser";
import {
  GET as getBridalOrders,
  PATCH as patchBridalOrder,
  POST as createBridalOrder,
} from "@/app/api/v1/bridal-orders/route";
import { GET as getCoutureRunway } from "@/app/api/v1/analytics/couture-runway/route";
import { GET as getPortalLedger } from "@/app/api/portal/ledger/route";
import { issueCustomerPortalToken } from "@/lib/portal/portal-token";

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

describe("Phase 9N — Couture Unit Economics Pure Calculations", () => {
  it("flags COGS exceeding the 30% MRP ceiling and computes 35% reseller commission savings", () => {
    const healthyDirect = computeCoutureUnitEconomics({
      totalMinor: 23_600_000, // ₹2,00,000 + 18% GST = ₹2,36,000
      taxMinor: 3_600_000,
      cogsMinor: 5_000_000, // ₹50,000 (25% of pre-tax ₹2,00,000)
      salesChannel: "WHATSAPP_CONCIERGE",
    });
    expect(healthyDirect.preTaxRevenueMinor).toBe(20_000_000);
    expect(healthyDirect.cogsPercent).toBe(25);
    expect(healthyDirect.exceedsCogsCeiling).toBe(false);
    expect(healthyDirect.resellerCommissionMinor).toBe(0);
    expect(healthyDirect.resellerSavingsMinor).toBe(7_000_000); // 35% saved
    expect(healthyDirect.estimatedNetProfitMinor).toBe(15_000_000);

    const overBudgetReseller = computeCoutureUnitEconomics({
      totalMinor: 11_800_000, // ₹1,00,000 pre-tax
      taxMinor: 1_800_000,
      cogsMinor: 4_000_000, // 40% COGS -> alert!
      salesChannel: "MULTI_DESIGNER_RESELLER",
      resellerCommissionBps: 3500,
    });
    expect(overBudgetReseller.cogsPercent).toBe(40);
    expect(overBudgetReseller.exceedsCogsCeiling).toBe(true);
    expect(overBudgetReseller.resellerCommissionMinor).toBe(3_500_000);
    expect(overBudgetReseller.resellerSavingsMinor).toBe(0);
    expect(overBudgetReseller.estimatedNetProfitMinor).toBe(2_500_000);

    // Omnichannel COD (Shiprocket / Delhivery) & Retail Store POS (Pine Labs) CSV auto-mapping
    const shiprocket = CSV_PRESET_TEMPLATES.find((p) => p.id === "shiprocket_cod_remittance");
    const pineLabs = CSV_PRESET_TEMPLATES.find((p) => p.id === "pine_labs_pos");
    expect(shiprocket).toBeDefined();
    expect(pineLabs).toBeDefined();
    const srMap = suggestColumnMapping(shiprocket!.sampleHeaders, "SETTLEMENTS");
    expect(srMap.externalPayoutRef).toBe("UTR Number");
    expect(srMap.net).toBe("Payable Amount");
    expect(srMap.fee).toBe("Freight & COD Charges");
    const posMap = suggestColumnMapping(pineLabs!.sampleHeaders, "TRANSACTIONS");
    expect(posMap.fee).toBe("MDR Fee");
    expect(posMap.amount).toBe("Gross Amount");
    expect(posMap.externalPayoutRef).toBe("Settlement Batch ID");
  });
});

describe("Phase 9N — Runway Forecasting, GST ITC & Store Credit (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let ownerToken = "";
  let orgId = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const email = `runway-owner-${stamp}@nyxtest.dev`;
    const passwordHash = await bcrypt.hash("NyxRunway!9n", 10);
    const user = await prisma.user.create({
      data: { name: "Couture CFO", email, passwordHash, emailVerified: new Date() },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Maison Demo Couture",
        slug: `maison-demo-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
      },
    });
    createdOrgIds.push(org.id);
    orgId = org.id;

    await prisma.user.update({
      where: { id: user.id },
      data: { activeOrganizationId: org.id },
    });

    const session = await issueMobileSession({
      userId: user.id,
      organizationId: org.id,
      deviceName: "phase9n-vitest",
      platform: "vitest",
    });
    ownerToken = session.accessToken;

    // Seed fixed overhead across 2 distinct months so monthlyFixedBurnMinor = ₹1,50,000/mo
    const lastMonthDate = new Date();
    lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);
    await prisma.expense.createMany({
      data: [
        {
          organizationId: org.id,
          vendor: "Kala Ghoda Studio Landlord",
          category: "RENT",
          amountMinor: 15_000_000, // ₹1,50,000
          taxMinor: 2_288_136,
          currency: "INR",
          expenseDate: new Date(),
        },
        {
          organizationId: org.id,
          vendor: "Karigar Embroidery Payroll",
          category: "SALARIES",
          amountMinor: 15_000_000, // ₹1,50,000 in previous month => 2 active months = ₹1,50,000/mo
          taxMinor: 0,
          currency: "INR",
          expenseDate: lastMonthDate,
        },
      ],
    });
  });

  afterAll(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    for (const id of createdUserIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  });

  it("tracks COGS alerts, reseller savings, GST ITC, trunk show P&L, runway months, and bespoke store credit", async () => {
    // Order 1: Direct WhatsApp @ ₹2,36,000 (₹2L pre-tax + 18% GST), COGS ₹70,000 (35% -> warning!), 50% advance paid
    const res1 = await createBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "POST",
        {
          clientName: "Zoya Khan",
          clientEmail: "zoya@example.com",
          garmentTitle: "Metallic Sequin Saree Gown",
          currency: "INR",
          totalAmountMinor: 23_600_000,
          cogsMinor: 7_000_000, // 35% -> exceeds 30%!
          salesChannel: "WHATSAPP_CONCIERGE",
          trunkShowTag: "London Trunk Show",
          taxRateBps: 1800,
          channel: "DIRECT_BANK_UPI",
        },
        ownerToken
      )
    );
    expect(res1.status).toBe(201);
    const inv1Id = (await res1.json()).order.id as string;

    // Simulate client paid ₹1,00,000 in-studio installment via atomic record_installment
    const instRes = await patchBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "PATCH",
        {
          invoiceId: inv1Id,
          action: "record_installment",
          paymentAmountMinor: 10_000_000,
          paymentMethod: "BANK_TRANSFER",
          referenceNumber: "HDFCN99123456",
          productionStage: "EMBROIDERY",
        },
        ownerToken
      )
    );
    expect(instRes.status).toBe(200);
    expect((await instRes.json()).invoiceStatus).toBe("PARTIALLY_PAID");

    // Overpayment attempt > remaining balance must be rejected cleanly
    const overPayRes = await patchBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "PATCH",
        {
          invoiceId: inv1Id,
          action: "record_installment",
          paymentAmountMinor: 20_000_000,
          paymentMethod: "UPI",
        },
        ownerToken
      )
    );
    expect(overPayRes.status).toBe(400);

    const inv1 = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv1Id },
      select: { customerId: true, paymentLinkId: true },
    });
    const linkedPayLink = await prisma.paymentLink.findUnique({
      where: { id: inv1.paymentLinkId! },
    });
    expect(linkedPayLink?.amountPaidMinor).toBe(10_000_000);
    expect(linkedPayLink?.status).toBe("PARTIALLY_PAID");

    // Add an NRI USD Couture Order ($2,000) to confirm FX conversion into INR base currency (no cents+paise bug!)
    const usdOrderRes = await createBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "POST",
        {
          clientName: "Priya NYC",
          clientEmail: "priya.nyc@example.com",
          garmentTitle: "Custom Gold Crystal Lehenga",
          currency: "USD",
          totalAmountMinor: 200_000, // $2,000.00
          cogsMinor: 50_000, // $500.00 (25%)
          salesChannel: "SHOPIFY_D2C",
          trunkShowTag: "NYC Trunk Show",
          taxRateBps: 0,
          channel: "DIRECT_BANK_UPI",
        },
        ownerToken
      )
    );
    expect(usdOrderRes.status).toBe(201);

    const listRes = await getBridalOrders(
      jsonReq("http://localhost:3000/api/v1/bridal-orders?search=Zoya", "GET", undefined, ownerToken)
    );
    const listJson = await listRes.json();
    expect(listJson.orders[0].cogsPercent).toBe(35);
    expect(listJson.orders[0].exceedsCogsCeiling).toBe(true);
    expect(listJson.orders[0].resellerSavingsMinor).toBe(7_000_000);
    expect(listJson.orders[0].productionStage).toBe("EMBROIDERY");

    // Check Runway Analytics API with FX normalization across INR + USD
    const runwayRes = await getCoutureRunway(
      jsonReq("http://localhost:3000/api/v1/analytics/couture-runway", "GET", undefined, ownerToken)
    );
    expect(runwayRes.status).toBe(200);
    const { runway } = await runwayRes.json();
    expect(runway.coutureOrderCount).toBe(2);
    expect(runway.hasMixedCurrencies).toBe(true);
    expect(runway.totalBookedMinor).toBeGreaterThan(23_600_000 + 10_000_000); // $2,000 converted to INR > ₹1L
    expect(runway.cogsAlertCount).toBe(1);
    expect(runway.monthlyFixedBurnMinor).toBe(15_000_000); // ₹1,50,000/mo across 2 distinct months
    expect(runway.observedBurnMonths).toBe(2);
    expect(runway.inputGstCreditMinor).toBe(2_288_136);
    expect(runway.netGstPayableMinor).toBe(runway.outputGstMinor - 2_288_136);
    expect(runway.trunkShowBreakdown.some((t: { eventTag: string }) => t.eventTag === "London Trunk Show")).toBe(true);
    expect(runway.trunkShowBreakdown.some((t: { eventTag: string }) => t.eventTag === "NYC Trunk Show")).toBe(true);
    expect(runway.storeRentBurnMinor).toBe(15_000_000);
    expect(runway.storeRentToRevenuePct).toBeGreaterThan(0);
    expect(runway.exportZeroRatedRevenueMinor).toBeGreaterThan(0);
    expect(runway.accumulatedItcRefundableMinor).toBeGreaterThanOrEqual(0);

    // Convert paid deposit into non-refundable Bespoke Store Credit instead of raw cash refund
    const creditRes = await patchBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "PATCH",
        {
          invoiceId: inv1Id,
          action: "convert_to_store_credit",
        },
        ownerToken
      )
    );
    expect(creditRes.status).toBe(200);
    expect((await creditRes.json()).storeCreditMinor).toBe(10_000_000);

    // Verify customer sees store credit in VIP Portal ledger without cash refund
    const portalTok = issueCustomerPortalToken({
      organizationId: orgId,
      customerId: inv1.customerId!,
      email: "zoya@example.com",
    });
    const portalRes = await getPortalLedger(
      new NextRequest(`http://localhost:3000/api/portal/ledger?token=${encodeURIComponent(portalTok)}`)
    );
    expect(portalRes.status).toBe(200);
    const portalJson = await portalRes.json();
    expect(portalJson.invoices[0].storeCreditMinor).toBe(10_000_000);
    expect(portalJson.invoices[0].invoiceStatus).toBe("CANCELLED");
  });
});
