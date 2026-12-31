import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { encryptString } from "@/lib/security/encryption";
import { recordAuditLog } from "@/lib/audit";
import {
  bankFeedConfigInputSchema,
  extractBankFeedConfigFromAddress,
  mergeBankFeedConfigIntoAddress,
  type BankFeedConfig,
} from "@/lib/banking/bank-feed";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const cfg = extractBankFeedConfigFromAddress(ctx.organization.address);
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    return NextResponse.json({
      config: {
        enabled: cfg.enabled,
        providerLabel: cfg.providerLabel,
        hasSecret: Boolean(cfg.webhookSecretEncrypted),
        updatedAt: cfg.updatedAt,
        webhookUrl: `${appOrigin}/api/webhooks/bank-feed/${ctx.organization.slug}`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const parsed = bankFeedConfigInputSchema.parse(await req.json());
    const existing = extractBankFeedConfigFromAddress(ctx.organization.address);

    let revealedSecret: string | null = null;
    let encryptedSecret = existing.webhookSecretEncrypted;

    if ((parsed.enabled && !encryptedSecret) || parsed.rotateSecret) {
      revealedSecret = `nyx_bk_${crypto.randomBytes(24).toString("hex")}`;
      encryptedSecret = encryptString(revealedSecret);
    }

    const nextConfig: BankFeedConfig = {
      enabled: parsed.enabled,
      providerLabel: parsed.providerLabel?.trim() || existing.providerLabel,
      webhookSecretEncrypted: encryptedSecret,
      updatedAt: new Date().toISOString(),
    };

    const merged = mergeBankFeedConfigIntoAddress(ctx.organization.address, nextConfig);
    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: merged as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.bank_feed_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        rotatedSecret: Boolean(revealedSecret),
      },
      ipAddress: getClientIp(req),
    });

    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    return NextResponse.json({
      config: {
        enabled: nextConfig.enabled,
        providerLabel: nextConfig.providerLabel,
        hasSecret: Boolean(nextConfig.webhookSecretEncrypted),
        updatedAt: nextConfig.updatedAt,
        webhookUrl: `${appOrigin}/api/webhooks/bank-feed/${ctx.organization.slug}`,
      },
      signingSecretOnce: revealedSecret,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
