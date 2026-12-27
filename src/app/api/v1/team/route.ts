import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { assertEntitlementLimit } from "@/lib/billing/entitlements";
import { recordAuditLog } from "@/lib/audit";
import { sendTransactionalEmail } from "@/lib/email";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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

      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
      const inviteUrl = `${appUrl}/login?email=${encodeURIComponent(email)}`;
      const emailRes = await sendTransactionalEmail({
        to: email,
        subject: `You were added to ${ctx.organization.name} on NYX Finance`,
        html: `<p>You have been added to <strong>${escapeHtml(ctx.organization.name)}</strong> on NYX Finance with role <strong>${escapeHtml(parsed.role)}</strong>.</p><p><a href="${inviteUrl}">Sign in to NYX Finance</a></p>`,
        previewUrl: inviteUrl,
      });

      return NextResponse.json({ member, inviteEmailSent: emailRes.delivered }, { status: 201 });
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

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
    const signupUrl = `${appUrl}/signup?email=${encodeURIComponent(email)}`;
    const emailRes = await sendTransactionalEmail({
      to: email,
      subject: `Invitation to join ${ctx.organization.name} on NYX Finance`,
      html: `<p>${escapeHtml(ctx.userEmail || "A team administrator")} invited you to join <strong>${escapeHtml(ctx.organization.name)}</strong> on NYX Finance as <strong>${escapeHtml(parsed.role)}</strong>.</p><p><a href="${signupUrl}">Create or sign in to your account to accept</a></p>`,
      previewUrl: signupUrl,
    });

    return NextResponse.json({ member: invited, inviteEmailSent: emailRes.delivered }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
