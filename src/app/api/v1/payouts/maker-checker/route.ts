import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";
import {
  canRoleApprovePayout,
  extractMakerCheckerConfigFromAddress,
  makerCheckerConfigInputSchema,
  mergeMakerCheckerConfigIntoAddress,
} from "@/lib/payouts/maker-checker";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:read");
    const makerChecker = extractMakerCheckerConfigFromAddress(ctx.organization.address);

    return NextResponse.json({
      makerChecker,
      userRole: ctx.role,
      canApprove: canRoleApprovePayout(ctx.role),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:write");
    const rl = await enforceRateLimitPolicy("payouts_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    if (!canRoleApprovePayout(ctx.role)) {
      throw new HttpError(
        403,
        "MAKER_CHECKER_ADMIN_REQUIRED",
        "Only OWNER, ADMIN, or FINANCE_MANAGER roles can configure payout dual-control rules."
      );
    }

    const parsed = makerCheckerConfigInputSchema.parse(await req.json());
    const nextConfig = {
      enabled: parsed.enabled,
      thresholdMinor: parsed.thresholdMinor,
      blockSelfApproval: parsed.blockSelfApproval,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeMakerCheckerConfigIntoAddress(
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
      action: "payouts.maker_checker_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: nextConfig,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      makerChecker: nextConfig,
      userRole: ctx.role,
      canApprove: true,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
