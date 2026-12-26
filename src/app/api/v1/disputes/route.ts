import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

const createDisputeSchema = z.object({
  paymentId: z.string().min(1),
  reasonCode: z.string().min(2).max(24),
  reasonDescription: z.string().min(4).max(300),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "disputes:read");
    const disputes = await prisma.dispute.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        payment: {
          select: {
            id: true,
            amountMinor: true,
            currency: true,
            method: true,
            customer: { select: { name: true, email: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ disputes });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "disputes:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createDisputeSchema.parse(await req.json());

    const payment = await prisma.payment.findFirst({
      where: { id: parsed.paymentId, organizationId: ctx.organization.id },
    });
    if (!payment) {
      throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }

    const dispute = await prisma.dispute.create({
      data: {
        organizationId: ctx.organization.id,
        paymentId: payment.id,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        reasonCode: parsed.reasonCode.trim(),
        reasonDescription: parsed.reasonDescription.trim(),
        status: "OPEN",
        dueBy: new Date(Date.now() + 7 * 86_400_000),
        isSimulated: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "dispute.created",
      resourceType: "Dispute",
      resourceId: dispute.id,
    });

    return NextResponse.json({ dispute }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
