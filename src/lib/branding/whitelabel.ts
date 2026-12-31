import { z } from "zod";

const HOSTNAME_REGEX = /^(?=.{4,253}$)([a-zA-Z0-9-]{1,63}\.)+[a-zA-Z]{2,63}$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export interface WhitelabelConfig {
  enabled: boolean;
  customDomain: string | null;
  brandDisplayName: string | null;
  primaryColorHex: string;
  logoUrl: string | null;
  fromEmail: string | null;
  replyToEmail: string | null;
  receiptFooterNote: string | null;
  updatedAt: string | null;
}

export const whitelabelConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    customDomain: z.string().trim().max(253).optional().nullable(),
    brandDisplayName: z.string().trim().max(120).optional().nullable(),
    primaryColorHex: z
      .string()
      .trim()
      .regex(HEX_COLOR_REGEX, "Primary brand color must be a 6-digit hex code (e.g. #635BFF).")
      .default("#635BFF"),
    logoUrl: z.string().trim().max(500).optional().nullable(),
    fromEmail: z.string().trim().email("Enter a valid From email address.").optional().nullable().or(z.literal("")),
    replyToEmail: z.string().trim().email("Enter a valid Reply-To email address.").optional().nullable().or(z.literal("")),
    receiptFooterNote: z.string().trim().max(240).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.customDomain?.trim()) {
      const d = val.customDomain.trim().toLowerCase();
      if (d === "localhost" || d.endsWith(".localhost") || !HOSTNAME_REGEX.test(d)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["customDomain"],
          message: "Enter a valid public domain or subdomain (e.g. fees.yourcollege.edu).",
        });
      }
    }
    if (val.logoUrl?.trim()) {
      const logo = val.logoUrl.trim();
      if (!logo.startsWith("https://") && !logo.startsWith("/")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["logoUrl"],
          message: "Logo URL must start with https:// or be a relative / path.",
        });
      }
    }
  });

export function normalizeWhitelabelConfig(raw: unknown): WhitelabelConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (key: string): string | null => {
    const v = obj[key];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const rawColor = str("primaryColorHex");

  return {
    enabled: Boolean(obj.enabled),
    customDomain: str("customDomain")?.toLowerCase() || null,
    brandDisplayName: str("brandDisplayName"),
    primaryColorHex: rawColor && HEX_COLOR_REGEX.test(rawColor) ? rawColor : "#635BFF",
    logoUrl: str("logoUrl"),
    fromEmail: str("fromEmail"),
    replyToEmail: str("replyToEmail"),
    receiptFooterNote: str("receiptFooterNote"),
    updatedAt: str("updatedAt"),
  };
}

export function extractWhitelabelConfigFromAddress(addressJson: unknown): WhitelabelConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeWhitelabelConfig({});
  }
  const container = addressJson as Record<string, unknown>;
  return normalizeWhitelabelConfig(container.whitelabelConfig);
}

export function mergeWhitelabelConfigIntoAddress(
  existingAddress: unknown,
  config: WhitelabelConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.whitelabelConfig = config;
  return base;
}
