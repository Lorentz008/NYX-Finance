import type {
  BillingInterval,
  DisputeStatus,
  PaymentLinkStatus,
  PaymentMethod,
  PaymentStatus,
  PayoutMode,
  PayoutStatus,
  Prisma,
  SubscriptionStatus,
} from "@prisma/client";
import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { calculatePlatformFeeMinor, calculateTaxMinor } from "@/lib/money";
import {
  generateApiKey,
  generateShortCode,
  generateUtr,
  generateWebhookSecret,
  signWebhookPayload,
} from "@/lib/crypto";
import { encryptWebhookSecretForStorage } from "@/lib/payment-engine/webhook-secrets";

function daysAgo(days: number, hoursOffset = 0): Date {
  return new Date(Date.now() - days * 86_400_000 - hoursOffset * 3_600_000);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 86_400_000);
}

export async function provisionDemoOrganization(params: {
  userId: string;
  userEmail: string;
  orgName?: string;
  slugPrefix?: string;
}) {
  const baseSlug = (params.slugPrefix || "nyx-demo")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-|-$/g, "");
  const uniqueSlug = `${baseSlug}-${crypto.randomBytes(3).toString("hex")}`;

  const org = await prisma.organization.create({
    data: {
      name: params.orgName || "Apex Digital Commerce (Demo)",
      slug: uniqueSlug,
      businessType: "SaaS & Digital Commerce",
      website: "https://demo.nyxpay.dev",
      supportEmail: params.userEmail,
      country: "IN",
      currency: "INR",
      mode: "TEST",
      isDemo: true,
      members: {
        create: {
          userId: params.userId,
          role: "OWNER",
          status: "ACTIVE",
        },
      },
    },
  });

  await prisma.user.update({
    where: { id: params.userId },
    data: { activeOrganizationId: org.id },
  });

  // 1. Seed Customers
  const customerInputs = [
    { name: "Aarav Mehta", email: "aarav.mehta@acmelabs.in", phone: "+91 98201 11223", segment: "Enterprise" },
    { name: "Diya Sharma", email: "diya@novastudio.co", phone: "+91 98112 33445", segment: "Enterprise" },
    { name: "Rohan Kulkarni", email: "rohan@kulkarniretail.in", phone: "+91 97654 22119", segment: "Growth" },
    { name: "Ananya Iyer", email: "ananya.iyer@cloudscale.io", phone: "+91 99001 88776", segment: "Growth" },
    { name: "Kabir Verma", email: "kabir@vermalogistics.com", phone: "+91 98331 55442", segment: "Startup" },
    { name: "Meera Nair", email: "meera@nairhealth.org", phone: "+91 94471 66778", segment: "Growth" },
    { name: "Siddharth Rao", email: "sid.rao@fincraft.dev", phone: "+91 96111 90807", segment: "Standard" },
    { name: "Ishita Bose", email: "ishita@bosemedia.in", phone: "+91 98300 41234", segment: "Startup" },
  ];

  const customers = await Promise.all(
    customerInputs.map((c, idx) =>
      prisma.customer.create({
        data: {
          organizationId: org.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          segment: c.segment,
          notes: "Demo customer profile seeded for NYX testing.",
          createdAt: daysAgo(55 - idx * 4),
        },
      })
    )
  );

  // 2. Seed Subscription Plans & Subscriptions
  const planInputs: Array<{
    name: string;
    description: string;
    amountMinor: number;
    interval: BillingInterval;
    trialDays: number;
  }> = [
    {
      name: "NYX Starter Monthly (Demo)",
      description: "Core payment links and checkout telemetry for growing teams.",
      amountMinor: 299900,
      interval: "MONTHLY",
      trialDays: 14,
    },
    {
      name: "NYX Growth Quarterly (Demo)",
      description: "Automated payouts, smart routing, and advanced reconciliation.",
      amountMinor: 1499900,
      interval: "QUARTERLY",
      trialDays: 7,
    },
    {
      name: "NYX Enterprise Annual (Demo)",
      description: "Dedicated settlement cycles, team RBAC, and SLA reporting.",
      amountMinor: 9999900,
      interval: "ANNUAL",
      trialDays: 0,
    },
  ];

  const plans = await Promise.all(
    planInputs.map((p) =>
      prisma.subscriptionPlan.create({
        data: {
          organizationId: org.id,
          name: p.name,
          description: p.description,
          amountMinor: p.amountMinor,
          currency: "INR",
          interval: p.interval,
          trialDays: p.trialDays,
          active: true,
        },
      })
    )
  );

  const subConfigs: Array<{
    planIdx: number;
    custIdx: number;
    status: SubscriptionStatus;
    daysBack: number;
  }> = [
    { planIdx: 2, custIdx: 0, status: "ACTIVE", daysBack: 45 },
    { planIdx: 1, custIdx: 1, status: "ACTIVE", daysBack: 30 },
    { planIdx: 0, custIdx: 2, status: "ACTIVE", daysBack: 18 },
    { planIdx: 0, custIdx: 3, status: "TRIALING", daysBack: 5 },
    { planIdx: 1, custIdx: 4, status: "PAST_DUE", daysBack: 35 },
    { planIdx: 0, custIdx: 5, status: "CANCELLED", daysBack: 40 },
  ];

  const subscriptions = await Promise.all(
    subConfigs.map((sc) =>
      prisma.subscription.create({
        data: {
          organizationId: org.id,
          planId: plans[sc.planIdx]!.id,
          customerId: customers[sc.custIdx]!.id,
          status: sc.status,
          currentPeriodStart: daysAgo(sc.daysBack),
          currentPeriodEnd: daysFromNow(30 - (sc.daysBack % 25)),
          nextBillingAt:
            sc.status === "CANCELLED" ? null : daysFromNow(30 - (sc.daysBack % 25)),
          cancelledAt: sc.status === "CANCELLED" ? daysAgo(7) : null,
          isSimulated: true,
          mandateType: "SIMULATED_MANDATE",
        },
      })
    )
  );

  // 3. Seed Settlements (2 settled batches, 1 pending batch)
  const settledBatch1 = await prisma.settlement.create({
    data: {
      organizationId: org.id,
      utr: generateUtr("NYXSET"),
      grossMinor: 4250000,
      feeMinor: 61200,
      taxMinor: 11016,
      netMinor: 4177784,
      currency: "INR",
      status: "SETTLED",
      paymentCount: 8,
      periodStart: daysAgo(45),
      periodEnd: daysAgo(30),
      settledAt: daysAgo(28),
      isSimulated: true,
    },
  });

  const settledBatch2 = await prisma.settlement.create({
    data: {
      organizationId: org.id,
      utr: generateUtr("NYXSET"),
      grossMinor: 3820000,
      feeMinor: 53400,
      taxMinor: 9612,
      netMinor: 3756988,
      currency: "INR",
      status: "SETTLED",
      paymentCount: 7,
      periodStart: daysAgo(27),
      periodEnd: daysAgo(12),
      settledAt: daysAgo(10),
      isSimulated: true,
    },
  });

  // 4. Seed 28 Orders & Payments over the past 50 days
  const paymentTemplates: Array<{
    custIdx: number;
    amountMinor: number;
    method: PaymentMethod;
    status: PaymentStatus;
    daysBack: number;
    desc: string;
    settlementId?: string | null;
    subIdx?: number;
    refundedMinor?: number;
  }> = [
    { custIdx: 0, amountMinor: 9999900, method: "NET_BANKING", status: "CAPTURED", daysBack: 45, desc: "Enterprise Annual License", settlementId: settledBatch1.id, subIdx: 0 },
    { custIdx: 1, amountMinor: 1499900, method: "CARD_CREDIT", status: "CAPTURED", daysBack: 42, desc: "Growth Quarterly Plan", settlementId: settledBatch1.id, subIdx: 1 },
    { custIdx: 2, amountMinor: 485000, method: "UPI", status: "CAPTURED", daysBack: 40, desc: "Inventory POS Checkout", settlementId: settledBatch1.id },
    { custIdx: 3, amountMinor: 1290000, method: "CARD_CREDIT", status: "CAPTURED", daysBack: 38, desc: "Cloud Infrastructure Credits", settlementId: settledBatch1.id },
    { custIdx: 4, amountMinor: 640000, method: "UPI", status: "FAILED", daysBack: 36, desc: "Fleet Tracking Top-up" },
    { custIdx: 5, amountMinor: 890000, method: "CARD_DEBIT", status: "CAPTURED", daysBack: 34, desc: "Diagnostic Lab Billing", settlementId: settledBatch1.id },
    { custIdx: 6, amountMinor: 325000, method: "WALLET", status: "CAPTURED", daysBack: 32, desc: "API Usage Bundle", settlementId: settledBatch1.id },
    { custIdx: 7, amountMinor: 750000, method: "INTERNATIONAL", status: "CAPTURED", daysBack: 30, desc: "Cross-border Media Licensing", settlementId: settledBatch1.id },
    { custIdx: 0, amountMinor: 2450000, method: "CARD_CREDIT", status: "CAPTURED", daysBack: 26, desc: "Custom Integration Retainer", settlementId: settledBatch2.id },
    { custIdx: 1, amountMinor: 560000, method: "UPI", status: "REFUNDED", daysBack: 24, desc: "Studio Workshop Ticket", refundedMinor: 560000 },
    { custIdx: 2, amountMinor: 1120000, method: "NET_BANKING", status: "CAPTURED", daysBack: 22, desc: "Wholesale Invoice #408", settlementId: settledBatch2.id },
    { custIdx: 3, amountMinor: 299900, method: "UPI", status: "CAPTURED", daysBack: 20, desc: "Monthly SaaS Seat Expansion", settlementId: settledBatch2.id },
    { custIdx: 4, amountMinor: 450000, method: "CARD_DEBIT", status: "FAILED", daysBack: 19, desc: "Dispatch Subscription Renewal" },
    { custIdx: 5, amountMinor: 1875000, method: "CARD_CREDIT", status: "PARTIALLY_REFUNDED", daysBack: 17, desc: "Annual Equipment Order", settlementId: settledBatch2.id, refundedMinor: 475000 },
    { custIdx: 6, amountMinor: 920000, method: "UPI", status: "CAPTURED", daysBack: 15, desc: "Developer Portal Add-on", settlementId: settledBatch2.id },
    { custIdx: 7, amountMinor: 615000, method: "WALLET", status: "CAPTURED", daysBack: 13, desc: "Campaign Boost Pack", settlementId: settledBatch2.id },
    { custIdx: 0, amountMinor: 3150000, method: "CARD_CREDIT", status: "CAPTURED", daysBack: 9, desc: "Q4 API Volume Tier" },
    { custIdx: 1, amountMinor: 840000, method: "UPI", status: "CAPTURED", daysBack: 8, desc: "Design Systems Suite" },
    { custIdx: 2, amountMinor: 299900, method: "UPI", status: "CAPTURED", daysBack: 7, desc: "Starter Monthly Renewal", subIdx: 2 },
    { custIdx: 3, amountMinor: 1620000, method: "INTERNATIONAL", status: "CAPTURED", daysBack: 6, desc: "Global Edge Bandwidth" },
    { custIdx: 4, amountMinor: 540000, method: "NET_BANKING", status: "FAILED", daysBack: 5, desc: "Shipment Escrow Deposit" },
    { custIdx: 5, amountMinor: 1180000, method: "UPI", status: "CAPTURED", daysBack: 4, desc: "Telehealth Consultation Pack" },
    { custIdx: 6, amountMinor: 730000, method: "CARD_DEBIT", status: "CAPTURED", daysBack: 3, desc: "Analytics Export Pack" },
    { custIdx: 7, amountMinor: 1490000, method: "CARD_CREDIT", status: "AUTHORIZED", daysBack: 2, desc: "Pre-authorized Ad Spend" },
    { custIdx: 0, amountMinor: 2150000, method: "UPI", status: "CAPTURED", daysBack: 1, desc: "Enterprise Webhook Burst" },
    { custIdx: 1, amountMinor: 495000, method: "WALLET", status: "CAPTURED", daysBack: 1, desc: "Asset Licensing Renewal" },
    { custIdx: 3, amountMinor: 985000, method: "UPI", status: "CAPTURED", daysBack: 0, desc: "Realtime Fraud Screening" },
    { custIdx: 2, amountMinor: 375000, method: "CARD_CREDIT", status: "PENDING", daysBack: 0, desc: "Awaiting 3DS Confirmation" },
  ];

  const createdPayments = [];
  for (let i = 0; i < paymentTemplates.length; i++) {
    const tpl = paymentTemplates[i]!;
    const cust = customers[tpl.custIdx]!;
    const createdAt = daysAgo(tpl.daysBack, (i * 3) % 12);
    const feeMinor =
      tpl.status === "CAPTURED" || tpl.status === "PARTIALLY_REFUNDED" || tpl.status === "REFUNDED"
        ? calculatePlatformFeeMinor(tpl.amountMinor, tpl.method)
        : 0;
    const taxMinor = feeMinor > 0 ? calculateTaxMinor(feeMinor) : 0;

    const order = await prisma.order.create({
      data: {
        organizationId: org.id,
        customerId: cust.id,
        receipt: `rcpt_demo_${1001 + i}`,
        amountMinor: tpl.amountMinor,
        amountPaidMinor:
          tpl.status === "CAPTURED" || tpl.status === "PARTIALLY_REFUNDED" || tpl.status === "REFUNDED"
            ? tpl.amountMinor
            : 0,
        currency: "INR",
        status:
          tpl.status === "CAPTURED" || tpl.status === "PARTIALLY_REFUNDED" || tpl.status === "REFUNDED"
            ? "PAID"
            : tpl.status === "FAILED"
              ? "ATTEMPTED"
              : "CREATED",
        description: tpl.desc,
        providerOrderId: `order_mock_seed_${1001 + i}`,
        createdAt,
      },
    });

    const safeMethodDetails: Record<string, string> =
      tpl.method === "UPI"
        ? { vpaMasked: `${cust.name.split(" ")[0]?.toLowerCase() ?? "user"}***@okaxis` }
        : tpl.method === "CARD_CREDIT" || tpl.method === "CARD_DEBIT"
          ? { brand: i % 2 === 0 ? "Visa" : "Mastercard", last4: String(4242 + i).slice(-4) }
          : tpl.method === "NET_BANKING"
            ? { bankName: i % 2 === 0 ? "HDFC Bank" : "ICICI Bank" }
            : tpl.method === "WALLET"
              ? { walletName: "NYX Wallet Demo" }
              : { brand: "Amex Global", last4: "8819" };

    const payment = await prisma.payment.create({
      data: {
        organizationId: org.id,
        orderId: order.id,
        customerId: cust.id,
        subscriptionId: tpl.subIdx !== undefined ? subscriptions[tpl.subIdx]?.id : null,
        settlementId: tpl.settlementId ?? null,
        amountMinor: tpl.amountMinor,
        refundedMinor: tpl.refundedMinor ?? 0,
        feeMinor,
        taxMinor,
        currency: "INR",
        status: tpl.status,
        method: tpl.method,
        provider: "mock",
        providerPaymentId: `pay_mock_seed_${1001 + i}`,
        description: tpl.desc,
        failureCode: tpl.status === "FAILED" ? "BANK_DECLINE_DEMO" : null,
        failureReason:
          tpl.status === "FAILED" ? "Simulated issuer decline in demo dataset." : null,
        isSimulated: true,
        safeMethodDetails: safeMethodDetails as Prisma.InputJsonValue,
        capturedAt:
          tpl.status === "CAPTURED" || tpl.status === "PARTIALLY_REFUNDED" || tpl.status === "REFUNDED"
            ? createdAt
            : null,
        createdAt,
      },
    });

    await prisma.paymentAttempt.create({
      data: {
        organizationId: org.id,
        paymentId: payment.id,
        attemptNumber: 1,
        method: tpl.method,
        status: tpl.status,
        providerRef: payment.providerPaymentId,
        errorCode: payment.failureCode,
        errorMessage: payment.failureReason,
        latencyMs: 42 + ((i * 19) % 90),
        createdAt,
      },
    });

    createdPayments.push(payment);
  }

  // 5. Seed Refunds
  const refundedPay = createdPayments.find((p) => p.status === "REFUNDED");
  const partialRefundPay = createdPayments.find((p) => p.status === "PARTIALLY_REFUNDED");
  if (refundedPay) {
    await prisma.refund.create({
      data: {
        organizationId: org.id,
        paymentId: refundedPay.id,
        amountMinor: refundedPay.amountMinor,
        currency: "INR",
        reason: "Workshop rescheduled — full refund requested",
        status: "PROCESSED",
        speed: "instant",
        providerRefundId: `rfnd_mock_${crypto.randomBytes(5).toString("hex")}`,
        isSimulated: true,
        processedAt: daysAgo(21),
        createdAt: daysAgo(22),
      },
    });
  }
  if (partialRefundPay) {
    await prisma.refund.create({
      data: {
        organizationId: org.id,
        paymentId: partialRefundPay.id,
        amountMinor: 475000,
        currency: "INR",
        reason: "Partial accessory return",
        status: "PROCESSED",
        speed: "normal",
        providerRefundId: `rfnd_mock_${crypto.randomBytes(5).toString("hex")}`,
        isSimulated: true,
        processedAt: daysAgo(15),
        createdAt: daysAgo(16),
      },
    });
  }

  // 6. Seed Payment Links
  const linkConfigs: Array<{
    title: string;
    desc: string;
    amountMinor: number;
    status: PaymentLinkStatus;
    allowPartial: boolean;
    clicks: number;
    custIdx: number;
    amountPaidMinor?: number;
    expiresInDays?: number;
  }> = [
    {
      title: "Enterprise Onboarding Retainer",
      desc: "Phase 1 API integration & sandbox setup fee (Demo)",
      amountMinor: 2500000,
      status: "ACTIVE",
      allowPartial: true,
      clicks: 14,
      custIdx: 0,
      expiresInDays: 21,
    },
    {
      title: "Cloud Credits Top-Up",
      desc: "Prepaid monthly compute allocation",
      amountMinor: 750000,
      status: "PARTIALLY_PAID",
      amountPaidMinor: 350000,
      allowPartial: true,
      clicks: 9,
      custIdx: 3,
      expiresInDays: 14,
    },
    {
      title: "Q4 Advisory Invoice #NYX-204",
      desc: "Quarterly fintech advisory services",
      amountMinor: 1200000,
      status: "PAID",
      amountPaidMinor: 1200000,
      allowPartial: false,
      clicks: 4,
      custIdx: 1,
      expiresInDays: 30,
    },
    {
      title: "Event Sponsorship Slot",
      desc: "Partner booth reservation",
      amountMinor: 500000,
      status: "EXPIRED",
      allowPartial: false,
      clicks: 22,
      custIdx: 7,
      expiresInDays: -4,
    },
  ];

  for (const lc of linkConfigs) {
    const cust = customers[lc.custIdx]!;
    await prisma.paymentLink.create({
      data: {
        organizationId: org.id,
        customerId: cust.id,
        shortCode: generateShortCode("pay"),
        title: lc.title,
        description: lc.desc,
        amountMinor: lc.amountMinor,
        amountPaidMinor: lc.amountPaidMinor ?? 0,
        currency: "INR",
        allowPartial: lc.allowPartial,
        status: lc.status,
        clicks: lc.clicks,
        customerName: cust.name,
        customerEmail: cust.email,
        customerPhone: cust.phone,
        expiresAt: daysFromNow(lc.expiresInDays ?? 14),
        isSimulated: true,
      },
    });
  }

  // 7. Seed Beneficiaries & Payouts
  const beneficiaries = await Promise.all([
    prisma.beneficiary.create({
      data: {
        organizationId: org.id,
        name: "Northstar Cloud Services Pvt Ltd",
        email: "billing@northstarcloud.in",
        accountType: "BANK_ACCOUNT",
        accountMask: "XXXX XXXX 4821",
        ifscCode: "HDFC0001204",
        bankName: "HDFC Bank",
        verified: true,
      },
    }),
    prisma.beneficiary.create({
      data: {
        organizationId: org.id,
        name: "Priya Deshmukh (Design Partner)",
        email: "priya@studiocraft.in",
        accountType: "UPI_VPA",
        accountMask: "priya***@okicici",
        bankName: "ICICI Bank UPI",
        verified: true,
      },
    }),
    prisma.beneficiary.create({
      data: {
        organizationId: org.id,
        name: "Apex Fulfillment Warehouse",
        email: "accounts@apexfulfill.in",
        accountType: "BANK_ACCOUNT",
        accountMask: "XXXX XXXX 9103",
        ifscCode: "SBIN0004192",
        bankName: "State Bank of India",
        verified: true,
      },
    }),
  ]);

  const payoutConfigs: Array<{
    benIdx: number;
    amountMinor: number;
    mode: PayoutMode;
    purpose: string;
    status: PayoutStatus;
    daysBack: number;
    failureReason?: string;
  }> = [
    { benIdx: 0, amountMinor: 1850000, mode: "NEFT", purpose: "vendor_invoice", status: "PROCESSED", daysBack: 14 },
    { benIdx: 1, amountMinor: 420000, mode: "UPI", purpose: "contractor_payout", status: "PROCESSED", daysBack: 8 },
    { benIdx: 2, amountMinor: 960000, mode: "IMPS", purpose: "logistics_settlement", status: "PROCESSING", daysBack: 1 },
    { benIdx: 0, amountMinor: 540000, mode: "IMPS", purpose: "cloud_overage", status: "QUEUED", daysBack: 0 },
    { benIdx: 2, amountMinor: 310000, mode: "IMPS", purpose: "vendor_refund", status: "FAILED", daysBack: 5, failureReason: "Simulated beneficiary bank timeout" },
  ];

  for (const pc of payoutConfigs) {
    await prisma.payout.create({
      data: {
        organizationId: org.id,
        beneficiaryId: beneficiaries[pc.benIdx]!.id,
        amountMinor: pc.amountMinor,
        feeMinor: pc.mode === "UPI" ? 0 : 500,
        currency: "INR",
        mode: pc.mode,
        purpose: pc.purpose,
        status: pc.status,
        utr: pc.status === "PROCESSED" ? generateUtr("NYXPAY") : null,
        failureReason: pc.failureReason ?? null,
        isSimulated: true,
        processedAt: pc.status === "PROCESSED" ? daysAgo(pc.daysBack) : null,
        createdAt: daysAgo(pc.daysBack),
      },
    });
  }

  // 8. Seed Disputes
  const disputeTargets = createdPayments.filter((p) => p.status === "CAPTURED").slice(0, 3);
  const disputeData: Array<{
    code: string;
    desc: string;
    status: DisputeStatus;
    notes: string;
  }> = [
    {
      code: "10.4",
      desc: "Card-absent unrecognized transaction (Simulated)",
      status: "OPEN",
      notes: "Awaiting customer delivery confirmation receipt.",
    },
    {
      code: "13.1",
      desc: "Merchandise / digital service dispute (Simulated)",
      status: "UNDER_REVIEW",
      notes: "Submitted API access logs and IP telemetry.",
    },
    {
      code: "4853",
      desc: "Duplicate billing inquiry (Simulated)",
      status: "WON",
      notes: "Resolved in merchant favor after idempotency trace review.",
    },
  ];

  for (let i = 0; i < disputeTargets.length; i++) {
    const p = disputeTargets[i]!;
    const d = disputeData[i]!;
    await prisma.dispute.create({
      data: {
        organizationId: org.id,
        paymentId: p.id,
        amountMinor: p.amountMinor,
        currency: "INR",
        reasonCode: d.code,
        reasonDescription: d.desc,
        status: d.status,
        internalNotes: d.notes,
        evidenceSummary:
          d.status === "WON" ? "Signed invoice + delivery proof accepted." : null,
        dueBy: daysFromNow(7 + i * 3),
        resolvedAt: d.status === "WON" ? daysAgo(3) : null,
        isSimulated: true,
      },
    });
  }

  // 9. Seed Developer API Keys, Webhooks, Events & API Request Logs
  const testKey = generateApiKey("TEST");
  const apiKeyRecord = await prisma.apiKey.create({
    data: {
      organizationId: org.id,
      createdById: params.userId,
      name: "Demo Sandbox Key (Default)",
      keyPrefix: testKey.keyPrefix,
      keyHash: testKey.keyHash,
      mode: "TEST",
      scopes: ["payments:read", "payments:write", "orders:write", "webhooks:read"],
      lastUsedAt: daysAgo(0, 2),
    },
  });

  const whSecret = generateWebhookSecret();
  const whEncrypted = encryptWebhookSecretForStorage(whSecret.rawSecret);
  const webhook = await prisma.webhook.create({
    data: {
      organizationId: org.id,
      url: "https://demo-receiver.nyxpay.dev/webhooks/events",
      description: "Primary Demo Event Pipeline",
      events: ["payment.captured", "payment.failed", "refund.processed", "payout.processed"],
      secretPreview: whSecret.secretPreview,
      signingSecret: whEncrypted.signingSecret,
      signingSecretEncrypted: whEncrypted.signingSecretEncrypted,
      active: true,
      mode: "TEST",
    },
  });

  const sampleEvents = ["payment.captured", "payment.failed", "refund.processed"];
  for (let i = 0; i < sampleEvents.length; i++) {
    const evType = sampleEvents[i]!;
    const payloadObj = {
      id: `evt_demo_${i + 1}`,
      event: evType,
      simulated: true,
      createdAt: daysAgo(i).toISOString(),
    };
    const sig = signWebhookPayload(JSON.stringify(payloadObj), whSecret.rawSecret);
    await prisma.webhookEvent.create({
      data: {
        organizationId: org.id,
        webhookId: webhook.id,
        eventType: evType,
        payload: payloadObj as Prisma.InputJsonValue,
        signature: sig,
        deliveryStatus: "DELIVERED",
        httpStatus: 200,
        attempts: 1,
        responseBody: '{"ok":true,"mode":"demo"}',
        deliveredAt: daysAgo(i),
        createdAt: daysAgo(i),
      },
    });
  }

  const sampleApiLogs = [
    { method: "POST", path: "/api/v1/orders", statusCode: 201, latencyMs: 64 },
    { method: "POST", path: "/api/v1/payments", statusCode: 201, latencyMs: 112 },
    { method: "GET", path: "/api/v1/payments", statusCode: 200, latencyMs: 31 },
    { method: "POST", path: "/api/v1/refunds", statusCode: 201, latencyMs: 89 },
  ];
  for (const log of sampleApiLogs) {
    await prisma.apiRequestLog.create({
      data: {
        organizationId: org.id,
        apiKeyId: apiKeyRecord.id,
        method: log.method,
        path: log.path,
        statusCode: log.statusCode,
        latencyMs: log.latencyMs,
        ipAddress: "127.0.0.1",
      },
    });
  }

  // 10. Seed Audit Logs & Notifications
  await prisma.auditLog.createMany({
    data: [
      {
        organizationId: org.id,
        actorId: params.userId,
        actorEmail: params.userEmail,
        action: "organization.demo_provisioned",
        resourceType: "Organization",
        resourceId: org.id,
        metadata: { isDemo: true, mode: "TEST" },
      },
      {
        organizationId: org.id,
        actorId: params.userId,
        actorEmail: params.userEmail,
        action: "api_key.created",
        resourceType: "ApiKey",
        resourceId: apiKeyRecord.id,
        metadata: { mode: "TEST", keyPrefix: testKey.keyPrefix },
      },
    ],
  });

  await prisma.notification.createMany({
    data: [
      {
        organizationId: org.id,
        userId: params.userId,
        title: "Demo Environment Ready",
        message: "Your NYX sandbox workspace is seeded with simulated transactions, links, and settlements.",
        type: "SUCCESS",
        link: "/dashboard/overview",
      },
      {
        organizationId: org.id,
        userId: params.userId,
        title: "1 Open Dispute Requires Review",
        message: "Simulated dispute reason code 10.4 is open for evidence review.",
        type: "WARNING",
        link: "/dashboard/disputes",
      },
    ],
  });

  return { organization: org, demoApiKeyPrefix: testKey.keyPrefix };
}
