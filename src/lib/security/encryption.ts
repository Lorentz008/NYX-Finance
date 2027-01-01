import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const PREFIX = "enc:v1";

function parseKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === 32) {
    return b64;
  }
  // Derive deterministic 256-bit key only if passphrase length >= 32
  if (trimmed.length >= 32) {
    return crypto.createHash("sha256").update(trimmed, "utf8").digest();
  }
  throw new Error(
    "Encryption key must be a 32-byte base64/hex string or >=32 character secret."
  );
}

function getActiveKey(): { keyId: string; key: Buffer } {
  const keyId = (process.env.CREDENTIAL_ENCRYPTION_KEY_ID || "k1").replace(/:/g, "");
  const envKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

  if (envKey && envKey.trim().length > 0) {
    return { keyId, key: parseKeyMaterial(envKey) };
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY must be configured in production to encrypt provider credentials."
    );
  }

  // Non-production dev/test fallback derived from NEXTAUTH_SECRET or local dev constant
  const devSeed =
    process.env.NEXTAUTH_SECRET || "nyx-dev-only-nonprod-fallback-encryption-seed";
  const key = crypto
    .createHash("sha256")
    .update(`nyx-credential-dev:${devSeed}`, "utf8")
    .digest();
  return { keyId: "dev", key };
}

function getDecryptionKeyForId(keyId: string): Buffer {
  const active = getActiveKey();
  if (keyId === active.keyId) {
    return active.key;
  }

  const prevKey = process.env.CREDENTIAL_ENCRYPTION_PREVIOUS_KEY;
  const prevKeyId = (process.env.CREDENTIAL_ENCRYPTION_PREVIOUS_KEY_ID || "k0").replace(/:/g, "");
  if (prevKey && keyId === prevKeyId) {
    return parseKeyMaterial(prevKey);
  }

  if (keyId === "dev" && process.env.NODE_ENV !== "production") {
    return active.key;
  }

  throw new Error(`Unknown encryption key ID '${keyId}'.`);
}

export function isEncryptionConfigured(): boolean {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!raw) return false;
  try {
    parseKeyMaterial(raw);
    return true;
  } catch {
    return false;
  }
}

export function encryptString(plaintext: string): string {
  const { keyId, key } = getActiveKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    PREFIX,
    keyId,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function decryptString(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 6 || `${parts[0]}:${parts[1]}` !== PREFIX) {
    throw new Error("Invalid encrypted payload format.");
  }

  const [, , keyId, ivB64, tagB64, cipherB64] = parts;
  if (!keyId || !ivB64 || !tagB64 || !cipherB64) {
    throw new Error("Malformed encrypted payload segments.");
  }

  const key = getDecryptionKeyForId(keyId);
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(cipherB64, "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

export function encryptJson(value: Record<string, unknown>): string {
  return encryptString(JSON.stringify(value));
}

export function decryptJson<T = Record<string, unknown>>(payload: string): T {
  return JSON.parse(decryptString(payload)) as T;
}

export function rotateEncryptedValue(payload: string): string {
  const plaintext = decryptString(payload);
  return encryptString(plaintext);
}
