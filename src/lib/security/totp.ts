import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { decryptString, encryptString } from "@/lib/security/encryption";
import { sha256Hex } from "@/lib/crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.trim().toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${char}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength: number = 20): string {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
  digits?: number;
  periodSeconds?: number;
}): string {
  const label = encodeURIComponent(`${params.issuer}:${params.accountName}`);
  const query = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: "SHA1",
    digits: String(params.digits ?? 6),
    period: String(params.periodSeconds ?? 30),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export function generateTotpCode(
  secret: string,
  timestampMs: number = Date.now(),
  periodSeconds: number = 30,
  digits: number = 6
): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timestampMs / 1000 / periodSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

export function verifyTotpCode(params: {
  secret: string;
  token: string;
  windowSteps?: number;
  timestampMs?: number;
  periodSeconds?: number;
  digits?: number;
}): boolean {
  const digits = params.digits ?? 6;
  const periodSeconds = params.periodSeconds ?? 30;
  const windowSteps = params.windowSteps ?? 1;
  const now = params.timestampMs ?? Date.now();
  const normalizedToken = params.token.trim().replace(/\s+/g, "");

  if (!new RegExp(`^\\d{${digits}}$`).test(normalizedToken)) {
    return false;
  }

  const candidateBuf = Buffer.from(normalizedToken, "utf8");
  for (let step = -windowSteps; step <= windowSteps; step++) {
    const checkTime = now + step * periodSeconds * 1000;
    const expected = generateTotpCode(params.secret, checkTime, periodSeconds, digits);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (
      expectedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(expectedBuf, candidateBuf)
    ) {
      return true;
    }
  }

  return false;
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(5).toString("hex").toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

function hashRecoveryCode(email: string, code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return sha256Hex(`nyx_totp_recovery:${email.toLowerCase()}:${normalized}`);
}

export async function getUserTwoFactorStatus(email: string): Promise<{
  enabled: boolean;
  pendingSetup: boolean;
  remainingRecoveryCodes: number;
  enabledAt: string | null;
}> {
  const normalizedEmail = email.trim().toLowerCase();
  const [activeRow, pendingRow, remainingRecoveryCodes] = await Promise.all([
    prisma.verificationToken.findFirst({
      where: { email: normalizedEmail, type: "TOTP_ACTIVE", usedAt: null },
      orderBy: { createdAt: "desc" },
    }),
    prisma.verificationToken.findFirst({
      where: {
        email: normalizedEmail,
        type: "TOTP_PENDING",
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.verificationToken.count({
      where: { email: normalizedEmail, type: "TOTP_RECOVERY", usedAt: null },
    }),
  ]);

  return {
    enabled: Boolean(activeRow),
    pendingSetup: Boolean(pendingRow),
    remainingRecoveryCodes,
    enabledAt: activeRow ? activeRow.createdAt.toISOString() : null,
  };
}

export async function startUserTwoFactorSetup(email: string): Promise<{
  secret: string;
  otpauthUri: string;
}> {
  const normalizedEmail = email.trim().toLowerCase();
  const secret = generateTotpSecret();
  const encryptedSecret = encryptString(secret);

  await prisma.verificationToken.deleteMany({
    where: { email: normalizedEmail, type: "TOTP_PENDING" },
  });

  await prisma.verificationToken.create({
    data: {
      email: normalizedEmail,
      tokenHash: `totp_p:${encryptedSecret}`,
      type: "TOTP_PENDING",
      expiresAt: new Date(Date.now() + 30 * 60_000),
    },
  });

  return {
    secret,
    otpauthUri: buildOtpAuthUri({
      issuer: "NYX Finance",
      accountName: normalizedEmail,
      secret,
    }),
  };
}

export async function confirmAndEnableUserTwoFactor(params: {
  email: string;
  code: string;
}): Promise<{ enabled: boolean; recoveryCodes: string[] }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const pending = await prisma.verificationToken.findFirst({
    where: {
      email: normalizedEmail,
      type: "TOTP_PENDING",
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!pending || !pending.tokenHash.startsWith("totp_p:")) {
    return { enabled: false, recoveryCodes: [] };
  }

  const secret = decryptString(pending.tokenHash.slice("totp_p:".length));
  if (!verifyTotpCode({ secret, token: params.code })) {
    return { enabled: false, recoveryCodes: [] };
  }

  const recoveryCodes = generateRecoveryCodes(8);

  await prisma.$transaction(async (tx) => {
    await tx.verificationToken.deleteMany({
      where: {
        email: normalizedEmail,
        type: { in: ["TOTP_ACTIVE", "TOTP_PENDING", "TOTP_RECOVERY"] },
      },
    });

    await tx.verificationToken.create({
      data: {
        email: normalizedEmail,
        tokenHash: `totp_a:${encryptString(secret)}`,
        type: "TOTP_ACTIVE",
        expiresAt: new Date("2099-12-31T23:59:59.000Z"),
      },
    });

    for (const rc of recoveryCodes) {
      await tx.verificationToken.create({
        data: {
          email: normalizedEmail,
          tokenHash: hashRecoveryCode(normalizedEmail, rc),
          type: "TOTP_RECOVERY",
          expiresAt: new Date("2099-12-31T23:59:59.000Z"),
        },
      });
    }
  });

  return { enabled: true, recoveryCodes };
}

export async function verifyUserTwoFactorChallenge(params: {
  email: string;
  code: string;
}): Promise<{ verified: boolean; usedRecoveryCode: boolean }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const activeRow = await prisma.verificationToken.findFirst({
    where: { email: normalizedEmail, type: "TOTP_ACTIVE", usedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!activeRow || !activeRow.tokenHash.startsWith("totp_a:")) {
    return { verified: true, usedRecoveryCode: false };
  }

  const clean = params.code.trim();
  const secret = decryptString(activeRow.tokenHash.slice("totp_a:".length));
  if (verifyTotpCode({ secret, token: clean })) {
    return { verified: true, usedRecoveryCode: false };
  }

  const recHash = hashRecoveryCode(normalizedEmail, clean);
  const updated = await prisma.verificationToken.updateMany({
    where: {
      email: normalizedEmail,
      type: "TOTP_RECOVERY",
      tokenHash: recHash,
      usedAt: null,
    },
    data: { usedAt: new Date() },
  });

  return { verified: updated.count > 0, usedRecoveryCode: updated.count > 0 };
}

export async function disableUserTwoFactor(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  await prisma.verificationToken.deleteMany({
    where: {
      email: normalizedEmail,
      type: { in: ["TOTP_ACTIVE", "TOTP_PENDING", "TOTP_RECOVERY"] },
    },
  });
}
