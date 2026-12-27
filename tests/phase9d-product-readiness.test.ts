import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  TAX_REGIME_PRESETS,
  getTaxRegimeForCountry,
} from "@nyx/financial-core";
import {
  clearFxCacheForTesting,
  convertToBaseCurrency,
  getFxRatesToBase,
  type FxRatesSnapshot,
} from "@/lib/finance/fx";
import { computeFinancialIntelligence } from "@/lib/finance/intelligence";
import {
  CSV_PRESET_TEMPLATES,
  suggestColumnMapping,
} from "@/lib/integrations/csv/parser";
import {
  clearAlertThrottleForTesting,
  sendOperationalAlert,
} from "@/lib/monitoring/alerts";
import { runScheduledJobs } from "@/lib/jobs/scheduled-runner";
import { MockCollectionAdapter } from "@/lib/integrations/mock/adapter";
import { encryptString } from "@/lib/security/encryption";
import { issueMobileSession } from "@/lib/auth-mobile";
import { GET as reportsExportGet } from "@/app/api/v1/reports/export/route";
import { GET as capabilitiesGet } from "@/app/api/v1/system/capabilities/route";

describe("Phase 9D — FX Engine, Tax Presets, CSV Mapping & SSRF Operational Alerts", () => {
  afterEach(() => {
    clearFxCacheForTesting();
    clearAlertThrottleForTesting();
    vi.restoreAllMocks();
  });

  it("fetches Frankfurter ECB rates, caches them, and converts JPY (0 dec) & INR (2 dec) to USD base accurately", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        base: "USD",
        date: "2026-12-27",
        rates: { INR: 80, EUR: 0.8, JPY: 160 },
      }),
    });

    const snap1 = await getFxRatesToBase("USD", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(snap1.source).toBe("frankfurter_ecb");
    // 1 INR = 1/80 USD = 0.0125 USD = 12_500 micros
    expect(snap1.ratesToBaseMicros.INR).toBe(12_500);
    // 1 EUR = 1/0.8 USD = 1.25 USD = 1_250_000 micros
    expect(snap1.ratesToBaseMicros.EUR).toBe(1_250_000);

    // Cached second call does not trigger HTTP fetch
    const snap2 = await getFxRatesToBase("USD", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(snap2.fetchedAt).toBe(snap1.fetchedAt);

    // ₹8,000.00 (800_000 paise) at 1/80 USD/INR -> $100.00 (10_000 cents)
    const inrToUsd = convertToBaseCurrency(800_000, "INR", snap1);
    expect(inrToUsd.convertedAmountMinor).toBe(10_000);
    expect(inrToUsd.fxSource).toBe("frankfurter_ecb");

    // ¥16,000 JPY (0 decimals) at 1/160 USD/JPY (6_250 micros) -> $100.00 (10_000 cents)
    const jpyToUsd = convertToBaseCurrency(16_000, "JPY", snap1);
    expect(jpyToUsd.convertedAmountMinor).toBe(10_000);
  });

  it("falls back safely to reference cross-rates when ECB FX upstream is unreachable", async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error("Network down"));
    const snap = await getFxRatesToBase("USD", {
      fetchImpl: failingFetch as unknown as typeof fetch,
      bypassCache: true,
    });
    expect(snap.source).toBe("static_reference_fallback");
    expect(snap.ratesToBaseMicros.USD).toBe(1_000_000);
    expect(snap.ratesToBaseMicros.EUR).toBeGreaterThan(1_000_000);
    expect(snap.ratesToBaseMicros.INR).toBeGreaterThan(0);
  });

  it("provides regional tax presets across supported global markets with a safe fallback", () => {
    expect(TAX_REGIME_PRESETS.IN?.taxName).toBe("GST");
    expect(TAX_REGIME_PRESETS.IN?.defaultRateBps).toBe(1800);
    expect(TAX_REGIME_PRESETS.GB?.taxName).toBe("VAT");
    expect(getTaxRegimeForCountry("sg").defaultRateBps).toBe(900);
    expect(getTaxRegimeForCountry("ZZ").taxName).toBe("Tax");
  });

  it("auto-maps PayPal, Square, Wise, and Indian HDFC/ICICI CSV presets cleanly", () => {
    expect(CSV_PRESET_TEMPLATES.length).toBeGreaterThanOrEqual(5);

    const paypalMap = suggestColumnMapping(
      ["Date", "Status", "Currency", "Gross", "Fee", "From Email Address", "Transaction ID"],
      "TRANSACTIONS"
    );
    expect(paypalMap.externalTransactionId).toBe("Transaction ID");
    expect(paypalMap.amount).toBe("Gross");
    expect(paypalMap.fee).toBe("Fee");
    expect(paypalMap.customerEmail).toBe("From Email Address");

    const squareMap = suggestColumnMapping(
      ["Date", "Gross Amount", "Fees", "Currency", "Payment ID", "Customer Email"],
      "TRANSACTIONS"
    );
    expect(squareMap.externalTransactionId).toBe("Payment ID");
    expect(squareMap.amount).toBe("Gross Amount");

    const indianBankMap = suggestColumnMapping(
      ["Value Date", "Narration", "Chq Ref Number", "Deposit Amount"],
      "BANK_STATEMENTS"
    );
    expect(indianBankMap.date).toBe("Value Date");
    expect(indianBankMap.description).toBe("Narration");
    expect(indianBankMap.bankReference).toBe("Chq Ref Number");
    expect(indianBankMap.amount).toBe("Deposit Amount");
  });

  it("blocks SSRF private targets, redacts secrets, and delivers valid operational alerts", async () => {
    const blocked = await sendOperationalAlert({
      event: "api.unhandled_error",
      severity: "critical",
      title: "Test Private Block",
      message: "Should be rejected",
      webhookUrlOverride: "https://127.0.0.1/slack-hook",
      bypassThrottle: true,
    });
    expect(blocked.sent).toBe(false);
    expect(blocked.reason).toContain("prohibited");

    let sentBody = "";
    const delivered = await sendOperationalAlert({
      event: "cron.reconciliation_failed",
      severity: "critical",
      title: "Reconciliation Job Failed",
      message: "Provider timeout",
      organizationId: "org_test_1",
      metadata: { apiKey: "sk_live_secret_123", provider: "stripe" },
      webhookUrlOverride: "https://hooks.slack.com/services/T000/B000/XXXX",
      dnsResolver: async () => [{ address: "54.230.10.20", family: 4 }],
      httpsSender: async ({ bodyJson }) => {
        sentBody = bodyJson;
        return { statusCode: 200, responseBody: "ok" };
      },
      bypassThrottle: true,
    });

    expect(delivered.sent).toBe(true);
    const parsed = JSON.parse(sentBody) as {
      metadata: Record<string, unknown>;
      severity: string;
    };
    expect(parsed.severity).toBe("critical");
    expect(parsed.metadata.provider).toBe("stripe");
    expect(parsed.metadata.apiKey).toBe("[REDACTED]");
    expect(sentBody).not.toContain("sk_live_secret_123");
  });
});

