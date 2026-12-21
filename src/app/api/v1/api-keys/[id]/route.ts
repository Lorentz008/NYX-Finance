import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const { id } = await context.params;

    const existing = await prisma.apiKey.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "API_KEY_NOT_FOUND", "API key not found.");
    }

    const revoked = await prisma.apiKey.update({
      where: { id },
      data: { revokedAt: new Date() },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        mode: true,
        revokedAt: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "api_key.revoked",
      resourceType: "ApiKey",
      resourceId: id,
    });

    return NextResponse.json({ apiKey: revoked });
  } catch (err) {
    return handleApiError(err);
  }
}
