import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { encryptString } from "@/lib/security/encryption";
import { recordAuditLog } from "@/lib/audit";
import {
  extractShopifyConfigFromAddress,
  mergeShopifyConfigIntoAddress,
  shopifyConfigInputSchema,
} from "@/lib/integrations/shopify/store-webhook";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const cfg = extractShopifyConfigFromAddress(ctx.organization.address);
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    return NextResponse.json({
      shopify: {
        enabled: cfg.enabled,
        storeDomain: cfg.storeDomain,
        hasSecret: Boolean(cfg.webhookSecretEncrypted),
        updatedAt: cfg.updatedAt,
        webhookUrl: `${appOrigin}/api/webhooks/shopify/${ctx.organization.slug}`,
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

    const parsed = shopifyConfigInputSchema.parse(await req.json());
    const existing = extractShopifyConfigFromAddress(ctx.organization.address);

    const secretEncrypted = parsed.webhookSecret?.trim()
      ? encryptString(parsed.webhookSecret.trim())
      : existing.webhookSecretEncrypted;

    if (parsed.enabled && !secretEncrypted) {
      throw new HttpError(
        400,
        "SHOPIFY_SECRET_REQUIRED",
        "Paste your Shopify Admin Webhook Signing Secret to enable automatic order sync."
      );
    }

    const nextConfig = {
      enabled: Boolean(parsed.enabled && secretEncrypted),
      storeDomain: parsed.storeDomain?.trim().toLowerCase() || existing.storeDomain,
      webhookSecretEncrypted: secretEncrypted,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeShopifyConfigIntoAddress(ctx.organization.address, nextConfig);

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integrations.shopify_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        storeDomain: nextConfig.storeDomain,
      },
      ipAddress: getClientIp(req),
    });

    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    return NextResponse.json({
      shopify: {
        enabled: nextConfig.enabled,
        storeDomain: nextConfig.storeDomain,
        hasSecret: Boolean(nextConfig.webhookSecretEncrypted),
        updatedAt: nextConfig.updatedAt,
        webhookUrl: `${appOrigin}/api/webhooks/shopify/${ctx.organization.slug}`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
