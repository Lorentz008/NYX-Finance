import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { computeCoutureUnitEconomics } from "@/lib/finance/couture-runway";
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

    // Seed fixed overhead (rent + artisan salaries across 90 days) with input GST ITC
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
          amountMinor: 15_000_000, // ₹1,50,000 -> total 90d burn ₹3,00,000 => ₹1,00,000/mo fixed burn
          taxMinor: 0,
          currency: "INR",
          expenseDate: new Date(),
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

    // Simulate client paid ₹1,00,000 upfront advance on invoice 1
    const inv1 = await prisma.invoice.update({
      where: { id: inv1Id },
      data: { amountPaidMinor: 10_000_000, invoiceStatus: "PARTIALLY_PAID" },
      select: { customerId: true },
    });

    const listRes = await getBridalOrders(
      jsonReq("http://localhost:3000/api/v1/bridal-orders", "GET", undefined, ownerToken)
    );
    const listJson = await listRes.json();
    expect(listJson.orders[0].cogsPercent).toBe(35);
    expect(listJson.orders[0].exceedsCogsCeiling).toBe(true);
    expect(listJson.orders[0].resellerSavingsMinor).toBe(7_000_000);

    // Check Runway Analytics API
    const runwayRes = await getCoutureRunway(
      jsonReq("http://localhost:3000/api/v1/analytics/couture-runway", "GET", undefined, ownerToken)
    );
    expect(runwayRes.status).toBe(200);
    const { runway } = await runwayRes.json();
    expect(runway.coutureOrderCount).toBe(1);
    expect(runway.cogsAlertCount).toBe(1);
    expect(runway.monthlyFixedBurnMinor).toBe(10_000_000); // ₹1,00,000/mo
    expect(runway.runwayMonthsConservative).toBe(1); // ₹1,00,000 paid / ₹1,00,000 burn = 1.0 mo
    expect(runway.runwayMonthsWithReceivables).toBe(2.4); // ₹2,36,000 / ₹1,00,000 = 2.4 mo
    expect(runway.inputGstCreditMinor).toBe(2_288_136);
    expect(runway.netGstPayableMinor).toBe(runway.outputGstMinor - 2_288_136);
    expect(runway.trunkShowBreakdown[0].eventTag).toBe("London Trunk Show");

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
