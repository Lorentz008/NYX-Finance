import crypto from "crypto";

export interface CustomerPortalPayload {
  v: 1;
  oid: string; // organizationId
  cid: string; // customerId
  em: string;  // email
  exp: number; // unix seconds
}

function getPortalSigningSecret(): string {
  const secret =
    process.env.MOBILE_JWT_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("MOBILE_JWT_SECRET or NEXTAUTH_SECRET must be set in production.");
  }
  return "nyx-dev-only-customer-portal-signing-secret";
}

export function issueCustomerPortalToken(params: {
  organizationId: string;
  customerId: string;
  email: string;
  ttlSeconds?: number;
}): string {
  const payload: CustomerPortalPayload = {
    v: 1,
    oid: params.organizationId,
    cid: params.customerId,
    em: params.email.trim().toLowerCase(),
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 7 * 86_400),
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getPortalSigningSecret())
    .update(encoded, "utf8")
    .digest("base64url");

  return `${encoded}.${sig}`;
}

export function verifyCustomerPortalToken(token: string): CustomerPortalPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  let expectedSig: string;
  try {
    expectedSig = crypto
      .createHmac("sha256", getPortalSigningSecret())
      .update(encoded, "utf8")
      .digest("base64url");
  } catch {
    return null;
  }

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as CustomerPortalPayload;
    if (
      parsed.v !== 1 ||
      typeof parsed.oid !== "string" ||
      typeof parsed.cid !== "string" ||
      typeof parsed.em !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
