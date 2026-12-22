import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyWebhookSignature } from "@/lib/crypto";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { requireTenantContext } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { resolveWebhookSigningSecret } from "@/lib/payment-engine/webhook-secrets";

const verifySchema = z.object({
  webhookId: z.string().optional(),
  payload: z.string().min(1),
  signatureHeader: z.string().min(1),
  secret: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:read");
    const rl = await enforceRateLimitPolicy("webhooks_verify_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = verifySchema.parse(await req.json());

    let secret = parsed.secret;
    if (!secret && parsed.webhookId) {
      const wh = await prisma.webhook.findFirst({
        where: { id: parsed.webhookId, organizationId: ctx.organization.id },
      });
      if (wh) {
        secret = resolveWebhookSigningSecret(wh);
      }
    }

    if (!secret) {
      return NextResponse.json(
        { verified: false, reason: "Missing signing secret or webhook endpoint." },
        { status: 400 }
      );
    }

    const verified = verifyWebhookSignature(
      parsed.payload,
      parsed.signatureHeader,
      secret
    );

    return NextResponse.json({ verified });
  } catch (err) {
    return handleApiError(err);
  }
}
