import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { onboardingSchema } from "@nyx/validation";
import { COUNTRY_MARKET_PRESETS, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    return NextResponse.json({
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        legalName: ctx.organization.legalName,
        businessStructure: ctx.organization.businessStructure,
        businessType: ctx.organization.businessType,
        industry: ctx.organization.industry,
        country: ctx.organization.country,
        currency: ctx.organization.currency,
        timezone: ctx.organization.timezone,
        defaultLocale: ctx.organization.defaultLocale,
        website: ctx.organization.website,
        supportEmail: ctx.organization.supportEmail,
        phone: ctx.organization.phone,
        address: ctx.organization.address,
        taxIdLabel: ctx.organization.taxIdLabel,
        taxIdValue: ctx.organization.taxIdValue,
        preferredProviders: ctx.organization.preferredProviders,
        planTier: ctx.organization.planTier,
        onboardingCompletedAt: ctx.organization.onboardingCompletedAt?.toISOString() ?? null,
      },
      presets: {
        countries: COUNTRY_MARKET_PRESETS,
        currencies: Object.values(SUPPORTED_CURRENCIES),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const body = await req.json();
    const parsed = onboardingSchema.parse(body);

    const countryPreset = COUNTRY_MARKET_PRESETS.find((c) => c.code === parsed.country);
    const existingAddr =
      ctx.organization.address &&
      typeof ctx.organization.address === "object" &&
      !Array.isArray(ctx.organization.address)
        ? (ctx.organization.address as Record<string, unknown>)
        : {};
    const mergedAddress = parsed.address
      ? {
          ...(existingAddr.receivingProfile ? { receivingProfile: existingAddr.receivingProfile } : {}),
          ...(existingAddr.routeSplitConfig ? { routeSplitConfig: existingAddr.routeSplitConfig } : {}),
          ...(existingAddr.stripeConnectSplitConfig
            ? { stripeConnectSplitConfig: existingAddr.stripeConnectSplitConfig }
            : {}),
          ...(existingAddr.whitelabelConfig ? { whitelabelConfig: existingAddr.whitelabelConfig } : {}),
          ...(existingAddr.whatsappConfig ? { whatsappConfig: existingAddr.whatsappConfig } : {}),
          ...(existingAddr.collectionAutomation
            ? { collectionAutomation: existingAddr.collectionAutomation }
            : {}),
          ...(existingAddr.bankFeedConfig ? { bankFeedConfig: existingAddr.bankFeedConfig } : {}),
          ...(existingAddr.shopifyConfig ? { shopifyConfig: existingAddr.shopifyConfig } : {}),
          ...parsed.address,
        }
      : ctx.organization.address ?? undefined;

    const updated = await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: {
        name: parsed.name,
        legalName: parsed.legalName || null,
        businessStructure: parsed.businessStructure,
        businessType: parsed.businessType || parsed.industry || ctx.organization.businessType,
        industry: parsed.industry || null,
        country: parsed.country,
        currency: parsed.currency,
        timezone: parsed.timezone,
        defaultLocale: countryPreset?.defaultLocale || "en-US",
        website: parsed.website || null,
        supportEmail: parsed.supportEmail || null,
        phone: parsed.phone || null,
        address: mergedAddress as Prisma.InputJsonValue | undefined,
        taxIdLabel: parsed.taxIdLabel || null,
        taxIdValue: parsed.taxIdValue || null,
        preferredProviders: parsed.preferredProviders ?? ctx.organization.preferredProviders,
        onboardingCompletedAt: new Date(),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.onboarding_updated",
      resourceType: "Organization",
      resourceId: updated.id,
      metadata: {
        country: updated.country,
        currency: updated.currency,
        timezone: updated.timezone,
        businessStructure: updated.businessStructure,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      organization: {
        id: updated.id,
        name: updated.name,
        legalName: updated.legalName,
        businessStructure: updated.businessStructure,
        country: updated.country,
        currency: updated.currency,
        timezone: updated.timezone,
        onboardingCompletedAt: updated.onboardingCompletedAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
