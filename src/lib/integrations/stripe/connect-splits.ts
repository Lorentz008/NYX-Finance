import { z } from "zod";
import { calculateBpsMinor } from "@nyx/financial-core";

export const STRIPE_ACCOUNT_ID_REGEX = /^acct_[A-Za-z0-9]{6,36}$/;

export interface StripeConnectSplitConfig {
  enabled: boolean;
  destinationAccountId: string | null;
  recipientLabel: string | null;
  /** Platform application fee in basis points (e.g. 100 bps = 1.00%). */
  platformFeeBps: number;
  updatedAt: string | null;
}

export const stripeConnectSplitSchema = z
  .object({
    enabled: z.boolean().default(false),
    destinationAccountId: z.string().trim().max(48).optional().nullable(),
    recipientLabel: z.string().trim().max(120).optional().nullable(),
    platformFeeBps: z.number().int().min(0).max(9900).default(100),
  })
  .superRefine((val, ctx) => {
    if (val.enabled) {
      const acc = val.destinationAccountId?.trim() || "";
      if (!STRIPE_ACCOUNT_ID_REGEX.test(acc)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["destinationAccountId"],
          message: "Enter a valid Stripe Connected Account ID (e.g. acct_1NyxConnect01).",
        });
      }
      if (val.platformFeeBps <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["platformFeeBps"],
          message: "Platform commission (bps) must be greater than 0 when Connect split is enabled.",
        });
      }
    }
  });

export function normalizeStripeConnectSplit(raw: unknown): StripeConnectSplitConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const destinationAccountId =
    typeof obj.destinationAccountId === "string" && obj.destinationAccountId.trim()
      ? obj.destinationAccountId.trim()
      : null;

  return {
    enabled: Boolean(obj.enabled && destinationAccountId),
    destinationAccountId,
    recipientLabel:
      typeof obj.recipientLabel === "string" && obj.recipientLabel.trim()
        ? obj.recipientLabel.trim()
        : null,
    platformFeeBps:
      typeof obj.platformFeeBps === "number" && Number.isInteger(obj.platformFeeBps)
        ? Math.min(9900, Math.max(0, obj.platformFeeBps))
        : 100,
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.trim() ? obj.updatedAt.trim() : null,
  };
}

export function extractStripeSplitConfigFromAddress(
  addressJson: unknown
): StripeConnectSplitConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeStripeConnectSplit({});
  }
  const container = addressJson as Record<string, unknown>;
  return normalizeStripeConnectSplit(container.stripeConnectSplitConfig);
}

export function mergeStripeSplitConfigIntoAddress(
  existingAddress: unknown,
  config: StripeConnectSplitConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.stripeConnectSplitConfig = config;
  return base;
}

/**
 * Computes Stripe Connect destination charge split (`application_fee_amount` + merchant payout).
 */
export function computeStripeConnectFeeSplit(params: {
  grossAmountMinor: number;
  config: StripeConnectSplitConfig;
}): {
  shouldSplit: boolean;
  applicationFeeMinor: number;
  destinationAmountMinor: number;
} {
  if (
    !params.config.enabled ||
    !params.config.destinationAccountId ||
    params.grossAmountMinor <= 0 ||
    params.config.platformFeeBps <= 0
  ) {
    return {
      shouldSplit: false,
      applicationFeeMinor: 0,
      destinationAmountMinor: params.grossAmountMinor,
    };
  }

  const applicationFeeMinor = Math.min(
    params.grossAmountMinor - 1,
    Math.max(1, calculateBpsMinor(params.grossAmountMinor, params.config.platformFeeBps))
  );
  if (applicationFeeMinor <= 0) {
    return {
      shouldSplit: false,
      applicationFeeMinor: 0,
      destinationAmountMinor: params.grossAmountMinor,
    };
  }

  return {
    shouldSplit: true,
    applicationFeeMinor,
    destinationAmountMinor: params.grossAmountMinor - applicationFeeMinor,
  };
}
