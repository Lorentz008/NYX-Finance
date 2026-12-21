import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userId) {
      throw new HttpError(403, "USER_CONTEXT_REQUIRED", "This endpoint requires a user session.");
    }

    const memberships = await prisma.organizationMember.findMany({
      where: {
        userId: ctx.userId,
        status: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({
      user: {
        id: ctx.userId,
        name: ctx.userName,
        email: ctx.userEmail,
        activeOrganizationId: ctx.organization.id,
      },
      activeOrganization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        legalName: ctx.organization.legalName,
        slug: ctx.organization.slug,
        mode: ctx.organization.mode,
        country: ctx.organization.country,
        currency: ctx.organization.currency,
        timezone: ctx.organization.timezone,
        businessStructure: ctx.organization.businessStructure,
        planTier: ctx.organization.planTier,
        isDemo: ctx.organization.isDemo,
        onboardingCompletedAt: ctx.organization.onboardingCompletedAt?.toISOString() ?? null,
        role: ctx.role,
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
