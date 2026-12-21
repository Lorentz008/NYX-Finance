import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCsvText, suggestColumnMapping } from "@/lib/integrations/csv/parser";
import { executeCsvImport, previewCsvImport } from "@/lib/integrations/csv/importer";
import { runOrganizationReconciliation } from "@/lib/reconciliation/engine";
import { prisma } from "@/lib/prisma";

describe("Phase 4 — RFC-4180 CSV Parser & Preview", () => {
  it("parses UTF-8 BOM, quoted commas, and escaped quotes accurately", () => {
    const csv =
      '\uFEFFid,amount,currency,notes\r\ntx_1,"120.50",USD,"Retainer, ""Phase 1"""\r\ntx_2,500,JPY,Hardware\r\n';
    const doc = parseCsvText(csv);
    expect(doc.headers).toEqual(["id", "amount", "currency", "notes"]);
    expect(doc.rows).toHaveLength(2);
    expect(doc.rows[0]?.notes).toBe('Retainer, "Phase 1"');
    expect(doc.rows[1]?.currency).toBe("JPY");

    const map = suggestColumnMapping(doc.headers, "TRANSACTIONS");
    expect(map.externalTransactionId).toBe("id");
    expect(map.amount).toBe("amount");
    expect(map.currency).toBe("currency");
  });

  it("validates currency precision cleanly in dry-run preview", () => {
    const csv = "id,amount,currency\ntx_ok,1500,JPY\ntx_bad,12.5,JPY\n";
    const res = previewCsvImport({
      rawCsv: csv,
      importDomain: "TRANSACTIONS",
      currencyFallback: "USD",
    });
    expect(res.totalRows).toBe(2);
    expect(res.sampleErrors).toHaveLength(1);
    expect(res.sampleErrors[0]?.rowNumber).toBe(3);
  });
});

