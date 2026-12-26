import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { cancelPaymentById } from "@/lib/payment-engine/service";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const { reason } = z
      .object({ reason: z.string().max(240).optional() })
      .parse(body);

    const payment = await cancelPaymentById({
      organizationId: ctx.organization.id,
      paymentId: id,
      mode: ctx.organization.mode,
      reason,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
    });

    return NextResponse.json({ payment });
  } catch (err) {
    return handleApiError(err);
  }
}
