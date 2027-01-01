import { prisma } from "@/lib/prisma";

export interface PromoRule {
  code: string;
  discountBps: number; // e.g. 200 = 2%
  flatMinor?: number;
  maxDiscountMinor?: number;
  minOrderMinor?: number;
  prepaidOnly?: boolean;
  active?: boolean;
}

export function extractPromoRulesFromAddress(address: unknown): PromoRule[] {
  if (!address || typeof address !== "object" || Array.isArray(address)) return [];
  const raw = (address as Record<string, unknown>).promoRules;
  if (!Array.isArray(raw)) return [];
  const rules: PromoRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const code = typeof obj.code === "string" ? obj.code.trim().toUpperCase() : "";
    if (!code) continue;
    const active = obj.active !== false;
    if (!active) continue;
    rules.push({
      code,
      discountBps:
        typeof obj.discountBps === "number"
          ? Math.max(0, Math.min(5000, Math.trunc(obj.discountBps)))
          : 0,
      flatMinor:
        typeof obj.flatMinor === "number" && obj.flatMinor > 0
          ? Math.trunc(obj.flatMinor)
          : undefined,
      maxDiscountMinor:
        typeof obj.maxDiscountMinor === "number" && obj.maxDiscountMinor > 0
          ? Math.trunc(obj.maxDiscountMinor)
          : undefined,
      minOrderMinor:
        typeof obj.minOrderMinor === "number" && obj.minOrderMinor > 0
          ? Math.trunc(obj.minOrderMinor)
          : undefined,
      prepaidOnly: obj.prepaidOnly === true,
      active: true,
    });
  }
  return rules;
}

export function applyPromoCodeServerSide(params: {
  rules: PromoRule[];
  code: string;
  payableMinor: number;
  isPrepaid?: boolean;
}): {
  valid: boolean;
  reason?: string;
  code?: string;
  discountMinor: number;
  finalAmountMinor: number;
} {
  const normalized = params.code.trim().toUpperCase();
  const rule = params.rules.find((r) => r.code === normalized);
  if (!rule) {
    return {
      valid: false,
      reason: "Invalid or inactive promo code.",
      discountMinor: 0,
      finalAmountMinor: params.payableMinor,
    };
  }
  if (rule.prepaidOnly && params.isPrepaid === false) {
    return {
      valid: false,
      reason: `Promo ${rule.code} applies to prepaid / UPI orders only.`,
      discountMinor: 0,
      finalAmountMinor: params.payableMinor,
    };
  }
  if (rule.minOrderMinor && params.payableMinor < rule.minOrderMinor) {
    return {
      valid: false,
      reason: "Order amount is below the minimum threshold for this promo code.",
      discountMinor: 0,
      finalAmountMinor: params.payableMinor,
    };
  }

  let discountMinor = Math.round((params.payableMinor * rule.discountBps) / 10_000);
  if (rule.flatMinor) discountMinor += rule.flatMinor;
  if (rule.maxDiscountMinor) discountMinor = Math.min(discountMinor, rule.maxDiscountMinor);
  discountMinor = Math.max(0, Math.min(discountMinor, Math.max(0, params.payableMinor - 100)));

  return {
    valid: true,
    code: rule.code,
    discountMinor,
    finalAmountMinor: Math.max(100, params.payableMinor - discountMinor),
  };
}

export async function evaluateBuyerRtoRisk(params: {
  organizationId: string;
  amountMinor: number;
  currency: string;
  buyerEmail?: string | null;
  buyerPhone?: string | null;
  postalCode?: string | null;
}): Promise<{
  riskTier: "LOW" | "MEDIUM" | "HIGH";
  riskScore: number;
  reasons: string[];
  recommendedMode: "STANDARD" | "PARTIAL_COD_DEPOSIT" | "PREPAID_ONLY";
  recommendedDepositMinor: number;
}> {
  const reasons: string[] = [];
  let score = 12;

  const normalizedEmail = params.buyerEmail?.trim().toLowerCase() || null;
  const normalizedPhone = params.buyerPhone?.trim() || null;

  if (normalizedEmail || normalizedPhone) {
    const matchingCustomer = await prisma.customer.findFirst({
      where: {
        organizationId: params.organizationId,
        deletedAt: null,
        OR: [
          ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
          ...(normalizedPhone ? [{ phone: normalizedPhone }] : []),
        ],
      },
      select: { id: true },
    });

    if (matchingCustomer) {
      const [rtoFails, openOrLostDisputes] = await Promise.all([
        prisma.externalTransaction.count({
          where: {
            organizationId: params.organizationId,
            customerId: matchingCustomer.id,
            status: { in: ["FAILED", "CANCELLED"] },
          },
        }),
        prisma.dispute.count({
          where: {
            organizationId: params.organizationId,
            payment: { customerId: matchingCustomer.id },
            status: { in: ["OPEN", "UNDER_REVIEW", "LOST"] },
          },
        }),
      ]);

      if (rtoFails > 0) {
        score += Math.min(45, rtoFails * 25);
        reasons.push(`${rtoFails} prior failed/RTO order(s) on file`);
      }
      if (openOrLostDisputes > 0) {
        score += Math.min(45, openOrLostDisputes * 35);
        reasons.push(`${openOrLostDisputes} prior dispute/chargeback record(s)`);
      }
    }
  }

  // High-ticket INR order guard (> INR 15,000 COD carries steep RTO exposure)
  if (params.currency.toUpperCase() === "INR" && params.amountMinor >= 1_500_000) {
    score += 20;
    reasons.push("High-AOV luxury garment (>= ₹15,000)");
  }

  const zip = params.postalCode?.trim() || "";
  if (zip && !/^\d{6}$/.test(zip) && params.currency.toUpperCase() === "INR") {
    score += 15;
    reasons.push("Unverified Indian delivery PIN format");
  }

  const riskScore = Math.min(100, score);
  const riskTier: "LOW" | "MEDIUM" | "HIGH" =
    riskScore >= 60 ? "HIGH" : riskScore >= 30 ? "MEDIUM" : "LOW";

  const recommendedMode =
    riskTier === "HIGH"
      ? "PREPAID_ONLY"
      : riskTier === "MEDIUM"
        ? "PARTIAL_COD_DEPOSIT"
        : "STANDARD";

  // Recommend ₹500 shipping confirmation deposit (INR 50,000 paise) or 10% capped at ₹2,500
  const recommendedDepositMinor =
    params.currency.toUpperCase() === "INR"
      ? Math.min(params.amountMinor, Math.max(50_000, Math.min(250_000, Math.round(params.amountMinor * 0.1))))
      : Math.min(params.amountMinor, Math.round(params.amountMinor * 0.1));

  return {
    riskTier,
    riskScore,
    reasons,
    recommendedMode,
    recommendedDepositMinor,
  };
}
