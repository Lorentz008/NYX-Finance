import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { generateUtr } from "@/lib/crypto";
import { executeLiveVendorPayout } from "@/lib/payouts/executor";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";
import {
  encodeMakerCheckerHoldReason,
  extractMakerCheckerConfigFromAddress,
  shouldHoldForMakerChecker,
} from "@/lib/payouts/maker-checker";

const payoutSchema = z.object({
  beneficiaryId: z.string().min(1),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).optional(),
  mode: z.enum(["IMPS", "NEFT", "RTGS", "UPI"]).default("IMPS"),
  purpose: z.string().min(2).max(80).default("vendor_payout"),
  tdsSection: z
    .enum(["NONE", "194C_1", "194C_2", "194J_10", "194H_5"])
    .optional()
    .default("NONE"),
  executionRail: z.enum(["SANDBOX", "RAZORPAYX", "STRIPE"]).optional().default("SANDBOX"),
  providerConnectionId: z.string().optional(),
  razorpayxAccountNumber: z.string().trim().max(40).optional(),
  razorpayxFundAccountId: z.string().trim().max(60).optional(),
  accountNumberOrVpa: z.string().trim().max(100).optional(),
  stripeDestinationAccountId: z.string().trim().max(60).optional(),
  simulateOutcome: z.enum(["queued", "processed", "failed"]).optional().default("processed"),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:read");
    const payouts = await prisma.payout.findMany({
      where: { organizationId: ctx.organization.id },
      include: { beneficiary: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ payouts });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:write");
    const rl = await enforceRateLimitPolicy("payouts_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key");
    const replay = await checkIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/payouts",
      body,
    });
    if (replay) return replay;

    const parsed = payoutSchema.parse(body);

    const beneficiary = await prisma.beneficiary.findFirst({
      where: {
        id: parsed.beneficiaryId,
        organizationId: ctx.organization.id,
        deletedAt: null,
      },
    });
    if (!beneficiary) {
      throw new HttpError(404, "BENEFICIARY_NOT_FOUND", "Beneficiary not found.");
    }

    const currency = parsed.currency || ctx.organization.currency;

    const TDS_BPS_MAP: Record<string, number> = {
      NONE: 0,
      "194C_1": 100,
      "194C_2": 200,
      "194J_10": 1000,
      "194H_5": 500,
    };
    const tdsBps = TDS_BPS_MAP[parsed.tdsSection] ?? 0;
    const tdsWithheldMinor = Math.round((parsed.amountMinor * tdsBps) / 10_000);
    const netDisbursementMinor = Math.max(1, parsed.amountMinor - tdsWithheldMinor);

    const makerCheckerConfig = extractMakerCheckerConfigFromAddress(ctx.organization.address);
    const heldForMakerChecker = shouldHoldForMakerChecker({
      config: makerCheckerConfig,
      role: ctx.role,
      amountMinor: parsed.amountMinor,
    });

    let status: "QUEUED" | "PROCESSING" | "PROCESSED" | "FAILED" = heldForMakerChecker
      ? "QUEUED"
      : parsed.simulateOutcome === "failed"
        ? "FAILED"
        : parsed.simulateOutcome === "queued"
          ? "QUEUED"
          : "PROCESSED";
    let feeMinor = parsed.mode === "UPI" ? 0 : 500;
    let utr: string | null = status === "PROCESSED" ? generateUtr("NYXPAY") : null;
    let failureReason: string | null = heldForMakerChecker
      ? encodeMakerCheckerHoldReason({
          makerId: ctx.userId,
          makerEmail: ctx.userEmail,
          rail: parsed.executionRail,
          providerConnectionId: parsed.providerConnectionId || null,
          razorpayxAccountNumber: parsed.razorpayxAccountNumber || null,
          razorpayxFundAccountId: parsed.razorpayxFundAccountId || null,
          accountNumberOrVpa: parsed.accountNumberOrVpa || null,
          stripeDestinationAccountId: parsed.stripeDestinationAccountId || null,
        })
      : status === "FAILED"
        ? "Simulated beneficiary bank rejection in demo mode."
        : null;
    let isSimulated = true;
    let providerPayoutRef: string | null = null;

    if (!heldForMakerChecker && (parsed.executionRail === "RAZORPAYX" || parsed.executionRail === "STRIPE")) {
      const liveResult = await executeLiveVendorPayout({
        organizationId: ctx.organization.id,
        rail: parsed.executionRail,
        providerConnectionId: parsed.providerConnectionId,
        amountMinor: netDisbursementMinor,
        currency,
        mode: parsed.mode,
        purpose: parsed.purpose,
        beneficiary: {
          id: beneficiary.id,
          name: beneficiary.name,
          email: beneficiary.email,
          phone: beneficiary.phone,
          accountType: beneficiary.accountType,
          accountMask: beneficiary.accountMask,
          ifscCode: beneficiary.ifscCode,
        },
        razorpayxAccountNumber: parsed.razorpayxAccountNumber,
        razorpayxFundAccountId: parsed.razorpayxFundAccountId,
        accountNumberOrVpa: parsed.accountNumberOrVpa,
        stripeDestinationAccountId: parsed.stripeDestinationAccountId,
        idempotencyKey,
      });

      status = liveResult.status;
      feeMinor = liveResult.feeMinor;
      utr = liveResult.utr;
      failureReason = liveResult.failureReason;
      isSimulated = liveResult.isSimulated;
      providerPayoutRef = liveResult.providerPayoutId;
    }

    const payout = await prisma.payout.create({
      data: {
        organizationId: ctx.organization.id,
        beneficiaryId: beneficiary.id,
        amountMinor: netDisbursementMinor,
        feeMinor,
        currency,
        mode: parsed.mode,
        purpose: parsed.purpose,
        status,
        utr,
        failureReason,
        idempotencyKey,
        isSimulated,
        processedAt: status === "PROCESSED" ? new Date() : null,
      },
      include: { beneficiary: true },
    });

    await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: `payout.${status.toLowerCase()}`,
      payload: {
        payoutId: payout.id,
        amountMinor: payout.amountMinor,
        status: payout.status,
        isSimulated,
        providerPayoutRef,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "payout.created",
      resourceType: "Payout",
      resourceId: payout.id,
      metadata: {
        status: payout.status,
        grossAmountMinor: parsed.amountMinor,
        tdsSection: parsed.tdsSection,
        tdsWithheldMinor,
        netDisbursementMinor: payout.amountMinor,
        isSimulated,
        executionRail: parsed.executionRail,
        providerPayoutRef,
      },
    });

    const responsePayload = {
      payout,
      tdsBreakdown: {
        tdsSection: parsed.tdsSection,
        grossAmountMinor: parsed.amountMinor,
        tdsWithheldMinor,
        netDisbursementMinor: payout.amountMinor,
      },
    };
    await saveIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/payouts",
      body,
      statusCode: 201,
      responseBody: responsePayload,
    });

    return NextResponse.json(responsePayload, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
