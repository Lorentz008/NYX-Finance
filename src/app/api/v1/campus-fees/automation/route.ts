import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";
import {
  collectionAutomationSchema,
  extractCollectionAutomationFromAddress,
  mergeCollectionAutomationIntoAddress,
  type CollectionAutomationConfig,
} from "@/lib/campus/automation-rules";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const config = extractCollectionAutomationFromAddress(ctx.organization.address);
    return NextResponse.json({ config });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const parsed = collectionAutomationSchema.parse(await req.json());

    const nextConfig: CollectionAutomationConfig = {
      ...parsed,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeCollectionAutomationIntoAddress(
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
      action: "campus_fee.automation_config_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        autoRemindEnabled: nextConfig.autoRemindEnabled,
        autoLateFeeEnabled: nextConfig.autoLateFeeEnabled,
        lateFeeDailyMinor: nextConfig.lateFeeDailyMinor,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ config: nextConfig });
  } catch (err) {
    return handleApiError(err);
  }
}
