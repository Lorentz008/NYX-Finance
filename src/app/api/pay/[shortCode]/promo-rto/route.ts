import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  applyPromoCodeServerSide,
  evaluateBuyerRtoRisk,
  extractPromoRulesFromAddress,
} from "@/lib/payments/promo-and-rto";

const checkSchema = z.object({
  promoCode: z.string().trim().max(40).optional(),
  buyerEmail: z.string().trim().max(120).optional(),
  buyerPhone: z.string().trim().max(32).optional(),
  postalCode: z.string().trim().max(16).optional(),
  isPrepaid: z.boolean().optional().default(true),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_view_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = checkSchema.parse(await req.json().catch(() => ({})));

    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
      include: {
        organization: { select: { id: true, address: true } },
      },
    });
    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    const promoRules = extractPromoRulesFromAddress(link.organization.address);

    const promoResult = parsed.promoCode
      ? applyPromoCodeServerSide({
          rules: promoRules,
          code: parsed.promoCode,
          payableMinor: remainingMinor,
          isPrepaid: parsed.isPrepaid,
        })
      : {
          valid: false,
          discountMinor: 0,
          finalAmountMinor: remainingMinor,
        };

    const rtoRisk = await evaluateBuyerRtoRisk({
      organizationId: link.organization.id,
      amountMinor: promoResult.finalAmountMinor,
      currency: link.currency,
      buyerEmail: parsed.buyerEmail || link.customerEmail,
      buyerPhone: parsed.buyerPhone || link.customerPhone,
      postalCode: parsed.postalCode,
    });

    return NextResponse.json({
      promo: promoResult,
      rtoRisk,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
