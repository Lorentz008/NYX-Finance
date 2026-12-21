import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { mobileLoginSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { activatePendingInvites } from "@/lib/auth";
import { issueMobileSession } from "@/lib/auth-mobile";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { HttpError } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const body = await req.json();
    const parsed = mobileLoginSchema.parse(body);
    const email = parsed.email.toLowerCase();

    const emailLimit = checkRateLimit(`mobile-login:email:${email}`, 10, 15 * 60_000);
    const ipLimit = checkRateLimit(`mobile-login:ip:${ip}`, 30, 15 * 60_000);
    if (!emailLimit.allowed) return rateLimitExceededResponse(emailLimit.resetAt);
    if (!ipLimit.allowed) return rateLimitExceededResponse(ipLimit.resetAt);

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const valid = await bcrypt.compare(parsed.password, user.passwordHash);
    if (!valid) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    await activatePendingInvites(user.id, user.email);

    const memberships = await prisma.organizationMember.findMany({
      where: {
        userId: user.id,
        status: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });

    const activeOrgId =
      memberships.find((m) => m.organizationId === user.activeOrganizationId)?.organizationId ??
      memberships[0]?.organizationId;

    if (!activeOrgId) {
      throw new HttpError(
        403,
        "NO_ORGANIZATION",
        "No active organization membership found. Complete workspace setup on web first."
      );
    }

    const session = await issueMobileSession({
      userId: user.id,
      organizationId: activeOrgId,
      deviceName: parsed.deviceName,
      platform: parsed.platform,
    });

    await recordAuditLog({
      organizationId: activeOrgId,
      actorId: user.id,
      actorEmail: user.email,
      action: "auth.mobile_login",
      resourceType: "MobileSession",
      resourceId: session.sessionId,
      metadata: { platform: parsed.platform || "mobile" },
      ipAddress: ip,
    });

    return NextResponse.json({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresInSeconds: session.expiresInSeconds,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        activeOrganizationId: activeOrgId,
      },
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        legalName: m.organization.legalName,
        slug: m.organization.slug,
        mode: m.organization.mode,
        country: m.organization.country,
        currency: m.organization.currency,
        timezone: m.organization.timezone,
        businessStructure: m.organization.businessStructure,
        planTier: m.organization.planTier,
        isDemo: m.organization.isDemo,
        onboardingCompletedAt: m.organization.onboardingCompletedAt?.toISOString() ?? null,
        role: m.role,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
