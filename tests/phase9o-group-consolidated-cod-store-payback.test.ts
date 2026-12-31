import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { sha256Hex } from "@/lib/crypto";
import { computeCoutureRunwayReport } from "@/lib/finance/couture-runway";
import { GET as getGroupConsolidated } from "@/app/api/v1/analytics/group-consolidated/route";
import { POST as createBridalOrder } from "@/app/api/v1/bridal-orders/route";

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

describe("Phase 9O — Multi-Entity Consolidated P&L, COD Share & Store CapEx Payback (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let founderToken = "";
  let apiKeyPlain = "";
  let retailOrgId = "";
  let mfgOrgId = "";
  let strangerOrgId = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxGroup!9o", 10);

    const [founder, stranger] = await Promise.all([
      prisma.user.create({
        data: {
          name: "Multi-Entity Founder",
          email: `founder-group-${stamp}@nyxtest.dev`,
          passwordHash: pw,
          emailVerified: new Date(),
        },
      }),
      prisma.user.create({
        data: {
          name: "Unrelated Competitor",
          email: `stranger-group-${stamp}@nyxtest.dev`,
          passwordHash: pw,
          emailVerified: new Date(),
        },
      }),
    ]);
    createdUserIds.push(founder.id, stranger.id);

    const [retailOrg, mfgOrg, strangerOrg] = await Promise.all([
      prisma.organization.create({
        data: {
          name: "Mulmul Retail Stores Pvt Ltd",
          slug: `mulmul-retail-${stamp}`,
          country: "IN",
          currency: "INR",
          gstin: "27AABCM1234F1Z1",
          mode: "LIVE",
          members: { create: { userId: founder.id, role: "OWNER", status: "ACTIVE" } },
        },
      }),
      prisma.organization.create({
        data: {
          name: "Atelier Manufacturing Exports",
          slug: `atelier-mfg-${stamp}`,
          country: "US",
          currency: "USD",
          gstin: null,
          mode: "LIVE",
          members: { create: { userId: founder.id, role: "ADMIN", status: "ACTIVE" } },
        },
      }),
      prisma.organization.create({
        data: {
          name: "Competitor Secret Label",
          slug: `competitor-sec-${stamp}`,
          country: "IN",
          currency: "INR",
          mode: "LIVE",
          members: { create: { userId: stranger.id, role: "OWNER", status: "ACTIVE" } },
        },
      }),
    ]);

    createdOrgIds.push(retailOrg.id, mfgOrg.id, strangerOrg.id);
    retailOrgId = retailOrg.id;
    mfgOrgId = mfgOrg.id;
    strangerOrgId = strangerOrg.id;

    await prisma.user.update({
      where: { id: founder.id },
      data: { activeOrganizationId: retailOrg.id },
    });

    const session = await issueMobileSession({
      userId: founder.id,
      organizationId: retailOrg.id,
      deviceName: "phase9o-vitest",
      platform: "vitest",
    });
    founderToken = session.accessToken;

    apiKeyPlain = `nyx_test_9o_${stamp}`;
    await prisma.apiKey.create({
      data: {
        organizationId: retailOrg.id,
        createdById: founder.id,
        name: "Single Entity Read Key",
        keyPrefix: apiKeyPlain.slice(0, 12),
        keyHash: sha256Hex(apiKeyPlain),
        scopes: ["analytics:read"],
      },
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

  it("computes COD vs prepaid share, store fit-out CapEx payback, and strict multi-entity group rollup", async () => {
    // 1. Seed DLF Emporio order (₹5,00,000, COGS ₹1,00,000) + Mall Rent + Store CapEx + Packaging
    const orderRes = await createBridalOrder(
      jsonReq(
        "http://localhost:3000/api/v1/bridal-orders",
        "POST",
        {
          clientName: "Neha Delhi",
          clientEmail: "neha.delhi@example.com",
          garmentTitle: "DLF Emporio Bridal Saree",
          currency: "INR",
          totalAmountMinor: 50_000_000, // ₹5,00,000
          cogsMinor: 10_000_000, // ₹1,00,000
          salesChannel: "DIRECT_STUDIO",
          studioLocation: "DLF Emporio",
          taxRateBps: 1200,
          channel: "DIRECT_BANK_UPI",
        },
        founderToken
      )
    );
    expect(orderRes.status).toBe(201);

    await prisma.expense.createMany({
      data: [
        {
          organizationId: retailOrgId,
          vendor: "DLF Emporio Mall",
          category: "RENT",
          amountMinor: 10_000_000, // ₹1,00,000
          taxMinor: 1_800_000,
          currency: "INR",
          description: "[Store: DLF Emporio] Monthly minimum guarantee",
          expenseDate: new Date(),
        },
        {
          organizationId: retailOrgId,
          vendor: "Interior Fitout Co",
          category: "EQUIPMENT",
          amountMinor: 40_000_000, // ₹4,00,000 CapEx
          taxMinor: 6_000_000,
          currency: "INR",
          description: "[Store: DLF Emporio] [CapEx] Store interior & fixtures",
          expenseDate: new Date(),
        },
        {
          organizationId: retailOrgId,
          vendor: "Deluxe Boxes",
          category: "OPERATIONS",
          amountMinor: 1_000_000, // ₹10,000 packaging
          taxMinor: 180_000,
          currency: "INR",
          description: "[Packaging & Logistics] Couture boxes",
          expenseDate: new Date(),
        },
      ],
    });

    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: retailOrgId,
          provider: "shiprocket",
          sourceType: "CSV_IMPORT",
          externalTransactionId: `sr_cod_9o_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "COD",
          grossAmountMinor: 20_000_000, // ₹2,00,000 COD
          feeMinor: 400_000,
          taxMinor: 0,
          netAmountMinor: 19_600_000,
          currency: "INR",
          currencyDecimals: 2,
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          isSimulated: false,
        },
        {
          organizationId: retailOrgId,
          provider: "razorpay",
          sourceType: "WEBHOOK",
          externalTransactionId: `rzp_prep_9o_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "UPI",
          grossAmountMinor: 30_000_000, // ₹3,00,000 Prepaid
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: 30_000_000,
          currency: "INR",
          currencyDecimals: 2,
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          isSimulated: false,
        },
      ],
    });

    // Seed revenue in Entity 2 (Atelier Manufacturing Exports in USD) and unrelated Entity 3 (Stranger)
    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: mfgOrgId,
          provider: "stripe",
          sourceType: "WEBHOOK",
          externalTransactionId: `st_mfg_9o_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 500_000, // $5,000.00 USD
          feeMinor: 15_000,
          taxMinor: 0,
          netAmountMinor: 485_000,
          currency: "USD",
          currencyDecimals: 2,
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          isSimulated: false,
        },
        {
          organizationId: strangerOrgId,
          provider: "stripe",
          sourceType: "WEBHOOK",
          externalTransactionId: `st_stranger_9o_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 99_999_900,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: 99_999_900,
          currency: "INR",
          currencyDecimals: 2,
          status: "SUCCESSFUL",
          transactionDate: new Date(),
          isSimulated: false,
        },
      ],
    });

    const runway = await computeCoutureRunwayReport({
      organizationId: retailOrgId,
      currency: "INR",
    });
    expect(runway.codVolumeMinor).toBe(20_000_000);
    expect(runway.prepaidVolumeMinor).toBe(30_000_000);
    expect(runway.codSharePct).toBe(40);
    expect(runway.logisticsPackagingBurnMinor).toBe(1_000_000);
    expect(runway.totalStoreCapexMinor).toBe(40_000_000);
    const dlfStore = runway.trunkShowBreakdown.find((s) => s.eventTag === "DLF Emporio");
    expect(dlfStore).toBeDefined();
    expect(dlfStore!.capexMinor).toBe(40_000_000);
    expect(dlfStore!.rentMinor).toBe(10_000_000);
    expect(dlfStore!.estimatedPaybackMonths).toBeGreaterThan(0);

    // Founder session rolls up ONLY Entity 1 + Entity 2 (never Competitor Entity 3!)
    const groupRes = await getGroupConsolidated(
      jsonReq("http://localhost:3000/api/v1/analytics/group-consolidated", "GET", undefined, founderToken)
    );
    expect(groupRes.status).toBe(200);
    const { group } = await groupRes.json();
    expect(group.entityCount).toBe(2);
    expect(group.entities.some((e: { organizationId: string }) => e.organizationId === strangerOrgId)).toBe(
      false
    );
    expect(group.totals.bookedMinor).toBeGreaterThan(100_000_000); // ₹10L+ across Retail + $5k USD Export

    // Org-scoped API key must NOT expose multi-entity sibling workspaces
    const keyRes = await getGroupConsolidated(
      jsonReq("http://localhost:3000/api/v1/analytics/group-consolidated", "GET", undefined, apiKeyPlain)
    );
    expect(keyRes.status).toBe(200);
    expect((await keyRes.json()).group.entityCount).toBe(1);
  });
});
