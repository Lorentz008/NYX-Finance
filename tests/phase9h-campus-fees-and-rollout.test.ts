import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import {
  buildCampusFeeLineItems,
  buildCampusFeeSummary,
  buildWhatsAppFeeReminderUrl,
  generateStudentFeeCsvTemplate,
  parseStudentRosterCsv,
} from "@/lib/campus/fee-campaigns";
import { PUT as putReceivingAccounts } from "@/app/api/v1/receiving-accounts/route";
import { GET as getCampusFees } from "@/app/api/v1/campus-fees/route";
import { POST as postCampusRollout } from "@/app/api/v1/campus-fees/rollout/route";
import { POST as postCampusRemind } from "@/app/api/v1/campus-fees/remind/route";
import { GET as exportCampusCsv } from "@/app/api/v1/campus-fees/export/route";
import { GET as getPublicPayLink } from "@/app/api/pay/[shortCode]/route";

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

describe("Phase 9H — Campus Fee Unit Helpers", () => {
  it("parses template and custom student CSV rosters using strict integer minor units", () => {
    const template = generateStudentFeeCsvTemplate("INR");
    const parsedTemplate = parseStudentRosterCsv(template, "INR");
    expect(parsedTemplate.errors).toEqual([]);
    expect(parsedTemplate.students).toHaveLength(2);
    expect(parsedTemplate.students[0]?.rollNumber).toBe("2026CS001");
    expect(parsedTemplate.students[0]?.tuitionMinor).toBe(12500000);
    expect(parsedTemplate.students[0]?.waiverMinor).toBe(2500000);

    const totals = buildCampusFeeLineItems(parsedTemplate.students[0]!);
    expect(totals.subtotalMinor).toBe(12500000 + 4200000 + 500000);
    expect(totals.discountMinor).toBe(2500000);
    expect(totals.totalMinor).toBe(14700000);
  });

  it("rejects duplicate roll numbers or emails inside uploaded CSV", () => {
    const csv = [
      "rollNumber,name,email,tuition",
      "R001,Asha,asha@college.edu,50000",
      "R001,Asha Two,asha2@college.edu,50000",
    ].join("\n");
    const parsed = parseStudentRosterCsv(csv, "INR");
    expect(parsed.students).toHaveLength(1);
    expect(parsed.errors[0]).toMatch(/Duplicate roll number/i);
  });

  it("builds WhatsApp reminder URLs and aggregates cohort summary by currency", () => {
    const waUrl = buildWhatsAppFeeReminderUrl({
      phone: "9876543210",
      studentName: "Rohan Das",
      rollNumber: "2026IT09",
      campaignTitle: "Sem 1 Fees",
      pendingMinor: 15000000,
      currency: "INR",
      payUrl: "https://nyx-finance-eight.vercel.app/pay/fee_abc",
      orgName: "Delhi Tech Portal",
    });
    expect(waUrl.startsWith("https://wa.me/919876543210?text=")).toBe(true);
    expect(decodeURIComponent(waUrl)).toContain("2026IT09");

    const summary = buildCampusFeeSummary([
      {
        currency: "INR",
        amountMinor: 100000,
        amountPaidMinor: 100000,
        discountMinor: 10000,
        invoiceStatus: "PAID",
        dueAt: null,
      },
      {
        currency: "INR",
        amountMinor: 100000,
        amountPaidMinor: 25000,
        discountMinor: 0,
        invoiceStatus: "PARTIALLY_PAID",
        dueAt: new Date(Date.now() - 86_400_000),
      },
    ]);
    expect(summary[0]?.totalBilledMinor).toBe(200000);
    expect(summary[0]?.totalCollectedMinor).toBe(125000);
    expect(summary[0]?.totalPendingMinor).toBe(75000);
    expect(summary[0]?.overdueCount).toBe(1);
    expect(summary[0]?.collectionRatePct).toBe(62.5);
  });
});

