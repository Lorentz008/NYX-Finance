import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { assertEntitlementLimit } from "@/lib/billing/entitlements";
import { recordAuditLog } from "@/lib/audit";

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(["ADMIN", "FINANCE_MANAGER", "FINANCE", "ACCOUNTANT", "SALES", "DEVELOPER", "VIEWER"]),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "team:read");
    const [members, auditLogs] = await Promise.all([
      prisma.organizationMember.findMany({
        where: { organizationId: ctx.organization.id, status: { not: "REVOKED" } },
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.auditLog.findMany({
        where: { organizationId: ctx.organization.id },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    ]);

    return NextResponse.json({ members, auditLogs, currentRole: ctx.role });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "team:write");
    const rl = await enforceRateLimitPolicy("team_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    await assertEntitlementLimit(ctx.organization.id, { type: "team_member" });
    const parsed = inviteSchema.parse(await req.json());
    const email = parsed.email.trim().toLowerCase();

    const existingUser = await prisma.user.findUnique({ where: { email } });

    if (existingUser) {
      const existingMember = await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: ctx.organization.id,
            userId: existingUser.id,
          },
        },
      });
      if (existingMember && existingMember.status === "ACTIVE") {
        return NextResponse.json(
          { error: { code: "ALREADY_MEMBER", message: "User is already an active member." } },
          { status: 409 }
        );
      }

      const member = existingMember
        ? await prisma.organizationMember.update({
            where: { id: existingMember.id },
            data: { role: parsed.role, status: "ACTIVE" },
            include: { user: { select: { id: true, name: true, email: true } } },
          })
        : await prisma.organizationMember.create({
            data: {
              organizationId: ctx.organization.id,
              userId: existingUser.id,
              role: parsed.role,
              status: "ACTIVE",
            },
            include: { user: { select: { id: true, name: true, email: true } } },
          });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "team.member_added",
        resourceType: "OrganizationMember",
        resourceId: member.id,
        metadata: { email, role: parsed.role },
      });

      return NextResponse.json({ member }, { status: 201 });
    }

    const invited = await prisma.organizationMember.create({
      data: {
        organizationId: ctx.organization.id,
        invitedEmail: email,
        role: parsed.role,
        status: "INVITED",
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "team.member_invited",
      resourceType: "OrganizationMember",
      resourceId: invited.id,
      metadata: { email, role: parsed.role },
    });

    return NextResponse.json({ member: invited }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
