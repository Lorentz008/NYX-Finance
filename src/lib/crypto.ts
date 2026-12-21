import crypto from "crypto";

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

export function generateApiKey(mode: "TEST" | "LIVE"): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefix = mode === "LIVE" ? "nyx_live_" : "nyx_test_";
  const token = crypto.randomBytes(24).toString("hex");
  const rawKey = `${prefix}${token}`;
  const keyPrefix = `${rawKey.slice(0, 16)}...${rawKey.slice(-4)}`;
  const keyHash = sha256Hex(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function generateWebhookSecret(): {
  rawSecret: string;
  secretPreview: string;
} {
  const rawSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const secretPreview = `whsec_...${rawSecret.slice(-6)}`;
  return { rawSecret, secretPreview };
}

export function signWebhookPayload(
  payload: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000)
): string {
  const signedContent = `${timestampSec}.${payload}`;
  const hmac = crypto.createHmac("sha256", secret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampSec},v1=${hmac}`;
}

export function verifyWebhookSignature(
  payload: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds: number = 300
): boolean {
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((part) => {
      const [k, v] = part.split("=");
      return [k?.trim(), v?.trim()];
    })
  );

  const tsStr = parts["t"];
  const sig = parts["v1"];
  if (!tsStr || !sig) return false;

  const timestampSec = Number.parseInt(tsStr, 10);
  if (!Number.isFinite(timestampSec)) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${payload}`, "utf8")
    .digest("hex");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export function generateShortCode(prefix: string = "lnk"): string {
  return `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
}

export function generateUtr(prefix: string = "NYXUTR"): string {
  const rand = crypto.randomInt(100000000, 999999999);
  return `${prefix}${Date.now().toString().slice(-6)}${rand}`;
}

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordHash",
  "cvv",
  "cvc",
  "pin",
  "upiPin",
  "cardNumber",
  "panNumber",
  "secret",
  "signingSecret",
  "rawKey",
  "token",
  "authorization",
]);

export function redactSensitiveData<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key) || /secret|password|cvv|pin|card.?num/i.test(key)) {
      output[key] = "[REDACTED]";
    } else if (typeof val === "object" && val !== null) {
      output[key] = redactSensitiveData(val);
    } else {
      output[key] = val;
    }
  }
  return output as T;
}
