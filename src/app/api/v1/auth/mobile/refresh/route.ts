import { NextRequest, NextResponse } from "next/server";
import { mobileRefreshSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { rotateMobileSession } from "@/lib/auth-mobile";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { HttpError } from "@/lib/rbac";

export async function POST(req: NextRequest) {
  try {
    const ipLimit = await enforceRateLimitPolicy("auth_mobile_refresh_ip", getClientIp(req));
    if (!ipLimit.allowed) return rateLimitExceededResponse(ipLimit);

    const body = await req.json();
    const parsed = mobileRefreshSchema.parse(body);

    const rotated = await rotateMobileSession(parsed.refreshToken);
    if (!rotated) {
      throw new HttpError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired.");
    }

    const memberships = await prisma.organizationMember.findMany({
      where: {
        userId: rotated.session.userId,
        status: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken,
      expiresInSeconds: rotated.expiresInSeconds,
      user: {
        id: rotated.session.user.id,
        name: rotated.session.user.name,
        email: rotated.session.user.email,
        activeOrganizationId: rotated.session.organizationId,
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
