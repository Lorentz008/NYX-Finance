import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateWebhookSecret } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";
import { encryptWebhookSecretForStorage } from "@/lib/payment-engine/webhook-secrets";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_manage_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook endpoint not found.");
    }

    const nextSecret = generateWebhookSecret();
    const encryptedFields = encryptWebhookSecretForStorage(nextSecret.rawSecret);
    const updated = await prisma.webhook.update({
      where: { id },
      data: {
        secretPreview: nextSecret.secretPreview,
        signingSecret: encryptedFields.signingSecret,
        signingSecretEncrypted: encryptedFields.signingSecretEncrypted,
        lastRotatedAt: new Date(),
      },
      select: {
        id: true,
        url: true,
        secretPreview: true,
        lastRotatedAt: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "webhook.secret_rotated",
      resourceType: "Webhook",
      resourceId: id,
    });

    return NextResponse.json({
      webhook: updated,
      signingSecret: nextSecret.rawSecret,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
