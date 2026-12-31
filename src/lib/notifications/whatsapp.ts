import { z } from "zod";
import { decryptString } from "@/lib/security/encryption";
import { logStructured } from "@/lib/audit";

export interface WhatsAppConfig {
  enabled: boolean;
  phoneNumberId: string | null;
  businessAccountId: string | null;
  accessTokenEncrypted: string | null;
  defaultCountryCode: string;
  updatedAt: string | null;
}

export const whatsappConfigInputSchema = z
  .object({
    enabled: z.boolean().default(false),
    phoneNumberId: z.string().trim().max(64).optional().nullable(),
    businessAccountId: z.string().trim().max(64).optional().nullable(),
    accessToken: z.string().trim().max(600).optional().nullable(),
    defaultCountryCode: z.string().trim().regex(/^\d{1,4}$/).default("91"),
  })
  .superRefine((val, ctx) => {
    if (val.enabled && !val.phoneNumberId?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["phoneNumberId"],
        message: "Meta WhatsApp Phone Number ID is required when Cloud API is enabled.",
      });
    }
  });

export function normalizeWhatsAppConfig(raw: unknown): WhatsAppConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (key: string): string | null => {
    const v = obj[key];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const phoneNumberId = str("phoneNumberId");
  const accessTokenEncrypted = str("accessTokenEncrypted");
  return {
    enabled: Boolean(obj.enabled && phoneNumberId && accessTokenEncrypted),
    phoneNumberId,
    businessAccountId: str("businessAccountId"),
    accessTokenEncrypted,
    defaultCountryCode: str("defaultCountryCode") || "91",
    updatedAt: str("updatedAt"),
  };
}

export function extractWhatsAppConfigFromAddress(addressJson: unknown): WhatsAppConfig {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeWhatsAppConfig({});
  }
  const container = addressJson as Record<string, unknown>;
  return normalizeWhatsAppConfig(container.whatsappConfig);
}

export function mergeWhatsAppConfigIntoAddress(
  existingAddress: unknown,
  config: WhatsAppConfig
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.whatsappConfig = config;
  return base;
}

export function formatPhoneForWhatsApp(
  phone: string,
  defaultCountryCode: string = "91"
): string | null {
  const digits = phone.replace(/[^\d]/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digits}`;
  }
  return digits;
}

export async function sendWhatsAppCloudMessage(params: {
  config: WhatsAppConfig;
  toPhone: string;
  bodyText: string;
}): Promise<{ delivered: boolean; messageId?: string; reason?: string }> {
  if (!params.config.enabled || !params.config.phoneNumberId || !params.config.accessTokenEncrypted) {
    return { delivered: false, reason: "WHATSAPP_NOT_CONFIGURED" };
  }

  const normalizedPhone = formatPhoneForWhatsApp(
    params.toPhone,
    params.config.defaultCountryCode
  );
  if (!normalizedPhone) {
    return { delivered: false, reason: "INVALID_RECIPIENT_PHONE" };
  }

  let token: string;
  try {
    token = decryptString(params.config.accessTokenEncrypted);
  } catch {
    return { delivered: false, reason: "TOKEN_DECRYPT_FAILED" };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(params.config.phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizedPhone,
          type: "text",
          text: {
            preview_url: true,
            body: params.bodyText.slice(0, 4096),
          },
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      logStructured("warn", "whatsapp_cloud_api_failed", {
        status: res.status,
        error: json.error?.message?.slice(0, 120),
      });
      return { delivered: false, reason: json.error?.message || `HTTP_${res.status}` };
    }

    return {
      delivered: true,
      messageId: json.messages?.[0]?.id,
    };
  } catch (err) {
    logStructured("error", "whatsapp_cloud_api_error", {
      message: err instanceof Error ? err.message : "unknown",
    });
    return { delivered: false, reason: "NETWORK_ERROR" };
  }
}
