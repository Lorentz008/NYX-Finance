import { z } from "zod";
import { calculateBpsMinor } from "@nyx/financial-core";

export const RAZORPAY_ACCOUNT_ID_REGEX = /^acc_[A-Za-z0-9]{6,32}$/;

export interface RouteSplitConfig {
  enabled: boolean;
  linkedAccountId: string | null;
  recipientLabel: string | null;
  /** Platform or sub-account split in basis points (e.g. 100 bps = 1.00%, 9900 bps = 99.00%). */
  splitBps: number;
  /** "TO_LINKED_ACCOUNT_MINUS_FEE" sends (100% - splitBps) to linked account so platform keeps splitBps; "COMMISSION_TO_LINKED" sends exact splitBps to linked account. */
  splitMode: "RETAIN_PLATFORM_COMMISSION" | "TRANSFER_PERCENT_TO_ACCOUNT";
  onHoldUntilSettlement: boolean;
  updatedAt: string | null;
}

export const routeSplitConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    linkedAccountId: z.string().trim().max(48).optional().nullable(),
    recipientLabel: z.string().trim().max(120).optional().nullable(),
    splitBps: z.number().int().min(0).max(9900).default(100),
    splitMode: z
      .enum(["RETAIN_PLATFORM_COMMISSION", "TRANSFER_PERCENT_TO_ACCOUNT"])
      .default("RETAIN_PLATFORM_COMMISSION"),
    onHoldUntilSettlement: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.enabled) {
      const acc = val.linkedAccountId?.trim() || "";
      if (!RAZORPAY_ACCOUNT_ID_REGEX.test(acc)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["linkedAccountId"],
          message: "Enter a valid Razorpay Route Linked Account ID (e.g. acc_NyxCollege01).",
        });
      }
      if (val.splitBps <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["splitBps"],
          message: "Split percentage (in basis points) must be greater than 0 when Route is enabled.",
        });
      }
    }
  });

export function normalizeRouteSplitConfig(raw: unknown): RouteSplitConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const linkedAccountId =
    typeof obj.linkedAccountId === "string" && obj.linkedAccountId.trim()
      ? obj.linkedAccountId.trim()
      : null;

  return {
    enabled: Boolean(obj.enabled && linkedAccountId),
    linkedAccountId,
    recipientLabel:
      typeof obj.recipientLabel === "string" && obj.recipientLabel.trim()
        ? obj.recipientLabel.trim()
        : null,
    splitBps:
      typeof obj.splitBps === "number" && Number.isInteger(obj.splitBps)
        ? Math.min(9900, Math.max(0, obj.splitBps))
        : 100,
    splitMode:
      obj.splitMode === "TRANSFER_PERCENT_TO_ACCOUNT"
        ? "TRANSFER_PERCENT_TO_ACCOUNT"
        : "RETAIN_PLATFORM_COMMISSION",
    onHoldUntilSettlement: Boolean(obj.onHoldUntilSettlement),
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.trim() ? obj.updatedAt.trim() : null,
  };
}

export function extractRouteSplitConfigFromAddress(addressJson: unknown): RouteSplitConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeRouteSplitConfig({});
  }
  const container = addressJson as Record<string, unknown>;
  return normalizeRouteSplitConfig(container.routeSplitConfig);
}

export function mergeRouteSplitConfigIntoAddress(
  existingAddress: unknown,
  config: RouteSplitConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.routeSplitConfig = config;
  return base;
}

/**
 * Computes exact integer minor-unit Route transfer amount for a payment.
 * Uses BigInt half-up rounding via `calculateBpsMinor` and prevents zero/overflow splits.
 */
export function computeRouteTransferSplit(params: {
  grossAmountMinor: number;
  config: RouteSplitConfig;
}): {
  shouldTransfer: boolean;
  transferAmountMinor: number;
  retainedAmountMinor: number;
} {
  if (
    !params.config.enabled ||
    !params.config.linkedAccountId ||
    params.grossAmountMinor <= 0 ||
    params.config.splitBps <= 0
  ) {
    return {
      shouldTransfer: false,
      transferAmountMinor: 0,
      retainedAmountMinor: params.grossAmountMinor,
    };
  }

  const commissionMinor = calculateBpsMinor(params.grossAmountMinor, params.config.splitBps);
  const transferAmountMinor =
    params.config.splitMode === "RETAIN_PLATFORM_COMMISSION"
      ? Math.max(0, params.grossAmountMinor - commissionMinor)
      : Math.min(params.grossAmountMinor, commissionMinor);

  if (transferAmountMinor <= 0) {
    return {
      shouldTransfer: false,
      transferAmountMinor: 0,
      retainedAmountMinor: params.grossAmountMinor,
    };
  }

  return {
    shouldTransfer: true,
    transferAmountMinor,
    retainedAmountMinor: params.grossAmountMinor - transferAmountMinor,
  };
}
