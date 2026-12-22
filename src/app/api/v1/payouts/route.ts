import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { generateUtr } from "@/lib/crypto";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";

const payoutSchema = z.object({
  beneficiaryId: z.string().min(1),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).optional(),
  mode: z.enum(["IMPS", "NEFT", "RTGS", "UPI"]).default("IMPS"),
  purpose: z.string().min(2).max(80).default("vendor_payout"),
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

    const status =
      parsed.simulateOutcome === "failed"
        ? "FAILED"
        : parsed.simulateOutcome === "queued"
          ? "QUEUED"
          : "PROCESSED";

    const feeMinor = parsed.mode === "UPI" ? 0 : 500;

    // Never initiate actual bank transfers through mock integration
    const payout = await prisma.payout.create({
      data: {
        organizationId: ctx.organization.id,
        beneficiaryId: beneficiary.id,
        amountMinor: parsed.amountMinor,
        feeMinor,
        currency: parsed.currency || ctx.organization.currency,
        mode: parsed.mode,
        purpose: parsed.purpose,
        status,
        utr: status === "PROCESSED" ? generateUtr("NYXPAY") : null,
        failureReason:
          status === "FAILED" ? "Simulated beneficiary bank rejection in demo mode." : null,
        idempotencyKey,
        isSimulated: true,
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
        isSimulated: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "payout.created",
      resourceType: "Payout",
      resourceId: payout.id,
      metadata: { status: payout.status, amountMinor: payout.amountMinor, isSimulated: true },
    });

    const responsePayload = { payout };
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
