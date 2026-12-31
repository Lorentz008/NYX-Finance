import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { recordAuditLog } from "@/lib/audit";

const updateDisputeSchema = z.object({
  status: z
    .enum(["OPEN", "UNDER_REVIEW", "EVIDENCE_SUBMITTED", "WON", "LOST"])
    .optional(),
  evidenceSummary: z.string().max(1000).optional(),
  internalNotes: z.string().max(1000).optional(),
  providerConnectionId: z.string().optional(),
  providerDisputeId: z.string().trim().max(80).optional(),
  pushToProvider: z.boolean().optional().default(false),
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
      include: { payment: { include: { customer: true } } },
    });
    if (!existing) {
      throw new HttpError(404, "DISPUTE_NOT_FOUND", "Dispute not found.");
    }

    let providerSubmission: Record<string, unknown> | null = null;
    if (parsed.pushToProvider) {
      if (!parsed.providerConnectionId || !parsed.providerDisputeId) {
        throw new HttpError(
          400,
          "PROVIDER_DISPUTE_REQUIRED",
          "Select a connected Stripe/Razorpay account and enter the Provider Dispute ID to submit live evidence."
        );
      }
      const evidenceText = (parsed.evidenceSummary ?? existing.evidenceSummary ?? "").trim();
      if (evidenceText.length < 5) {
        throw new HttpError(
          400,
          "EVIDENCE_REQUIRED",
          "Enter an evidence summary before submitting to the payment gateway."
        );
      }

      const { adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );
      if (!adapter.submitDisputeEvidence) {
        throw new HttpError(
          400,
          "DISPUTE_PUSH_UNSUPPORTED",
          "Selected provider connection does not support live dispute evidence submission."
        );
      }
      providerSubmission = await adapter.submitDisputeEvidence({
        providerDisputeId: parsed.providerDisputeId,
        evidenceSummary: evidenceText,
        customerName: existing.payment?.customer?.name,
        customerEmail: existing.payment?.customer?.email,
      });
    }

    const nextStatus =
      parsed.status || (providerSubmission ? "EVIDENCE_SUBMITTED" : undefined);
    const resolvedAt =
      nextStatus === "WON" || nextStatus === "LOST" ? new Date() : existing.resolvedAt;

    const dispute = await prisma.dispute.update({
      where: { id },
      data: {
        ...(nextStatus ? { status: nextStatus } : {}),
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
      action: providerSubmission ? "dispute.evidence_pushed_to_provider" : "dispute.updated",
      resourceType: "Dispute",
      resourceId: id,
      metadata: {
        status: dispute.status,
        ...(providerSubmission ? { providerDisputeId: parsed.providerDisputeId } : {}),
      },
    });

    return NextResponse.json({ dispute, providerSubmission });
  } catch (err) {
    return handleApiError(err);
  }
}