describe("Phase 9H — Campus Fee Rollout, Reminders & Export (PostgreSQL)", () => {
  let orgId = "";
  let ownerId = "";
  let viewerId = "";
  let ownerToken = "";
  let viewerToken = "";

  beforeAll(async () => {
    const hash = await bcrypt.hash("Campus9HPass123!", 4);
    const owner = await prisma.user.create({
      data: {
        email: `p9h-owner-${Date.now()}@nyx.dev`,
        name: "Campus Bursar",
        passwordHash: hash,
      },
    });
    const viewer = await prisma.user.create({
      data: {
        email: `p9h-viewer-${Date.now()}@nyx.dev`,
        name: "Campus Viewer",
        passwordHash: hash,
      },
    });
    ownerId = owner.id;
    viewerId = viewer.id;

    const org = await prisma.organization.create({
      data: {
        name: "Metro Engineering Institute",
        slug: `p9h-campus-${Date.now()}`,
        country: "IN",
        currency: "INR",
        timezone: "Asia/Kolkata",
        mode: "LIVE",
        planTier: "GROWTH",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.createMany({
      data: [
        { organizationId: orgId, userId: ownerId, role: "OWNER", status: "ACTIVE" },
        { organizationId: orgId, userId: viewerId, role: "VIEWER", status: "ACTIVE" },
      ],
    });

    ownerToken = (
      await issueMobileSession({
        userId: ownerId,
        organizationId: orgId,
        deviceName: "Vitest9HOwner",
        platform: "ios",
      })
    ).accessToken;

    viewerToken = (
      await issueMobileSession({
        userId: viewerId,
        organizationId: orgId,
        deviceName: "Vitest9HViewer",
        platform: "ios",
      })
    ).accessToken;
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (ownerId) await prisma.user.delete({ where: { id: ownerId } }).catch(() => {});
    if (viewerId) await prisma.user.delete({ where: { id: viewerId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("enforces receiving setup, rolls out bulk fees atomically, deduplicates reruns, exposes public fee breakup, and enforces RBAC", async () => {
    // 1. DIRECT_BANK_UPI rejected before institute bank/UPI is configured
    const unconfiguredRes = await postCampusRollout(
      jsonReq(
        "http://localhost/api/v1/campus-fees/rollout",
        "POST",
        {
          campaignTitle: "B.Tech Odd Sem",
          academicTerm: "2026-27",
          feeChannel: "DIRECT_BANK_UPI",
          students: [
            {
              rollNumber: "2026CS001",
              name: "Aarav Sharma",
              email: `aarav-${Date.now()}@student.edu`,
              tuitionMinor: 15000000,
            },
          ],
        },
        ownerToken
      )
    );
    expect(unconfiguredRes.status).toBe(400);

    // 2. Configure institute UPI & Bank account
    const bankRes = await putReceivingAccounts(
      jsonReq(
        "http://localhost/api/v1/receiving-accounts",
        "PUT",
        {
          upiEnabled: true,
          upiVpa: "metroinstitute@okhdfcbank",
          upiPayeeName: "Metro Engineering Institute",
          bankTransferEnabled: true,
          bankName: "State Bank of India",
          accountHolderName: "Metro Engineering Fee Account",
          accountNumber: "309988776655",
          ifscOrRoutingCode: "SBIN0004321",
          bankCurrency: "INR",
        },
        ownerToken
      )
    );
    expect(bankRes.status).toBe(200);

    // 3. RBAC blocks VIEWER from rolling out fees
    const viewerForbiddenRes = await postCampusRollout(
      jsonReq(
        "http://localhost/api/v1/campus-fees/rollout",
        "POST",
        {
          campaignTitle: "B.Tech Odd Sem",
          academicTerm: "2026-27",
          feeChannel: "DIRECT_BANK_UPI",
          students: [
            {
              rollNumber: "2026CS999",
              name: "Unauthorized",
              email: "unauth@student.edu",
              tuitionMinor: 100000,
            },
          ],
        },
        viewerToken
      )
    );
    expect(viewerForbiddenRes.status).toBe(403);

    // 4. Owner rolls out 2 students (one with hostel + scholarship waiver)
    const studentOneEmail = `aarav-${Date.now()}@student.edu`;
    const studentTwoEmail = `diya-${Date.now()}@student.edu`;
    const rolloutRes = await postCampusRollout(
      jsonReq(
        "http://localhost/api/v1/campus-fees/rollout",
        "POST",
        {
          campaignTitle: "B.Tech Odd Sem",
          academicTerm: "2026-27",
          currency: "INR",
          allowPartial: true,
          feeChannel: "DIRECT_BANK_UPI",
          students: [
            {
              rollNumber: "2026CS001",
              name: "Aarav Sharma",
              email: studentOneEmail,
              phone: "9876543210",
              program: "B.Tech CSE",
              batch: "2026",
              tuitionMinor: 15000000,
              hostelMinor: 4000000,
              examMinor: 500000,
              waiverMinor: 2500000,
            },
            {
              rollNumber: "2026EC002",
              name: "Diya Nair",
              email: studentTwoEmail,
              program: "B.Tech ECE",
              batch: "2026",
              tuitionMinor: 15000000,
              examMinor: 500000,
            },
          ],
        },
        ownerToken
      )
    );
    expect(rolloutRes.status).toBe(201);
    const rolloutData = await rolloutRes.json();
    expect(rolloutData.createdCount).toBe(2);
    expect(rolloutData.skippedCount).toBe(0);
    expect(rolloutData.totalBilledMinor).toBe(17000000 + 15500000);

    // 5. Re-running same rollNumber skips duplicate cleanly
    const dupRolloutRes = await postCampusRollout(
      jsonReq(
        "http://localhost/api/v1/campus-fees/rollout",
        "POST",
        {
          campaignTitle: "B.Tech Odd Sem",
          academicTerm: "2026-27",
          currency: "INR",
          feeChannel: "DIRECT_BANK_UPI",
          students: [
            {
              rollNumber: "2026CS001",
              name: "Aarav Sharma",
              email: studentOneEmail,
              tuitionMinor: 15000000,
            },
          ],
        },
        ownerToken
      )
    );
    expect(dupRolloutRes.status).toBe(201);
    const dupData = await dupRolloutRes.json();
    expect(dupData.createdCount).toBe(0);
    expect(dupData.skippedCount).toBe(1);

    // 6. GET /api/v1/campus-fees lists campaign, summary, and WhatsApp reminder links
    const listRes = await getCampusFees(
      jsonReq("http://localhost/api/v1/campus-fees", "GET", undefined, ownerToken)
    );
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.campaigns).toHaveLength(1);
    expect(listData.records).toHaveLength(2);
    expect(listData.receivingReadiness.upiReady).toBe(true);

    // 7. Public /api/pay/[shortCode] returns invoiceSummary + itemized fee breakup + UPI/Bank
    const firstShortCode = rolloutData.createdRecords[0].shortCode as string;
    const pubRes = await getPublicPayLink(
      jsonReq(`http://localhost/api/pay/${firstShortCode}`, "GET"),
      { params: Promise.resolve({ shortCode: firstShortCode }) }
    );
    expect(pubRes.status).toBe(200);
    const pubData = await pubRes.json();
    expect(pubData.paymentLink.isSimulated).toBe(false);
    expect(pubData.paymentLink.invoiceSummary.rollNumber).toBe("2026CS001");
    expect(pubData.paymentLink.invoiceSummary.discountMinor).toBe(2500000);
    expect(pubData.paymentLink.invoiceSummary.items.length).toBe(3);
    expect(pubData.paymentLink.receivingChannels.upiUri).toContain("upi://pay?");

    // 8. Email reminder batch sends for all pending invoices in campaign
    const remindRes = await postCampusRemind(
      jsonReq(
        "http://localhost/api/v1/campus-fees/remind",
        "POST",
        { campaignId: rolloutData.campaignId },
        ownerToken
      )
    );
    expect(remindRes.status).toBe(200);
    const remindData = await remindRes.json();
    expect(remindData.sentCount).toBe(2);

    // 9. Export CSV fee register
    const csvRes = await exportCampusCsv(
      jsonReq("http://localhost/api/v1/campus-fees/export", "GET", undefined, ownerToken)
    );
    expect(csvRes.status).toBe(200);
    const csvBody = await csvRes.text();
    expect(csvBody).toContain("2026CS001");
    expect(csvBody).toContain("2026EC002");
    expect(csvBody).toContain(firstShortCode);
  });
});
