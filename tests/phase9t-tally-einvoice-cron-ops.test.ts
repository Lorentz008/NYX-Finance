import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { issueMobileSession } from "@/lib/auth-mobile";
import { GET as exportReport } from "@/app/api/v1/reports/export/route";
import { POST as runCronNow } from "@/app/api/v1/cron/run-now/route";
import {
  GET as getOpsStatus,
  PUT as putOpsAlertWebhook,
} from "@/app/api/v1/ops/status/route";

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

describe("Phase 9T — Tally XML, NIC GST e-Invoice IRP JSON, Manual Cron Sweep & Ops Diagnostics (PostgreSQL)", () => {
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let orgId = "";
  let ownerToken = "";

  beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const pw = await bcrypt.hash("NyxOps!9t", 10);

    const user = await prisma.user.create({
      data: {
        name: "Finance Controller",
        email: `ops-9t-${stamp}@nyxtest.dev`,
        passwordHash: pw,
        emailVerified: new Date(),
      },
    });
    createdUserIds.push(user.id);

    const org = await prisma.organization.create({
      data: {
        name: "Shubhika Bridal & Craft LLP",
        legalName: "Shubhika Bridal & Craft LLP",
        slug: `shubhika-9t-${stamp}`,
        country: "IN",
        currency: "INR",
        gstin: "27AABCP4321D1Z5",
        address: { line1: "Kala Ghoda, Fort", city: "Mumbai", postalCode: "400001" },
        members: { create: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
      },
    });
    orgId = org.id;
    createdOrgIds.push(org.id);

    const sess = await issueMobileSession({
      userId: user.id,
      organizationId: orgId,
      deviceName: "Vitest",
      platform: "ios",
    });
    ownerToken = sess.accessToken;

    const cust = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: "Delhi Boutique Buyer",
        email: `delhi-buyer-${stamp}@nyxtest.dev`,
        taxId: "07AAACP1111A1Z1", // Delhi state 07 != Seller state 27 -> IGST!
      },
    });

    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: orgId,
          customerId: cust.id,
          provider: "razorpay",
          externalTransactionId: `pay_xml_9t_${stamp}&<>`,
          externalPayoutRef: "UTR9T12345",
          transactionType: "PAYMENT",
          paymentMethod: "UPI",
          grossAmountMinor: 1_180_000,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: 1_180_000,
          currency: "INR",
          status: "SUCCESSFUL",
          transactionDate: new Date(),
        },
        {
          organizationId: orgId,
          provider: "direct_upi",
          sourceType: "CUSTOMER_UTR",
          externalTransactionId: `UTR_PEND_9T_${stamp}`,
          transactionType: "PAYMENT",
          paymentMethod: "UPI",
          grossAmountMinor: 500_000,
          netAmountMinor: 500_000,
          currency: "INR",
          status: "PENDING",
          transactionDate: new Date(),
        },
      ],
    });

    await prisma.expense.create({
      data: {
        organizationId: orgId,
        vendor: "Surat Zari & Silk",
        category: "OPERATIONS",
        amountMinor: 250_000,
        taxMinor: 12_500,
        currency: "INR",
        expenseDate: new Date(),
        description: "Raw silk spool batch",
      },
    });

    await prisma.invoice.create({
      data: {
        organizationId: orgId,
        customerId: cust.id,
        invoiceNumber: `INV-9T-${stamp.toUpperCase()}`,
        subtotalMinor: 1_000_000, // INR 10,000
        taxMinor: 180_000, // INR 1,800 (18% GST)
        amountMinor: 1_180_000,
        currency: "INR",
        status: "OVERDUE",
        invoiceStatus: "OVERDUE",
        dueAt: new Date(Date.now() - 86_400_000),
        items: {
          create: {
            organizationId: orgId,
            description: "Hand-Embroidered Bridal Dupatta",
            quantityMilli: 1000,
            unitPriceMinor: 1_000_000,
            taxRateBps: 1800,
            taxMinor: 180_000,
            lineTotalMinor: 1_180_000,
          },
        },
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

  it("exports valid TallyPrime XML vouchers with XML escaping", async () => {
    const res = await exportReport(
      jsonReq(
        "http://localhost/api/v1/reports/export?type=accounting_tally_xml&range=all",
        "GET",
        undefined,
        ownerToken
      )
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/xml");
    const xml = await res.text();
    expect(xml).toContain("<TALLYREQUEST>Import Data</TALLYREQUEST>");
    expect(xml).toContain('<VOUCHER VCHTYPE="Receipt" ACTION="Create">');
    expect(xml).toContain('<VOUCHER VCHTYPE="Payment" ACTION="Create">');
    expect(xml).toContain("Shubhika Bridal &amp; Craft LLP");
    expect(xml).toContain("&amp;&lt;&gt;"); // Escaped transaction ID
  });

  it("exports NIC IRP v1.03 GST e-Invoice JSON with accurate IGST split for interstate buyer", async () => {
    const res = await exportReport(
      jsonReq(
        "http://localhost/api/v1/reports/export?type=gst_einvoice_json&range=all",
        "GET",
        undefined,
        ownerToken
      )
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const list = (await res.json()) as Array<{
      Version: string;
      TranDtls: { SupTyp: string };
      SellerDtls: { Gstin: string; Stcd: string };
      BuyerDtls: { Gstin: string; Stcd: string };
      ValDtls: { AssVal: number; CgstVal: number; SgstVal: number; IgstVal: number; TotInvVal: number };
    }>;
    expect(list.length).toBe(1);
    const inv = list[0]!;
    expect(inv.Version).toBe("1.03");
    expect(inv.TranDtls.SupTyp).toBe("B2B");
    expect(inv.SellerDtls.Gstin).toBe("27AABCP4321D1Z5");
    expect(inv.BuyerDtls.Stcd).toBe("07");
    expect(inv.ValDtls.AssVal).toBe(10000);
    expect(inv.ValDtls.CgstVal).toBe(0);
    expect(inv.ValDtls.SgstVal).toBe(0);
    expect(inv.ValDtls.IgstVal).toBe(1800);
    expect(inv.ValDtls.TotInvVal).toBe(11800);
  });

  it("runs manual tenant cron sweep and surfaces live Ops metrics + SSRF-safe alert webhook setup", async () => {
    const sweepRes = await runCronNow(
      jsonReq("http://localhost/api/v1/cron/run-now", "POST", {}, ownerToken)
    );
    expect(sweepRes.status).toBe(200);
    const sweepJson = await sweepRes.json();
    expect(sweepJson.ok).toBe(true);
    expect(sweepJson.summary).toBeDefined();

    // Block loopback SSRF in workspace alert webhook
    const ssrfRes = await putOpsAlertWebhook(
      jsonReq(
        "http://localhost/api/v1/ops/status",
        "PUT",
        { alertWebhookUrl: "https://127.0.0.1/hook" },
        ownerToken
      )
    );
    expect(ssrfRes.status).toBe(400);

    const statusRes = await getOpsStatus(
      jsonReq("http://localhost/api/v1/ops/status", "GET", undefined, ownerToken)
    );
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.metrics.pendingCustomerUtrs).toBe(1);
    expect(statusJson.metrics.overdueInvoices).toBe(1);
  });
});
