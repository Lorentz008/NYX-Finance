import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { computeCoutureRunwayReport } from "@/lib/finance/couture-runway";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";

describe("Phase 9Q — COD RTO, High-AOV UPI 1L Cap, Sunk Refund Fees & Dispute Freeze (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let orgId = "";
  let bridalLinkCode = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxFashion!9q", 10);

    const user = await prisma.user.create({
      data: {
        name: "Ethnic D2C CFO",
        email: `cfo-9q-${stamp}@nyxtest.dev`,
        passwordHash: pw,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Zari & Mulmul Studio",
        slug: `zari-9q-${stamp}`,
        country: "IN",
        currency: "INR",
        mode: "LIVE",
        address: {
          receivingProfile: {
            upiEnabled: true,
            upiVpa: "zari@okaxis",
            upiPayeeName: "Zari & Mulmul Studio",
            bankTransferEnabled: true,
            bankName: "HDFC Bank",
            accountHolderName: "Zari & Mulmul Studio Pvt Ltd",
            accountNumber: "50200099887766",
            ifscOrRoutingCode: "HDFC0000123",
            bankCurrency: "INR",
          },
        },
        members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
      },
    });
    orgId = org.id;
    createdOrgIds.push(org.id);

    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Ananya Bride",
        email: `ananya-9q-${stamp}@nyxtest.dev`,
      },
    });

    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    const twentyDaysAgo = new Date(Date.now() - 20 * 86_400_000);

    // 1. Delayed COD remittance (>7d) + COD RTO / Fake NDR failure
    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: orgId,
          provider: "shiprocket",
          externalTransactionId: `sr_pending_${stamp}`,
          transactionType: "PAYMENT",
          paymentMethod: "COD",
          grossAmountMinor: 1_200_000, // INR 12,000 pending with courier for 10 days
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: 1_200_000,
          currency: "INR",
          status: "PENDING",
          transactionDate: tenDaysAgo,
        },
        {
          organizationId: orgId,
          provider: "delhivery",
          externalTransactionId: `del_rto_${stamp}`,
          transactionType: "PAYMENT",
          paymentMethod: "COD",
          grossAmountMinor: 850_000, // INR 8,500 failed NDR -> RTO
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: 0,
          currency: "INR",
          status: "FAILED",
          transactionDate: tenDaysAgo,
          rawData: { ndrReason: "Customer not reachable - RTO initiated" },
        },
        {
          organizationId: orgId,
          provider: "nykaa_fashion",
          externalTransactionId: `nykaa_sale_${stamp}`,
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 5_000_000, // INR 50,000 marketplace sale
          feeMinor: 1_500_000, // INR 15,000 (30% commission)
          taxMinor: 0,
          netAmountMinor: 3_500_000,
          currency: "INR",
          status: "SUCCESSFUL",
          transactionDate: twentyDaysAgo,
        },
      ],
    });

    // 2. Unsettled marketplace payout > 15 days
    await prisma.externalPayout.create({
      data: {
        organizationId: orgId,
        provider: "nykaa_fashion",
        externalPayoutId: `nykaa_po_${stamp}`,
        grossAmountMinor: 5_000_000,
        feeMinor: 1_500_000,
        netAmountMinor: 3_500_000,
        currency: "INR",
        payoutStatus: "INITIATED",
        settlementStage: "SETTLEMENT_INITIATED",
        initiatedAt: twentyDaysAgo,
      },
    });

    // 3. Prepaid order refunded (permanently losing INR 2,360 fee+GST) + open wardrobing dispute (INR 1,50,000 frozen)
    const order = await prisma.order.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        receipt: `ord_9q_${stamp}`,
        amountMinor: 10_000_000, // INR 1,00,000
        currency: "INR",
        status: "PAID",
      },
    });

    const pmt1 = await prisma.payment.create({
      data: {
        organizationId: orgId,
        orderId: order.id,
        customerId: customer.id,
        amountMinor: 10_000_000,
        refundedMinor: 10_000_000,
        feeMinor: 200_000, // INR 2,000
        taxMinor: 36_000, // INR 360 GST
        currency: "INR",
        method: "CARD_CREDIT",
        status: "REFUNDED",
        isSimulated: false,
      },
    });

    await prisma.refund.create({
      data: {
        organizationId: orgId,
        paymentId: pmt1.id,
        amountMinor: 10_000_000,
        currency: "INR",
        status: "PROCESSED",
        reason: "Size mismatch return",
        isSimulated: false,
      },
    });

    const pmt2 = await prisma.payment.create({
      data: {
        organizationId: orgId,
        orderId: order.id,
        customerId: customer.id,
        amountMinor: 15_000_000, // INR 1,50,000
        currency: "INR",
        method: "CARD_CREDIT",
        status: "CAPTURED",
        isSimulated: false,
      },
    });

    await prisma.dispute.create({
      data: {
        organizationId: orgId,
        paymentId: pmt2.id,
        amountMinor: 15_000_000, // INR 1,50,000 frozen
        currency: "INR",
        reasonCode: "13.1",
        reasonDescription: "Wardrobing claim after event wear",
        status: "OPEN",
        dueBy: new Date(Date.now() + 7 * 86_400_000),
      },
    });

    // 4. High-AOV ₹2,50,000 payment link (> ₹1,00,000 NPCI UPI limit)
    bridalLinkCode = `bridal9q_${stamp}`;
    await prisma.paymentLink.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        shortCode: bridalLinkCode,
        provider: "direct_bank_upi",
        title: "Bridal Lehenga ₹2.5L",
        amountMinor: 25_000_000, // INR 2,50,000
        currency: "INR",
        allowPartial: true,
        status: "ACTIVE",
        isSimulated: false,
      },
    });
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("computes COD 7d+ delay, RTO logistics bleed, sunk refund fees, frozen disputes, and marketplace hold", async () => {
    const report = await computeCoutureRunwayReport({
      organizationId: orgId,
      currency: "INR",
    });

    expect(report.unremittedCodMinor).toBe(1_200_000);
    expect(report.delayedCodOver7dMinor).toBe(1_200_000);
    expect(report.codRtoCount).toBe(1);
    expect(report.ndrAuditCount).toBe(1);
    expect(report.estimatedRtoLogisticsBleedMinor).toBe(42_500); // INR 425/RTO parcel

    expect(report.returnRefundLossMinor).toBe(10_000_000);
    expect(report.sunkRefundGatewayFeesMinor).toBe(236_000); // INR 2,360 permanent gateway loss
    expect(report.storeCreditFeeSavingsMinor).toBe(236_000);

    expect(report.openDisputeCount).toBe(1);
    expect(report.frozenDisputeMinor).toBe(15_000_000);

    expect(report.marketplaceVolumeMinor).toBe(5_000_000);
    expect(report.marketplaceCommissionMinor).toBe(1_500_000);
    expect(report.delayedMarketplacePayoutsMinor).toBe(3_500_000);
  });

  it("returns highValueAdvisory with NPCI 1L UPI cap guard and NEFT savings on ₹2.5L links", async () => {
    const res = await getPublicPayLink(
      new NextRequest(`http://localhost/api/pay/${bridalLinkCode}`),
      { params: Promise.resolve({ shortCode: bridalLinkCode }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.paymentLink.highValueAdvisory.upiCapExceeded).toBe(true);
    expect(json.paymentLink.highValueAdvisory.upiSingleTrancheLimitMinor).toBe(10_000_000);
    expect(json.paymentLink.highValueAdvisory.recommendedSplitMinor).toBe(9_500_000);
    expect(json.paymentLink.highValueAdvisory.estimatedGatewayFeeSavedMinor).toBe(725_000);
  });
});
