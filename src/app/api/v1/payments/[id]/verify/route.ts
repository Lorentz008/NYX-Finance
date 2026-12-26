import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getPaymentProvider } from "@/lib/payment-engine/provider-registry";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const rl = await enforceRateLimitPolicy("payments_verify_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const payment = await prisma.payment.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!payment) {
      throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }
    const provider = getPaymentProvider(ctx.organization.mode);
    const verification = await provider.verifyPayment(
      payment.providerPaymentId || payment.id
    );
    return NextResponse.json({
      paymentId: payment.id,
      provider: provider.name,
      isSimulated: provider.isSimulated,
      verified: verification.verified,
      providerStatus: verification.status,
      recordedStatus: payment.status,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
