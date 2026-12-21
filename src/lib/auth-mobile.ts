import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_DAYS = 30;

export interface MobileAccessClaims {
  sub: string;
  sid: string;
  orgId: string | null;
  iat: number;
  exp: number;
}

function getMobileJwtSecret(): string {
  const secret = process.env.MOBILE_JWT_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("MOBILE_JWT_SECRET or NEXTAUTH_SECRET must be set in production.");
    }
    return "nyx-dev-only-mobile-jwt-secret-change-me";
  }
  return secret;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function signMobileAccessToken(params: {
  userId: string;
  sessionId: string;
  organizationId: string | null;
  ttlSeconds?: number;
}): { token: string; expiresInSeconds: number } {
  const ttl = params.ttlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims: MobileAccessClaims = {
    sub: params.userId,
    sid: params.sessionId,
    orgId: params.organizationId,
    iat: now,
    exp: now + ttl,
  };
  const payload = base64UrlEncode(JSON.stringify(claims));
  const signature = crypto
    .createHmac("sha256", getMobileJwtSecret())
    .update(`${header}.${payload}`)
    .digest("base64url");

  return {
    token: `${header}.${payload}.${signature}`,
    expiresInSeconds: ttl,
  };
}

export function verifyMobileAccessToken(token: string): MobileAccessClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac("sha256", getMobileJwtSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");

  const sigBuf = Buffer.from(sigB64, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadB64)) as MobileAccessClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.sid || !parsed.exp || parsed.exp < now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function issueMobileSession(params: {
  userId: string;
  organizationId: string;
  deviceName?: string;
  platform?: string;
}) {
  const rawRefreshToken = `nyx_rt_${crypto.randomBytes(32).toString("hex")}`;
  const refreshTokenHash = sha256Hex(rawRefreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86_400_000);

  const session = await prisma.mobileSession.create({
    data: {
      userId: params.userId,
      organizationId: params.organizationId,
      refreshTokenHash,
      deviceName: params.deviceName?.slice(0, 100) || null,
      platform: params.platform || "mobile",
      expiresAt,
    },
  });

  const access = signMobileAccessToken({
    userId: params.userId,
    sessionId: session.id,
    organizationId: params.organizationId,
  });

  return {
    sessionId: session.id,
    accessToken: access.token,
    refreshToken: rawRefreshToken,
    expiresInSeconds: access.expiresInSeconds,
  };
}

export async function rotateMobileSession(rawRefreshToken: string) {
  const tokenHash = sha256Hex(rawRefreshToken.trim());
  const existing = await prisma.mobileSession.findUnique({
    where: { refreshTokenHash: tokenHash },
    include: { user: true, organization: true },
  });

  if (!existing || existing.revokedAt || existing.expiresAt <= new Date()) {
    return null;
  }

  const membership = await prisma.organizationMember.findFirst({
    where: {
      userId: existing.userId,
      organizationId: existing.organizationId,
      status: "ACTIVE",
      organization: { deletedAt: null },
    },
  });

  if (!membership) {
    await prisma.mobileSession.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  const nextRefresh = `nyx_rt_${crypto.randomBytes(32).toString("hex")}`;
  const nextHash = sha256Hex(nextRefresh);
  const nextExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86_400_000);

  await prisma.mobileSession.update({
    where: { id: existing.id },
    data: {
      refreshTokenHash: nextHash,
      expiresAt: nextExpiresAt,
      lastUsedAt: new Date(),
    },
  });

  const access = signMobileAccessToken({
    userId: existing.userId,
    sessionId: existing.id,
    organizationId: existing.organizationId,
  });

  return {
    session: existing,
    accessToken: access.token,
    refreshToken: nextRefresh,
    expiresInSeconds: access.expiresInSeconds,
  };
}

export async function revokeMobileSession(rawRefreshToken: string): Promise<boolean> {
  const tokenHash = sha256Hex(rawRefreshToken.trim());
  const res = await prisma.mobileSession.updateMany({
    where: { refreshTokenHash: tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return res.count > 0;
}
