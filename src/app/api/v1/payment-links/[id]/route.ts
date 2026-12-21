import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { recordAuditLog } from "@/lib/audit";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const { id } = await context.params;
    const { status } = z
      .object({ status: z.enum(["CANCELLED", "ACTIVE"]) })
      .parse(await req.json());

    const existing = await prisma.paymentLink.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }
    if (existing.status === "PAID") {
      throw new HttpError(400, "INVALID_STATE", "Cannot modify an already paid link.");
    }

    if (status === "CANCELLED" && existing.providerConnectionId && existing.providerLinkId) {
      const { adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        existing.providerConnectionId
      );
      await adapter.cancelPaymentLink(existing.providerLinkId);
    }

    const updated = await prisma.paymentLink.update({
      where: { id },
      data: { status },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: `payment_link.${status.toLowerCase()}`,
      resourceType: "PaymentLink",
      resourceId: id,
    });

    return NextResponse.json({ paymentLink: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
