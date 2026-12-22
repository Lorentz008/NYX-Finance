import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateWebhookSecret } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";
import {
  validateOutboundWebhookUrl,
  WebhookSsrfError,
} from "@/lib/security/outbound-webhook";
import { encryptWebhookSecretForStorage } from "@/lib/payment-engine/webhook-secrets";

const webhookSchema = z.object({
  url: z.string().url("Valid HTTPS webhook URL is required"),
  description: z.string().max(200).optional(),
  events: z.array(z.string().min(1)).min(1, "Select at least one event"),
  mode: z.enum(["TEST", "LIVE"]).default("TEST"),
  maxRetries: z.number().int().min(1).max(10).optional().default(3),
  retryBackoffSeconds: z.number().int().min(10).max(3600).optional().default(60),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:read");
    const [webhooks, events] = await Promise.all([
      prisma.webhook.findMany({
        where: { organizationId: ctx.organization.id },
        select: {
          id: true,
          url: true,
          description: true,
          events: true,
          secretPreview: true,
          active: true,
          mode: true,
          maxRetries: true,
          retryBackoffSeconds: true,
          lastRotatedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.webhookEvent.findMany({
        where: { organizationId: ctx.organization.id },
        include: { webhook: { select: { url: true } } },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    ]);
    return NextResponse.json({ webhooks, events });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_manage_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = webhookSchema.parse(await req.json());

    try {
      await validateOutboundWebhookUrl(parsed.url, {
        allowSandboxHostWithoutDns: parsed.mode === "TEST",
      });
    } catch (err) {
      throw new HttpError(
        400,
        "INVALID_WEBHOOK_URL",
        err instanceof WebhookSsrfError
          ? err.message
          : "Webhook URL failed security validation."
      );
    }

    const secret = generateWebhookSecret();
    const encryptedFields = encryptWebhookSecretForStorage(secret.rawSecret);

    const webhook = await prisma.webhook.create({
      data: {
        organizationId: ctx.organization.id,
        url: parsed.url.trim(),
        description: parsed.description?.trim() || null,
        events: parsed.events,
        secretPreview: secret.secretPreview,
        signingSecret: encryptedFields.signingSecret,
        signingSecretEncrypted: encryptedFields.signingSecretEncrypted,
        active: true,
        mode: parsed.mode,
        maxRetries: parsed.maxRetries,
        retryBackoffSeconds: parsed.retryBackoffSeconds,
      },
      select: {
        id: true,
        url: true,
        description: true,
        events: true,
        secretPreview: true,
        active: true,
        mode: true,
        maxRetries: true,
        retryBackoffSeconds: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "webhook.created",
      resourceType: "Webhook",
      resourceId: webhook.id,
    });

    return NextResponse.json(
      { webhook, signingSecret: secret.rawSecret },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
