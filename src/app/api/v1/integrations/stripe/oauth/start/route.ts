import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { assertEntitlementLimit } from "@/lib/billing/entitlements";

function signOAuthState(payload: {
  organizationId: string;
  userId: string;
  mode: "TEST" | "LIVE";
  exp: number;
  nonce: string;
}): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new HttpError(500, "AUTH_MISCONFIGURED", "NEXTAUTH_SECRET is not configured.");
  }
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    await assertEntitlementLimit(ctx.organization.id, { type: "provider_connection" });

    const clientId = process.env.STRIPE_CLIENT_ID?.trim();
    if (!clientId) {
      throw new HttpError(
        501,
        "STRIPE_OAUTH_NOT_CONFIGURED",
        "Stripe Connect OAuth is not configured on this server (STRIPE_CLIENT_ID missing). You can paste a Stripe Secret or Restricted API key instead."
      );
    }

    const appUrl = (
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXTAUTH_URL ||
      new URL(req.url).origin
    ).replace(/\/+$/, "");

    const redirectUri = `${appUrl}/api/v1/integrations/stripe/oauth/callback`;
    const state = signOAuthState({
      organizationId: ctx.organization.id,
      userId: ctx.userId ?? "",
      mode: ctx.organization.mode,
      exp: Date.now() + 15 * 60_000,
      nonce: crypto.randomBytes(12).toString("hex"),
    });

    const authorizeUrl = new URL("https://connect.stripe.com/oauth/authorize");
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("scope", "read_write");
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);
    authorizeUrl.searchParams.set("state", state);

    return NextResponse.json({
      authorizeUrl: authorizeUrl.toString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
