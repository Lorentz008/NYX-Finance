import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { encryptJson } from "@/lib/security/encryption";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import { recordAuditLog } from "@/lib/audit";

interface OAuthStatePayload {
  organizationId: string;
  userId: string;
  mode: "TEST" | "LIVE";
  exp: number;
  nonce: string;
}

function verifyOAuthState(rawState: string): OAuthStatePayload {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new HttpError(500, "AUTH_MISCONFIGURED", "NEXTAUTH_SECRET is not configured.");
  }
  const [body, sig] = rawState.split(".");
  if (!body || !sig) {
    throw new HttpError(400, "INVALID_OAUTH_STATE", "Malformed Stripe OAuth state.");
  }
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpError(400, "INVALID_OAUTH_STATE", "Stripe OAuth state signature mismatch.");
  }
  const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as OAuthStatePayload;
  if (!parsed.exp || Date.now() > parsed.exp) {
    throw new HttpError(400, "EXPIRED_OAUTH_STATE", "Stripe OAuth session expired. Please retry.");
  }
  return parsed;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const rawState = url.searchParams.get("state");
    const errParam = url.searchParams.get("error");

    const baseRedirect = new URL("/dashboard/integrations", url.origin);
    if (errParam) {
      baseRedirect.searchParams.set("stripe_error", url.searchParams.get("error_description") || errParam);
      return NextResponse.redirect(baseRedirect);
    }
    if (!code || !rawState) {
      throw new HttpError(400, "MISSING_OAUTH_PARAMS", "Stripe authorization code or state missing.");
    }

    const state = verifyOAuthState(rawState);
    if (state.organizationId !== ctx.organization.id || (ctx.userId && state.userId !== ctx.userId)) {
      throw new HttpError(403, "OAUTH_TENANT_MISMATCH", "Stripe OAuth state does not match active workspace.");
    }

    const platformSecret = process.env.STRIPE_SECRET_KEY?.trim();
    if (!platformSecret) {
      throw new HttpError(501, "STRIPE_SECRET_MISSING", "Server STRIPE_SECRET_KEY is required to complete OAuth.");
    }

    const tokenRes = await fetch("https://connect.stripe.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_secret: platformSecret,
      }).toString(),
      signal: AbortSignal.timeout(12_000),
    });

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      stripe_user_id?: string;
      livemode?: boolean;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.stripe_user_id) {
      throw new HttpError(
        400,
        "STRIPE_OAUTH_EXCHANGE_FAILED",
        tokenJson.error_description || "Failed to exchange Stripe authorization code."
      );
    }

    const mode = tokenJson.livemode ? "LIVE" : "TEST";
    const caps = getDefaultCapabilities("stripe");
    const encryptedCredentials = encryptJson({
      apiSecret: tokenJson.access_token,
      apiKeyId: tokenJson.stripe_user_id,
    });

    const existing = await prisma.providerConnection.findFirst({
      where: {
        organizationId: ctx.organization.id,
        provider: "STRIPE",
        providerAccountId: tokenJson.stripe_user_id,
      },
    });

    const conn = existing
      ? await prisma.providerConnection.update({
          where: { id: existing.id },
          data: {
            mode,
            connectionStatus: "CONNECTED",
            encryptedCredentials,
            lastSyncError: null,
          },
        })
      : await prisma.providerConnection.create({
          data: {
            organizationId: ctx.organization.id,
            provider: "STRIPE",
            displayName: `Stripe Connect (${tokenJson.stripe_user_id})`,
            mode,
            providerAccountId: tokenJson.stripe_user_id,
            encryptedCredentials,
            capabilities: caps as unknown as Prisma.InputJsonValue,
            connectionStatus: "CONNECTED",
          },
        });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integration.stripe_oauth_connected",
      resourceType: "ProviderConnection",
      resourceId: conn.id,
      metadata: {
        stripeUserId: tokenJson.stripe_user_id,
        mode,
      },
      ipAddress: getClientIp(req),
    });

    baseRedirect.searchParams.set("stripe", "connected");
    return NextResponse.redirect(baseRedirect);
  } catch (err) {
    return handleApiError(err);
  }
}
