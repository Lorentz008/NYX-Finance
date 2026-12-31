import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { encryptString } from "@/lib/security/encryption";
import { recordAuditLog } from "@/lib/audit";
import {
  extractWhatsAppConfigFromAddress,
  mergeWhatsAppConfigIntoAddress,
  sendWhatsAppCloudMessage,
  whatsappConfigInputSchema,
  type WhatsAppConfig,
} from "@/lib/notifications/whatsapp";

const testSendSchema = z.object({
  toPhone: z.string().trim().min(8).max(24),
  message: z.string().trim().min(2).max(1000).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const cfg = extractWhatsAppConfigFromAddress(ctx.organization.address);

    return NextResponse.json({
      config: {
        enabled: cfg.enabled,
        phoneNumberId: cfg.phoneNumberId,
        businessAccountId: cfg.businessAccountId,
        hasAccessToken: Boolean(cfg.accessTokenEncrypted),
        defaultCountryCode: cfg.defaultCountryCode,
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
    const parsed = whatsappConfigInputSchema.parse(await req.json());
    const existing = extractWhatsAppConfigFromAddress(ctx.organization.address);

    const nextEncryptedToken = parsed.accessToken?.trim()
      ? encryptString(parsed.accessToken.trim())
      : existing.accessTokenEncrypted;

    if (parsed.enabled && !nextEncryptedToken) {
      throw new HttpError(
        400,
        "WHATSAPP_TOKEN_REQUIRED",
        "Provide a Meta WhatsApp Cloud API permanent access token."
      );
    }

    const nextConfig: WhatsAppConfig = {
      enabled: parsed.enabled,
      phoneNumberId: parsed.phoneNumberId?.trim() || null,
      businessAccountId: parsed.businessAccountId?.trim() || null,
      accessTokenEncrypted: nextEncryptedToken,
      defaultCountryCode: parsed.defaultCountryCode,
      updatedAt: new Date().toISOString(),
    };

    const merged = mergeWhatsAppConfigIntoAddress(ctx.organization.address, nextConfig);
    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: merged as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.whatsapp_config_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        phoneNumberId: nextConfig.phoneNumberId,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      config: {
        enabled: nextConfig.enabled,
        phoneNumberId: nextConfig.phoneNumberId,
        businessAccountId: nextConfig.businessAccountId,
        hasAccessToken: Boolean(nextConfig.accessTokenEncrypted),
        defaultCountryCode: nextConfig.defaultCountryCode,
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
    const parsed = testSendSchema.parse(await req.json());
    const cfg = extractWhatsAppConfigFromAddress(ctx.organization.address);

    if (!cfg.enabled) {
      throw new HttpError(
        400,
        "WHATSAPP_NOT_ENABLED",
        "Enable and save your Meta WhatsApp Cloud API credentials first."
      );
    }

    const res = await sendWhatsAppCloudMessage({
      config: cfg,
      toPhone: parsed.toPhone,
      bodyText:
        parsed.message ||
        `Hello from ${ctx.organization.name} via NYX Finance — your WhatsApp Cloud API notification channel is connected.`,
    });

    if (!res.delivered) {
      throw new HttpError(
        400,
        "WHATSAPP_SEND_FAILED",
        res.reason || "Meta Graph API rejected WhatsApp message delivery."
      );
    }

    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
