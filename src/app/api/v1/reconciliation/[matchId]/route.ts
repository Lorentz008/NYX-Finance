import { NextRequest, NextResponse } from "next/server";
import type { ReconciliationStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const reviewSchema = z.object({
  action: z.enum(["confirm", "reject", "ignore"]),
  reviewNote: z.string().trim().max(300).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ matchId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "reconciliation:write");
    const { matchId } = await context.params;
    const parsed = reviewSchema.parse(await req.json());

    if ((parsed.action === "ignore" || parsed.action === "reject") && !parsed.reviewNote) {
      throw new HttpError(
        400,
        "REVIEW_NOTE_REQUIRED",
        "Please provide an explanation reason when rejecting or ignoring a reconciliation record."
      );
    }

    const match = await prisma.reconciliationMatch.findFirst({
      where: { id: matchId, organizationId: ctx.organization.id },
    });
    if (!match) {
      throw new HttpError(404, "MATCH_NOT_FOUND", "Reconciliation match record not found.");
    }

    const nextStatus: ReconciliationStatus =
      parsed.action === "confirm"
        ? "MATCHED"
        : parsed.action === "ignore"
          ? "IGNORED"
          : "UNRECONCILED";

    const updated = await prisma.$transaction(async (tx) => {
      const m = await tx.reconciliationMatch.update({
        where: { id: match.id },
        data: {
          matchStatus: nextStatus,
          externalPayoutId: parsed.action === "reject" ? null : match.externalPayoutId,
          reviewedById: ctx.userId || null,
          reviewedAt: new Date(),
          reviewNote: parsed.reviewNote || `Manually ${parsed.action}ed`,
        },
      });

      await tx.externalTransaction.update({
        where: { id: match.externalTransactionId },
        data: { reconciliationStatus: nextStatus },
      });

      if (match.externalPayoutId && parsed.action === "confirm") {
        await tx.externalPayout.update({
          where: { id: match.externalPayoutId },
          data: { reconciliationStatus: "MATCHED" },
        });
      }

      return m;
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: `reconciliation.manual_${parsed.action}`,
      resourceType: "ReconciliationMatch",
      resourceId: match.id,
      metadata: {
        previousStatus: match.matchStatus,
        nextStatus,
        reviewNote: parsed.reviewNote,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ match: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