describe("Phase 9D — Consolidated FX Reporting, Accounting Exports, Env Diagnostics & Discrepancy Alerts (PostgreSQL)", () => {
  let orgId = "";
  let userId = "";
  let accessToken = "";
  let connectionId = "";

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Phase9DPass123!", 4);
    const user = await prisma.user.create({
      data: {
        email: `p9d-${Date.now()}@nyx.dev`,
        name: "Phase 9D Ops Owner",
        passwordHash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: {
        name: "Phase 9D Global Corp",
        slug: `p9d-${Date.now()}`,
        country: "US",
        currency: "USD",
        timezone: "America/New_York",
      },
    });
    orgId = org.id;

    await prisma.organizationMember.create({
      data: {
        organizationId: orgId,
        userId,
        role: "OWNER",
        status: "ACTIVE",
      },
    });

    const session = await issueMobileSession({
      userId,
      organizationId: orgId,
      deviceName: "Vitest",
      platform: "ios",
    });
    accessToken = session.accessToken;

    const conn = await prisma.providerConnection.create({
      data: {
        organizationId: orgId,
        provider: "RAZORPAY",
        displayName: "P9D Razorpay Sync",
        mode: "TEST",
        connectionStatus: "CONNECTED",
        lastSyncedAt: new Date(Date.now() - 60 * 60_000),
        encryptedCredentials: encryptString(
          JSON.stringify({ apiKeyId: "rzp_test_p9d", apiKeySecret: "secret" })
        ),
        capabilities: { supportsPaymentsSync: true, supportsPayoutFetch: false },
      },
    });
    connectionId = conn.id;

    await prisma.externalTransaction.createMany({
      data: [
        {
          organizationId: orgId,
          provider: "stripe",
          sourceType: "API_SYNC",
          externalTransactionId: `ch_p9d_usd_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "CARD",
          grossAmountMinor: 10_000, // $100.00
          feeMinor: 300,
          taxMinor: 0,
          netAmountMinor: 9_700,
          currency: "USD",
          status: "SUCCESSFUL",
          transactionDate: new Date("2026-12-20T12:00:00Z"),
        },
        {
          organizationId: orgId,
          provider: "razorpay",
          sourceType: "API_SYNC",
          externalTransactionId: `pay_p9d_inr_${Date.now()}`,
          transactionType: "PAYMENT",
          paymentMethod: "UPI",
          grossAmountMinor: 800_000, // ₹8,000.00
          feeMinor: 16_000, // ₹160.00
          taxMinor: 0,
          netAmountMinor: 784_000,
          currency: "INR",
          status: "SUCCESSFUL",
          transactionDate: new Date("2026-12-21T12:00:00Z"),
        },
      ],
    });

    await prisma.expense.create({
      data: {
        organizationId: orgId,
        vendor: "=SUM(1,2) MaliciousVendor",
        category: "SOFTWARE",
        amountMinor: 2_000, // €20.00
        currency: "EUR",
        expenseDate: new Date("2026-12-22T00:00:00Z"),
        paymentMethod: "CARD",
      },
    });
  });

  afterAll(async () => {
    if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it("isolates single-currency summary while computing FX consolidatedBaseSummary across USD + INR + EUR", async () => {
    const fxSnapshot: FxRatesSnapshot = {
      baseCurrency: "USD",
      ratesToBaseMicros: {
        USD: 1_000_000,
        INR: 12_500, // 1 INR = 0.0125 USD (1 USD = 80 INR)
        EUR: 1_250_000, // 1 EUR = 1.25 USD
      },
      fetchedAt: "2026-12-27T12:00:00Z",
      source: "frankfurter_ecb",
    };

    const report = await computeFinancialIntelligence({
      organizationId: orgId,
      defaultCurrency: "USD",
      range: "all",
      fxSnapshot,
    });

    // Primary USD summary strictly excludes INR & EUR
    expect(report.hasMixedCurrencies).toBe(true);
    expect(report.summary.totalCollectedMinor).toBe(10_000);
    expect(report.summary.recordedExpensesMinor).toBe(0);

    // Consolidated base summary converts USD ($100) + INR ($100 gross, $2 fee) - EUR expense ($25)
    expect(report.consolidatedBaseSummary.baseCurrency).toBe("USD");
    expect(report.consolidatedBaseSummary.totalCollectedMinor).toBe(20_000);
    expect(report.consolidatedBaseSummary.processingFeesMinor).toBe(500);
    expect(report.consolidatedBaseSummary.recordedExpensesMinor).toBe(2_500);
    expect(report.consolidatedBaseSummary.estimatedOperatingProfitMinor).toBe(17_000);
    expect(report.consolidatedBaseSummary.currencyBreakdown.length).toBe(3);
  });

  it("exports QuickBooks, Xero, Zoho, and Tally accounting CSVs cleanly with formula sanitization", async () => {
    const types = [
      "accounting_quickbooks",
      "accounting_xero",
      "accounting_zoho",
      "accounting_tally",
    ] as const;

    const bodies: Record<string, string> = {};
    for (const reportType of types) {
      const req = new NextRequest(
        `http://localhost:3000/api/v1/reports/export?type=${reportType}&range=all`,
        { headers: { authorization: `Bearer ${accessToken}` } }
      );
      const res = await reportsExportGet(req);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain("USD");
      expect(body).toContain("INR");
      bodies[reportType] = body;
    }

    // QuickBooks & Xero preserve negative numeric literals cleanly while Xero escapes Payee formula injection
    expect(bodies.accounting_quickbooks).toContain(",-20.00,EUR");
    expect(bodies.accounting_xero).toContain(`,-20.00,"'=SUM(1,2) MaliciousVendor",`);
    expect(bodies.accounting_zoho).toContain("Withdrawals,Deposits,Fees / Tax");
    expect(bodies.accounting_tally).toContain("Voucher Date,Voucher Type,Ledger Name");
  });

  it("returns non-secret environmentValid diagnostics behind org:read authentication", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/system/capabilities", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const res = await capabilitiesGet(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      environmentValid: boolean;
      environmentIssues: string[];
      capabilities: Record<string, unknown>;
    };
    expect(typeof json.environmentValid).toBe("boolean");
    expect(Array.isArray(json.environmentIssues)).toBe(true);
    expect(json.capabilities).toBeDefined();
  });

  it("emits reconciliation discrepancy Notification when scheduled cron finds unmatched transactions", async () => {
    class DiscrepancySyncAdapter extends MockCollectionAdapter {}
    const syncAdapter = new DiscrepancySyncAdapter();
    const unlinkedTxId = `tx_cron_disc_${Date.now()}`;

    syncAdapter.fetchPayments = async () => ({
      items: [
        {
          externalTransactionId: unlinkedTxId,
          externalPaymentId: `pay_disc_${Date.now()}`,
          externalPayoutRef: "po_missing_payout_999",
          paymentMethod: "CARD",
          grossAmountMinor: 5000,
          feeMinor: 150,
          taxMinor: 0,
          netAmountMinor: 4850,
          currency: "USD",
          status: "SUCCESSFUL",
          transactionDate: new Date(Date.now() - 48 * 60 * 60_000),
          isSimulated: true,
          rawData: {},
        },
      ],
      nextCursor: null,
    });

    await prisma.providerConnection.update({
      where: { id: connectionId },
      data: { lastSyncedAt: new Date(Date.now() - 60 * 60_000) },
    });

    const summary = await runScheduledJobs({
      organizationId: orgId,
      adapterFactory: () => syncAdapter,
      deliverWebhook: async () => ({
        deliveryStatus: "DELIVERED",
        httpStatus: 200,
        responseBody: '{"ok":true}',
      }),
    });

    expect(summary.providerSyncs.recordsSynced).toBeGreaterThanOrEqual(1);
    expect(summary.reconciliationRuns.organizationsProcessed).toBe(1);

    const discNotifications = await prisma.notification.findMany({
      where: {
        organizationId: orgId,
        eventType: "reconciliation.discrepancy",
      },
    });
    expect(discNotifications.length).toBeGreaterThanOrEqual(1);
  });
});
