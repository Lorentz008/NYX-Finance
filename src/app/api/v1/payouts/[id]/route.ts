import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { generateUtr } from "@/lib/crypto";
import { executeLiveVendorPayout } from "@/lib/payouts/executor";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import { recordAuditLog } from "@/lib/audit";
import {
  canRoleApprovePayout,
  extractMakerCheckerConfigFromAddress,
  MAKER_CHECKER_REJECTED_PREFIX,
  parseMakerCheckerHoldReason,
} from "@/lib/payouts/maker-checker";

const updatePayoutSchema = z.object({
  status: z.enum(["PROCESSING", "PROCESSED", "FAILED", "REVERSED"]),
  failureReason: z.string().max(240).optional(),
  approvalAction: z.enum(["APPROVE", "REJECT"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payouts:write");
    const { id } = await context.params;
    const parsed = updatePayoutSchema.parse(await req.json());

    const existing = await prisma.payout.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: { beneficiary: true },
    });

    if (!existing) {
      throw new HttpError(404, "PAYOUT_NOT_FOUND", "Payout not found.");
    }

    const holdMeta = parseMakerCheckerHoldReason(existing.failureReason);
    if (holdMeta) {
      if (!canRoleApprovePayout(ctx.role)) {
        throw new HttpError(
          403,
          "MAKER_CHECKER_APPROVAL_FORBIDDEN",
          "Only OWNER, ADMIN, or FINANCE_MANAGER roles can approve or reject queued dual-control payouts."
        );
      }

      const makerCheckerConfig = extractMakerCheckerConfigFromAddress(ctx.organization.address);
      if (
        makerCheckerConfig.blockSelfApproval &&
        holdMeta.makerId &&
        ctx.userId &&
        holdMeta.makerId === ctx.userId
      ) {
        throw new HttpError(
          403,
          "MAKER_CHECKER_SELF_APPROVAL_BLOCKED",
          "Dual-control policy blocks the payout creator from approving their own payout."
        );
      }

      const isReject = parsed.approvalAction === "REJECT" || parsed.status === "FAILED";
      if (isReject) {
        const rejectionNote = parsed.failureReason?.trim() || "Rejected by dual-control checker";
        const updated = await prisma.payout.update({
          where: { id: existing.id },
          data: {
            status: "FAILED",
            failureReason: `${MAKER_CHECKER_REJECTED_PREFIX} ${rejectionNote}`,
          },
          include: { beneficiary: true },
        });

        await dispatchWebhookEvent({
          organizationId: ctx.organization.id,
          eventType: "payout.failed",
          payload: {
            payoutId: updated.id,
            amountMinor: updated.amountMinor,
            status: updated.status,
            isSimulated: updated.isSimulated,
          },
        });

        await recordAuditLog({
          organizationId: ctx.organization.id,
          actorId: ctx.userId,
          actorEmail: ctx.userEmail,
          action: "payout.maker_checker_rejected",
          resourceType: "Payout",
          resourceId: updated.id,
          metadata: {
            makerEmail: holdMeta.makerEmail,
            reason: rejectionNote,
          },
        });

        return NextResponse.json({ payout: updated });
      }

      // Approve and release payment
      let nextStatus: "QUEUED" | "PROCESSING" | "PROCESSED" | "FAILED" = "PROCESSED";
      let nextFeeMinor = existing.feeMinor;
      let nextUtr: string | null = existing.utr || generateUtr("NYXPAY");
      let nextFailureReason: string | null = null;
      let nextIsSimulated = existing.isSimulated;
      let providerPayoutRef: string | null = null;

      if (holdMeta.rail === "RAZORPAYX" || holdMeta.rail === "STRIPE") {
        const liveResult = await executeLiveVendorPayout({
          organizationId: ctx.organization.id,
          rail: holdMeta.rail,
          providerConnectionId: holdMeta.providerConnectionId,
          amountMinor: existing.amountMinor,
          currency: existing.currency,
          mode: existing.mode as "IMPS" | "NEFT" | "RTGS" | "UPI",
          purpose: existing.purpose,
          beneficiary: {
            id: existing.beneficiary.id,
            name: existing.beneficiary.name,
            email: existing.beneficiary.email,
            phone: existing.beneficiary.phone,
            accountType: existing.beneficiary.accountType as "BANK_ACCOUNT" | "UPI_VPA",
            accountMask: existing.beneficiary.accountMask,
            ifscCode: existing.beneficiary.ifscCode,
          },
          razorpayxAccountNumber: holdMeta.razorpayxAccountNumber || undefined,
          razorpayxFundAccountId: holdMeta.razorpayxFundAccountId || undefined,
          accountNumberOrVpa: holdMeta.accountNumberOrVpa || undefined,
          stripeDestinationAccountId: holdMeta.stripeDestinationAccountId || undefined,
          idempotencyKey: existing.idempotencyKey,
        });
        nextStatus = liveResult.status;
        nextFeeMinor = liveResult.feeMinor;
        nextUtr = liveResult.utr;
        nextFailureReason = liveResult.failureReason;
        nextIsSimulated = liveResult.isSimulated;
        providerPayoutRef = liveResult.providerPayoutId;
      }

      const updated = await prisma.payout.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          feeMinor: nextFeeMinor,
          utr: nextUtr,
          failureReason: nextFailureReason,
          isSimulated: nextIsSimulated,
          processedAt: nextStatus === "PROCESSED" ? new Date() : existing.processedAt,
        },
        include: { beneficiary: true },
      });

      await dispatchWebhookEvent({
        organizationId: ctx.organization.id,
        eventType: `payout.${updated.status.toLowerCase()}`,
        payload: {
          payoutId: updated.id,
          amountMinor: updated.amountMinor,
          status: updated.status,
          isSimulated: updated.isSimulated,
          providerPayoutRef,
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "payout.maker_checker_approved",
        resourceType: "Payout",
        resourceId: updated.id,
        metadata: {
          makerEmail: holdMeta.makerEmail,
          rail: holdMeta.rail,
          status: updated.status,
          providerPayoutRef,
        },
      });

      return NextResponse.json({ payout: updated });
    }

    const updated = await prisma.payout.update({
      where: { id: existing.id },
      data: {
        status: parsed.status,
        utr:
          parsed.status === "PROCESSED"
            ? existing.utr || generateUtr("NYXPAY")
            : existing.utr,
        failureReason:
          parsed.failureReason !== undefined
            ? parsed.failureReason
            : parsed.status === "PROCESSED"
              ? null
              : existing.failureReason,
        processedAt:
          parsed.status === "PROCESSED"
            ? existing.processedAt || new Date()
            : existing.processedAt,
      },
      include: { beneficiary: true },
    });

    await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: `payout.${updated.status.toLowerCase()}`,
      payload: {
        payoutId: updated.id,
        amountMinor: updated.amountMinor,
        status: updated.status,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "payout.status_updated",
      resourceType: "Payout",
      resourceId: updated.id,
      metadata: {
        previousStatus: existing.status,
        status: updated.status,
      },
    });

    return NextResponse.json({ payout: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
