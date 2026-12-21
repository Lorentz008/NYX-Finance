import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const updateDisputeSchema = z.object({
  status: z
    .enum(["OPEN", "UNDER_REVIEW", "EVIDENCE_SUBMITTED", "WON", "LOST"])
    .optional(),
  evidenceSummary: z.string().max(1000).optional(),
  internalNotes: z.string().max(1000).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "disputes:write");
    const { id } = await context.params;
    const parsed = updateDisputeSchema.parse(await req.json());

    const existing = await prisma.dispute.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "DISPUTE_NOT_FOUND", "Dispute not found.");
    }

    const resolvedAt =
      parsed.status === "WON" || parsed.status === "LOST" ? new Date() : existing.resolvedAt;

    const dispute = await prisma.dispute.update({
      where: { id },
      data: {
        ...(parsed.status ? { status: parsed.status } : {}),
        ...(parsed.evidenceSummary !== undefined
          ? { evidenceSummary: parsed.evidenceSummary }
          : {}),
        ...(parsed.internalNotes !== undefined
          ? { internalNotes: parsed.internalNotes }
          : {}),
        resolvedAt,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "dispute.updated",
      resourceType: "Dispute",
      resourceId: id,
      metadata: { status: dispute.status },
    });

    return NextResponse.json({ dispute });
  } catch (err) {
    return handleApiError(err);
  }
}
