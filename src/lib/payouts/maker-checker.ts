import type { MemberRole } from "@prisma/client";
import { z } from "zod";

export const MAKER_CHECKER_PENDING_PREFIX = "MAKER_CHECKER_PENDING_APPROVAL:";
export const MAKER_CHECKER_REJECTED_PREFIX = "MAKER_CHECKER_REJECTED:";

export const APPROVAL_ROLES: ReadonlySet<MemberRole> = new Set([
  "OWNER",
  "ADMIN",
  "FINANCE_MANAGER",
]);

export interface MakerCheckerConfig {
  enabled: boolean;
  thresholdMinor: number;
  blockSelfApproval: boolean;
  updatedAt: string | null;
}

export interface MakerCheckerHoldMetadata {
  makerId: string | null;
  makerEmail: string | null;
  rail: "SANDBOX" | "RAZORPAYX" | "STRIPE";
  providerConnectionId: string | null;
  razorpayxAccountNumber: string | null;
  razorpayxFundAccountId: string | null;
  accountNumberOrVpa: string | null;
  stripeDestinationAccountId: string | null;
}

export const makerCheckerConfigInputSchema = z.object({
  enabled: z.boolean(),
  thresholdMinor: z.number().int().min(0).max(1_000_000_000),
  blockSelfApproval: z.boolean().default(true),
});

export function extractMakerCheckerConfigFromAddress(address: unknown): MakerCheckerConfig {
  const defaults: MakerCheckerConfig = {
    enabled: false,
    thresholdMinor: 5_000_000, // INR 50,000 default
    blockSelfApproval: true,
    updatedAt: null,
  };
  if (!address || typeof address !== "object" || Array.isArray(address)) {
    return defaults;
  }
  const obj = address as Record<string, unknown>;
  const raw = obj.makerCheckerConfig;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }
  const cfg = raw as Record<string, unknown>;
  return {
    enabled: Boolean(cfg.enabled),
    thresholdMinor:
      typeof cfg.thresholdMinor === "number" && cfg.thresholdMinor >= 0
        ? Math.floor(cfg.thresholdMinor)
        : defaults.thresholdMinor,
    blockSelfApproval:
      typeof cfg.blockSelfApproval === "boolean" ? cfg.blockSelfApproval : true,
    updatedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
  };
}

export function mergeMakerCheckerConfigIntoAddress(
  existingAddress: unknown,
  nextConfig: MakerCheckerConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.makerCheckerConfig = nextConfig;
  return base;
}

export function canRoleApprovePayout(role: MemberRole): boolean {
  return APPROVAL_ROLES.has(role);
}

export function shouldHoldForMakerChecker(params: {
  config: MakerCheckerConfig;
  role: MemberRole;
  amountMinor: number;
}): boolean {
  if (!params.config.enabled) return false;
  if (canRoleApprovePayout(params.role)) return false;
  return params.amountMinor >= params.config.thresholdMinor;
}

export function encodeMakerCheckerHoldReason(meta: MakerCheckerHoldMetadata): string {
  return `${MAKER_CHECKER_PENDING_PREFIX}${JSON.stringify(meta)}`;
}

export function parseMakerCheckerHoldReason(
  failureReason: string | null | undefined
): MakerCheckerHoldMetadata | null {
  if (!failureReason || !failureReason.startsWith(MAKER_CHECKER_PENDING_PREFIX)) {
    return null;
  }
  const jsonPart = failureReason.slice(MAKER_CHECKER_PENDING_PREFIX.length);
  try {
    const parsed = JSON.parse(jsonPart) as Partial<MakerCheckerHoldMetadata>;
    const rail =
      parsed.rail === "RAZORPAYX" || parsed.rail === "STRIPE" ? parsed.rail : "SANDBOX";
    return {
      makerId: typeof parsed.makerId === "string" ? parsed.makerId : null,
      makerEmail: typeof parsed.makerEmail === "string" ? parsed.makerEmail : null,
      rail,
      providerConnectionId:
        typeof parsed.providerConnectionId === "string" ? parsed.providerConnectionId : null,
      razorpayxAccountNumber:
        typeof parsed.razorpayxAccountNumber === "string" ? parsed.razorpayxAccountNumber : null,
      razorpayxFundAccountId:
        typeof parsed.razorpayxFundAccountId === "string" ? parsed.razorpayxFundAccountId : null,
      accountNumberOrVpa:
        typeof parsed.accountNumberOrVpa === "string" ? parsed.accountNumberOrVpa : null,
      stripeDestinationAccountId:
        typeof parsed.stripeDestinationAccountId === "string"
          ? parsed.stripeDestinationAccountId
          : null,
    };
  } catch {
    return {
      makerId: null,
      makerEmail: null,
      rail: "SANDBOX",
      providerConnectionId: null,
      razorpayxAccountNumber: null,
      razorpayxFundAccountId: null,
      accountNumberOrVpa: null,
      stripeDestinationAccountId: null,
    };
  }
}
