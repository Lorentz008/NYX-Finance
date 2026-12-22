import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";
import {
  validateOutboundWebhookUrl,
  WebhookSsrfError,
} from "@/lib/security/outbound-webhook";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_manage_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const parsed = z
      .object({
        active: z.boolean().optional(),
        url: z.string().url("Valid HTTPS webhook URL is required").optional(),
      })
      .refine((v) => v.active !== undefined || v.url !== undefined, {
        message: "Provide active or url to update.",
      })
      .parse(await req.json());

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    if (parsed.url) {
      try {
        await validateOutboundWebhookUrl(parsed.url, {
          allowSandboxHostWithoutDns: existing.mode === "TEST",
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
    }

    const updated = await prisma.webhook.update({
      where: { id },
      data: {
        ...(parsed.active !== undefined ? { active: parsed.active } : {}),
        ...(parsed.url !== undefined ? { url: parsed.url.trim() } : {}),
      },
      select: { id: true, url: true, active: true, events: true, secretPreview: true },
    });

    return NextResponse.json({ webhook: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_test_dispatch_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    const deliveries = await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: existing.events[0] || "payment.captured",
      payload: {
        testPing: true,
        webhookId: existing.id,
        message: "NYX simulated webhook verification event",
      },
    });

    return NextResponse.json({ deliveries });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_test_dispatch_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    await prisma.webhook.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
