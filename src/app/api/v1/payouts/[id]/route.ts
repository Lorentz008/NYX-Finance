import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { generateUtr } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";

const updatePayoutSchema = z.object({
  status: z.enum(["PROCESSING", "PROCESSED", "FAILED", "REVERSED"]),
  failureReason: z.string().max(240).optional(),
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
    });
    if (!existing) {
      throw new HttpError(404, "PAYOUT_NOT_FOUND", "Payout not found.");
    }

    const updated = await prisma.payout.update({
      where: { id },
      data: {
        status: parsed.status,
        utr:
          parsed.status === "PROCESSED"
            ? existing.utr || generateUtr("NYXPAY")
            : existing.utr,
        processedAt: parsed.status === "PROCESSED" ? new Date() : existing.processedAt,
        failureReason:
          parsed.status === "FAILED" || parsed.status === "REVERSED"
            ? parsed.failureReason || `Simulated transition to ${parsed.status}`
            : null,
      },
      include: { beneficiary: true },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: `payout.${parsed.status.toLowerCase()}`,
      resourceType: "Payout",
      resourceId: id,
    });

    return NextResponse.json({ payout: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
