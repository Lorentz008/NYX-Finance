import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { encryptString } from "@/lib/security/encryption";
import { recordAuditLog } from "@/lib/audit";
import {
  courierConfigInputSchema,
  courierSyncRequestSchema,
  extractCourierConfigFromAddress,
  mergeCourierConfigIntoAddress,
  syncLiveCourierData,
} from "@/lib/integrations/courier/sync";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const cfg = extractCourierConfigFromAddress(ctx.organization.address);

    return NextResponse.json({
      courier: {
        enabled: cfg.enabled,
        shiprocketEmail: cfg.shiprocketEmail,
        hasShiprocketCredentials: Boolean(cfg.shiprocketEmail && cfg.shiprocketPasswordEncrypted),
        hasDelhiveryToken: Boolean(cfg.delhiveryApiTokenEncrypted),
        lastSyncedAt: cfg.lastSyncedAt,
        lastSyncedCount: cfg.lastSyncedCount,
        updatedAt: cfg.updatedAt,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = courierConfigInputSchema.parse(await req.json());
    const existing = extractCourierConfigFromAddress(ctx.organization.address);

    const nextShiprocketEmail =
      parsed.shiprocketEmail && parsed.shiprocketEmail.trim().length > 0
        ? parsed.shiprocketEmail.trim().toLowerCase()
        : existing.shiprocketEmail;

    const nextShiprocketPasswordEncrypted =
      parsed.shiprocketPassword && parsed.shiprocketPassword.trim().length > 0
        ? encryptString(parsed.shiprocketPassword.trim())
        : existing.shiprocketPasswordEncrypted;

    const nextDelhiveryTokenEncrypted =
      parsed.delhiveryApiToken && parsed.delhiveryApiToken.trim().length > 0
        ? encryptString(parsed.delhiveryApiToken.trim())
        : existing.delhiveryApiTokenEncrypted;

    const hasAnyCredentials =
      Boolean(nextShiprocketEmail && nextShiprocketPasswordEncrypted) ||
      Boolean(nextDelhiveryTokenEncrypted);

    if (parsed.enabled && !hasAnyCredentials) {
      throw new HttpError(
        400,
        "COURIER_CREDENTIALS_REQUIRED",
        "Provide Shiprocket API credentials or a Delhivery API token before enabling live sync."
      );
    }

    const nextConfig = {
      enabled: Boolean(parsed.enabled && hasAnyCredentials),
      shiprocketEmail: nextShiprocketEmail,
      shiprocketPasswordEncrypted: nextShiprocketPasswordEncrypted,
      delhiveryApiTokenEncrypted: nextDelhiveryTokenEncrypted,
      lastSyncedAt: existing.lastSyncedAt,
      lastSyncedCount: existing.lastSyncedCount,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeCourierConfigIntoAddress(ctx.organization.address, nextConfig);

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integrations.courier_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        hasShiprocket: Boolean(nextConfig.shiprocketEmail && nextConfig.shiprocketPasswordEncrypted),
        hasDelhivery: Boolean(nextConfig.delhiveryApiTokenEncrypted),
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      courier: {
        enabled: nextConfig.enabled,
        shiprocketEmail: nextConfig.shiprocketEmail,
        hasShiprocketCredentials: Boolean(
          nextConfig.shiprocketEmail && nextConfig.shiprocketPasswordEncrypted
        ),
        hasDelhiveryToken: Boolean(nextConfig.delhiveryApiTokenEncrypted),
        lastSyncedAt: nextConfig.lastSyncedAt,
        lastSyncedCount: nextConfig.lastSyncedCount,
        updatedAt: nextConfig.updatedAt,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const cfg = extractCourierConfigFromAddress(ctx.organization.address);
    const hasCreds =
      Boolean(cfg.shiprocketEmail && cfg.shiprocketPasswordEncrypted) ||
      Boolean(cfg.delhiveryApiTokenEncrypted);

    if (!cfg.enabled || !hasCreds) {
      throw new HttpError(
        400,
        "COURIER_NOT_CONFIGURED",
        "Save Shiprocket or Delhivery credentials first before syncing live shipments."
      );
    }

    let rawBody: unknown = {};
    try {
      rawBody = await req.json();
    } catch {
      rawBody = {};
    }
    const parsed = courierSyncRequestSchema.parse(rawBody);

    const summary = await syncLiveCourierData({
      organizationId: ctx.organization.id,
      config: cfg,
      delhiveryWaybills: parsed.delhiveryWaybills,
    });

    const nextConfig = {
      ...cfg,
      lastSyncedAt: new Date().toISOString(),
      lastSyncedCount: summary.syncedCount,
      updatedAt: new Date().toISOString(),
    };
    const mergedAddress = mergeCourierConfigIntoAddress(ctx.organization.address, nextConfig);

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integrations.courier_synced",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        syncedCount: summary.syncedCount,
        shiprocketCount: summary.shiprocketCount,
        delhiveryCount: summary.delhiveryCount,
        rtoCount: summary.rtoCount,
        ndrCount: summary.ndrCount,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ summary });
  } catch (err) {
    return handleApiError(err);
  }
}
