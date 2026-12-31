import crypto from "crypto";
import { z } from "zod";
import { getCurrencyDecimals } from "@nyx/financial-core";

export interface ShopifyConfig {
  enabled: boolean;
  storeDomain: string | null;
  webhookSecretEncrypted: string | null;
  adminAccessTokenEncrypted: string | null;
  lastSyncedAt: string | null;
  updatedAt: string | null;
}

export const shopifyConfigInputSchema = z.object({
  enabled: z.boolean().default(true),
  storeDomain: z.string().trim().max(200).optional().nullable(),
  webhookSecret: z.string().trim().max(250).optional().nullable(),
  adminAccessToken: z.string().trim().max(250).optional().nullable(),
});

export function normalizeShopifyConfig(raw: unknown): ShopifyConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (k: string) =>
    typeof obj[k] === "string" && obj[k].trim() ? obj[k].trim() : null;
  const secret = str("webhookSecretEncrypted");
  const adminTok = str("adminAccessTokenEncrypted");
  return {
    enabled: Boolean(obj.enabled && (secret || adminTok)),
    storeDomain: str("storeDomain")?.toLowerCase() || null,
    webhookSecretEncrypted: secret,
    adminAccessTokenEncrypted: adminTok,
    lastSyncedAt: str("lastSyncedAt"),
    updatedAt: str("updatedAt"),
  };
}

export function extractShopifyConfigFromAddress(addressJson: unknown): ShopifyConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeShopifyConfig({});
  }
  return normalizeShopifyConfig((addressJson as Record<string, unknown>).shopifyConfig);
}

export function mergeShopifyConfigIntoAddress(
  existingAddress: unknown,
  config: ShopifyConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.shopifyConfig = config;
  return base;
}

/**
 * Verifies Shopify's standard Base64-encoded HMAC-SHA256 header (`X-Shopify-Hmac-Sha256`).
 */
export function verifyShopifyWebhookHmac(params: {
  rawBody: string;
  hmacHeader: string | null;
  secret: string;
}): boolean {
  if (!params.hmacHeader || !params.secret) return false;
  const expected = crypto
    .createHmac("sha256", params.secret)
    .update(params.rawBody, "utf8")
    .digest("base64");
  const a = Buffer.from(params.hmacHeader.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function parseShopifyDecimalToMinor(
  amountStr: string | number | undefined,
  currency: string
): number {
  if (amountStr === undefined || amountStr === null) return 0;
  const str = String(amountStr).trim();
  if (!str) return 0;
  const decimals = getCurrencyDecimals(currency);
  const [whole = "0", frac = ""] = str.split(".");
  const scale = 10 ** decimals;
  return (
    Math.abs(Number.parseInt(whole || "0", 10)) * scale +
    Number.parseInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0", 10)
  );
}
