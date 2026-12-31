import crypto from "crypto";
import { z } from "zod";

export interface BankFeedConfig {
  enabled: boolean;
  providerLabel: string | null;
  webhookSecretEncrypted: string | null;
  updatedAt: string | null;
}

export const bankFeedConfigInputSchema = z.object({
  enabled: z.boolean().default(false),
  providerLabel: z.string().trim().max(80).optional().nullable(),
  rotateSecret: z.boolean().optional().default(false),
});

export function normalizeBankFeedConfig(raw: unknown): BankFeedConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (k: string) => (typeof obj[k] === "string" && obj[k].trim() ? obj[k].trim() : null);
  const sec = str("webhookSecretEncrypted");
  return {
    enabled: Boolean(obj.enabled && sec),
    providerLabel: str("providerLabel") || "Account Aggregator / Bank Webhook",
    webhookSecretEncrypted: sec,
    updatedAt: str("updatedAt"),
  };
}

export function extractBankFeedConfigFromAddress(addressJson: unknown): BankFeedConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeBankFeedConfig({});
  }
  return normalizeBankFeedConfig((addressJson as Record<string, unknown>).bankFeedConfig);
}

export function mergeBankFeedConfigIntoAddress(
  existingAddress: unknown,
  config: BankFeedConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.bankFeedConfig = config;
  return base;
}

export function verifyBankFeedSignature(params: {
  rawBody: string;
  signatureHeader: string;
  secret: string;
}): boolean {
  const expected = crypto
    .createHmac("sha256", params.secret)
    .update(params.rawBody, "utf8")
    .digest("hex");
  const sigBuf = Buffer.from(params.signatureHeader.trim(), "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
