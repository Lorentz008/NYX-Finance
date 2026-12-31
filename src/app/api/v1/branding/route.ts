import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";
import {
  extractWhitelabelConfigFromAddress,
  mergeWhitelabelConfigIntoAddress,
  whitelabelConfigSchema,
  type WhitelabelConfig,
} from "@/lib/branding/whitelabel";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const config = extractWhitelabelConfigFromAddress(ctx.organization.address);
    return NextResponse.json({ config });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const parsed = whitelabelConfigSchema.parse(await req.json());

    const nextConfig: WhitelabelConfig = {
      enabled: parsed.enabled,
      customDomain: parsed.customDomain?.trim().toLowerCase() || null,
      brandDisplayName: parsed.brandDisplayName?.trim() || null,
      primaryColorHex: parsed.primaryColorHex,
      logoUrl: parsed.logoUrl?.trim() || null,
      fromEmail: parsed.fromEmail?.trim() || null,
      replyToEmail: parsed.replyToEmail?.trim() || null,
      receiptFooterNote: parsed.receiptFooterNote?.trim() || null,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeWhitelabelConfigIntoAddress(
      ctx.organization.address,
      nextConfig
    );

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.whitelabel_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        customDomain: nextConfig.customDomain,
        fromEmail: nextConfig.fromEmail,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ config: nextConfig });
  } catch (err) {
    return handleApiError(err);
  }
}
