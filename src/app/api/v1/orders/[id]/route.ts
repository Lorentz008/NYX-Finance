import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const { id } = await context.params;
    const { status } = z
      .object({ status: z.enum(["CANCELLED"]) })
      .parse(await req.json());

    const existing = await prisma.order.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (existing.status === "PAID") {
      throw new HttpError(400, "INVALID_STATE", "Paid orders cannot be cancelled.");
    }

    const order = await prisma.order.update({
      where: { id },
      data: { status },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "order.cancelled",
      resourceType: "Order",
      resourceId: id,
    });

    return NextResponse.json({ order });
  } catch (err) {
    return handleApiError(err);
  }
}
