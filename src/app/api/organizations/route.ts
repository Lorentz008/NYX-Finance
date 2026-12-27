import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthSession } from "@/lib/auth";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { provisionDemoOrganization } from "@/lib/demo-seed";
import { recordAuditLog } from "@/lib/audit";

import { currencyCodeSchema } from "@nyx/validation";
import { COUNTRY_MARKET_PRESETS } from "@nyx/financial-core";

const createOrgSchema = z.object({
  name: z.string().min(2).max(100),
  businessType: z.string().min(2).max(80).optional(),
  country: z.string().trim().toUpperCase().min(2).max(4).optional().default("US"),
  currency: currencyCodeSchema.optional().default("USD"),
  timezone: z.string().trim().min(2).max(64).optional(),
  provisionDemo: z.boolean().optional().default(false),
});

export async function GET() {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const memberships = await prisma.organizationMember.findMany({
      where: {
        userId: session.user.id,
        status: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { activeOrganizationId: true },
    });

    return NextResponse.json({
      activeOrganizationId:
        user?.activeOrganizationId ?? memberships[0]?.organizationId ?? null,
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        mode: m.organization.mode,
        country: m.organization.country,
        currency: m.organization.currency,
        timezone: m.organization.timezone,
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

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id || !session.user.email) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const rl = await enforceRateLimitPolicy("org_create_user", session.user.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const parsed = createOrgSchema.parse(body);

    if (parsed.provisionDemo) {
      const demo = await provisionDemoOrganization({
        userId: session.user.id,
        userEmail: session.user.email,
        orgName: parsed.name.trim(),
        slugPrefix: parsed.name.trim(),
      });
      return NextResponse.json({ organization: demo.organization }, { status: 201 });
    }

    const slugBase =
      parsed.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "nyx-org";

    const preset = COUNTRY_MARKET_PRESETS.find((c) => c.code === parsed.country);
    const org = await prisma.organization.create({
      data: {
        name: parsed.name.trim(),
        slug: `${slugBase}-${Date.now().toString(36)}`,
        businessType: parsed.businessType || "SaaS & Technology",
        country: parsed.country,
        currency: parsed.currency || preset?.defaultCurrency || "USD",
        timezone: parsed.timezone || preset?.defaultTimezone || "UTC",
        defaultLocale: preset?.defaultLocale || "en-US",
        supportEmail: session.user.email,
        mode: "TEST",
        isDemo: false,
        members: {
          create: {
            userId: session.user.id,
            role: "OWNER",
            status: "ACTIVE",
          },
        },
      },
    });

    await prisma.user.update({
      where: { id: session.user.id },
      data: { activeOrganizationId: org.id },
    });

    await recordAuditLog({
      organizationId: org.id,
      actorId: session.user.id,
      actorEmail: session.user.email,
      action: "organization.created",
      resourceType: "Organization",
      resourceId: org.id,
    });

    return NextResponse.json({ organization: org }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const schema = z.object({
      name: z.string().min(2).max(100).optional(),
      businessType: z.string().min(2).max(80).optional(),
      website: z.string().url().or(z.literal("")).optional(),
      supportEmail: z.string().email().optional(),
      currency: currencyCodeSchema.optional(),
      country: z.string().trim().toUpperCase().min(2).max(4).optional(),
      timezone: z.string().trim().min(2).max(64).optional(),
      mode: z.enum(["TEST", "LIVE"]).optional(),
      gstin: z.string().max(24).optional(),
      pan: z.string().max(16).optional(),
    });
    const parsed = schema.parse(await req.json());

    const updated = await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: {
        ...(parsed.name ? { name: parsed.name.trim() } : {}),
        ...(parsed.businessType ? { businessType: parsed.businessType } : {}),
        ...(parsed.website !== undefined ? { website: parsed.website || null } : {}),
        ...(parsed.supportEmail ? { supportEmail: parsed.supportEmail } : {}),
        ...(parsed.currency ? { currency: parsed.currency } : {}),
        ...(parsed.country ? { country: parsed.country } : {}),
        ...(parsed.timezone ? { timezone: parsed.timezone } : {}),
        ...(parsed.mode ? { mode: parsed.mode } : {}),
        ...(parsed.gstin !== undefined ? { gstin: parsed.gstin || null } : {}),
        ...(parsed.pan !== undefined ? { pan: parsed.pan || null } : {}),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: parsed,
    });

    return NextResponse.json({ organization: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    if (ctx.role !== "OWNER") {
      throw new HttpError(
        403,
        "OWNER_REQUIRED",
        "Only a workspace Owner can permanently delete an organization."
      );
    }

    const body = z
      .object({
        confirmSlug: z.string().trim().min(1),
      })
      .parse(await req.json());

    if (body.confirmSlug !== ctx.organization.slug) {
      throw new HttpError(
        400,
        "SLUG_CONFIRMATION_MISMATCH",
        "Confirmation slug does not match this organization."
      );
    }

    const orgId = ctx.organization.id;
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: orgId },
        data: { deletedAt: now },
      });

      await tx.providerConnection.updateMany({
        where: { organizationId: orgId },
        data: {
          connectionStatus: "DISCONNECTED",
          encryptedCredentials: null,
          webhookSecretEncrypted: null,
        },
      });

      await tx.apiKey.updateMany({
        where: { organizationId: orgId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.webhook.updateMany({
        where: { organizationId: orgId, active: true },
        data: { active: false },
      });

      await tx.mobileSession.updateMany({
        where: { organizationId: orgId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.pushDeviceToken.updateMany({
        where: { organizationId: orgId, active: true },
        data: { active: false },
      });

      if (ctx.userId) {
        const fallbackMembership = await tx.organizationMember.findFirst({
          where: {
            userId: ctx.userId,
            status: "ACTIVE",
            organizationId: { not: orgId },
            organization: { deletedAt: null },
          },
          orderBy: { createdAt: "asc" },
        });
        await tx.user.update({
          where: { id: ctx.userId },
          data: { activeOrganizationId: fallbackMembership?.organizationId ?? null },
        });
      }
    });

    await recordAuditLog({
      organizationId: orgId,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.deleted",
      resourceType: "Organization",
      resourceId: orgId,
      metadata: { slug: ctx.organization.slug },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ deleted: true, organizationId: orgId });
  } catch (err) {
    return handleApiError(err);
  }
}
