import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ memberId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "team:write");
    const { memberId } = await context.params;
    const { role } = z
      .object({ role: z.enum(["ADMIN", "DEVELOPER", "FINANCE", "VIEWER"]) })
      .parse(await req.json());

    const member = await prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: ctx.organization.id },
    });
    if (!member) throw new HttpError(404, "MEMBER_NOT_FOUND", "Team member not found.");
    if (member.role === "OWNER") {
      throw new HttpError(400, "CANNOT_MODIFY_OWNER", "Owner role cannot be downgraded.");
    }

    const updated = await prisma.organizationMember.update({
      where: { id: memberId },
      data: { role },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "team.role_updated",
      resourceType: "OrganizationMember",
      resourceId: memberId,
      metadata: { role },
    });

    return NextResponse.json({ member: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ memberId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "team:write");
    const { memberId } = await context.params;

    const member = await prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: ctx.organization.id },
    });
    if (!member) throw new HttpError(404, "MEMBER_NOT_FOUND", "Team member not found.");
    if (member.role === "OWNER") {
      throw new HttpError(400, "CANNOT_REMOVE_OWNER", "Owner cannot be removed.");
    }

    await prisma.organizationMember.update({
      where: { id: memberId },
      data: { status: "REVOKED" },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "team.member_revoked",
      resourceType: "OrganizationMember",
      resourceId: memberId,
    });

    return NextResponse.json({ revoked: true });
  } catch (err) {
    return handleApiError(err);
  }
}