describe("Phase 4 — CSV Imports, 5-Stage Bank Verification & Reconciliation (PostgreSQL)", () => {
  let orgAId = "";
  let orgBId = "";

  beforeAll(async () => {
    const orgA = await prisma.organization.create({
      data: {
        name: "Phase 4 FinOps Corp",
        slug: `p4-finops-${Date.now()}`,
        country: "US",
        currency: "USD",
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        name: "Phase 4 Tenant B",
        slug: `p4-tenant-b-${Date.now()}`,
        country: "GB",
        currency: "GBP",
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
  });

  afterAll(async () => {
    if (orgAId) await prisma.organization.delete({ where: { id: orgAId } }).catch(() => {});
    if (orgBId) await prisma.organization.delete({ where: { id: orgBId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("imports CSV rows, skips duplicates, captures row errors, and upgrades payouts on bank statement match", async () => {
    const txCsv = [
      "transaction_id,payout_id,amount,fee,currency,status,provider,date",
      "ch_p4_1,po_p4_1,100.00,3.00,USD,succeeded,stripe,2026-12-10T10:00:00Z",
      "ch_p4_2,po_p4_1,200.00,6.00,USD,succeeded,stripe,2026-12-10T12:00:00Z",
      "ch_bad,,INVALID,0,USD,succeeded,stripe,2026-12-10T12:00:00Z",
    ].join("\n");

    const first = await executeCsvImport({
      organizationId: orgAId,
      fileName: "stripe-dec.csv",
      rawCsv: txCsv,
      importDomain: "TRANSACTIONS",
      currencyFallback: "USD",
    });
    expect(first.importedFile.importStatus).toBe("PARTIAL");
    expect(first.importedFile.successfulRows).toBe(2);
    expect(first.importedFile.failedRows).toBe(1);
    expect(first.errors).toHaveLength(1);

    // Re-import exact same valid rows -> must detect duplicates
    const second = await executeCsvImport({
      organizationId: orgAId,
      fileName: "stripe-dec-reupload.csv",
      rawCsv: [
        "transaction_id,payout_id,amount,fee,currency,status,provider,date",
        "ch_p4_1,po_p4_1,100.00,3.00,USD,succeeded,stripe,2026-12-10T10:00:00Z",
        "ch_p4_2,po_p4_1,200.00,6.00,USD,succeeded,stripe,2026-12-10T12:00:00Z",
      ].join("\n"),
      importDomain: "TRANSACTIONS",
      currencyFallback: "USD",
    });
    expect(second.importedFile.duplicateRows).toBe(2);
    expect(second.importedFile.successfulRows).toBe(0);

    // Import matching settlement payout po_p4_1 (net 97 + 194 = 291.00)
    const payoutRes = await executeCsvImport({
      organizationId: orgAId,
      fileName: "payouts.csv",
      rawCsv:
        "payout_id,amount,fee,net,currency,status,provider,date\npo_p4_1,300.00,9.00,291.00,USD,SETTLED,stripe,2026-12-11T09:00:00Z\n",
      importDomain: "PAYOUTS",
      currencyFallback: "USD",
    });
    expect(payoutRes.importedFile.successfulRows).toBe(1);

    const preBank = await prisma.externalPayout.findUnique({
      where: {
        organizationId_provider_externalPayoutId: {
          organizationId: orgAId,
          provider: "stripe",
          externalPayoutId: "po_p4_1",
        },
      },
    });
    expect(preBank?.settlementStage).toBe("SETTLEMENT_COMPLETED");

    // Bank statement CSV confirming po_p4_1 settled for 291.00 -> BANK_VERIFIED
    const bankRes = await executeCsvImport({
      organizationId: orgAId,
      fileName: "bank-credits.csv",
      rawCsv: "bank_reference,amount,currency,date\npo_p4_1,291.00,USD,2026-12-12T08:00:00Z\n",
      importDomain: "BANK_STATEMENTS",
      currencyFallback: "USD",
    });
    expect(bankRes.importedFile.successfulRows).toBe(1);

    const postBank = await prisma.externalPayout.findUnique({
      where: { id: preBank!.id },
    });
    expect(postBank?.settlementStage).toBe("BANK_VERIFIED");
    expect(postBank?.bankVerifiedAt).not.toBeNull();

    // Expense CSV import
    const expRes = await executeCsvImport({
      organizationId: orgAId,
      fileName: "expenses.csv",
      rawCsv:
        "vendor,category,amount,tax,currency,date,description\nAWS,SOFTWARE,145.00,0,USD,2026-12-05,Hosting\n",
      importDomain: "EXPENSES",
      currencyFallback: "USD",
    });
    expect(expRes.importedFile.successfulRows).toBe(1);
  });

  it("reconciles exact grouped payouts, flags amount/aging discrepancies, and routes candidates to review", async () => {
    // Add an aged unlinked payment (15 days old) -> MISSING_PAYOUT discrepancy
    await prisma.externalTransaction.create({
      data: {
        organizationId: orgAId,
        provider: "razorpay",
        sourceType: "API_SYNC",
        externalTransactionId: "pay_aged_missing_01",
        grossAmountMinor: 50000,
        feeMinor: 1000,
        netAmountMinor: 49000,
        currency: "INR",
        status: "SUCCESSFUL",
        transactionDate: new Date(Date.now() - 15 * 86_400_000),
      },
    });

    // Add a composite candidate without payout ref + matching window payout -> UNDER_REVIEW
    const now = new Date();
    await prisma.externalTransaction.create({
      data: {
        organizationId: orgAId,
        provider: "razorpay",
        sourceType: "API_SYNC",
        externalTransactionId: "pay_cand_1",
        grossAmountMinor: 10000,
        feeMinor: 200,
        netAmountMinor: 9800,
        currency: "INR",
        status: "SUCCESSFUL",
        transactionDate: new Date(now.getTime() - 2 * 86_400_000),
      },
    });
    await prisma.externalPayout.create({
      data: {
        organizationId: orgAId,
        provider: "razorpay",
        externalPayoutId: "setl_cand_1",
        grossAmountMinor: 10000,
        feeMinor: 200,
        netAmountMinor: 9800,
        currency: "INR",
        payoutStatus: "SETTLED",
        settlementStage: "SETTLEMENT_COMPLETED",
        initiatedAt: now,
      },
    });

    const run = await runOrganizationReconciliation(orgAId);
    expect(run.matchedCount).toBe(2); // ch_p4_1 & ch_p4_2 exact ref matched po_p4_1
    expect(run.discrepancyCount).toBe(1); // pay_aged_missing_01 MISSING_PAYOUT

    const matches = await prisma.reconciliationMatch.findMany({
      where: { reconciliationRunId: run.id },
      include: { externalTransaction: true },
    });

    const agedMatch = matches.find(
      (m) => m.externalTransaction.externalTransactionId === "pay_aged_missing_01"
    );
    expect(agedMatch?.discrepancyType).toBe("MISSING_PAYOUT");

    const candMatch = matches.find(
      (m) => m.externalTransaction.externalTransactionId === "pay_cand_1"
    );
    expect(candMatch?.matchStatus).toBe("UNDER_REVIEW");

    // Org B tenant isolation
    const orgBRuns = await prisma.reconciliationRun.findMany({
      where: { organizationId: orgBId },
    });
    expect(orgBRuns).toHaveLength(0);
  });
});
