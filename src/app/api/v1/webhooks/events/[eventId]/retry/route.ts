import { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { redeliverWebhookEvent } from "@/lib/payment-engine/webhooks";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("webhooks_retry_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { eventId } = await context.params;
    const event = await redeliverWebhookEvent({
      organizationId: ctx.organization.id,
      eventId,
    });
    return NextResponse.json({ event });
  } catch (err) {
    return handleApiError(err);
  }
}
