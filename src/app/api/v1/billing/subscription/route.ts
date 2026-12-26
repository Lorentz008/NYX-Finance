import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  changeOrganizationPlan,
  getOrganizationBillingSnapshot,
} from "@/lib/billing/entitlements";
import {
  createStripeSaasCheckoutSession,
  createStripeSaasPortalSession,
  getStripeBillingReadiness,
  getStripePriceIdForTier,
} from "@/lib/billing/stripe-billing";
import { recordAuditLog } from "@/lib/audit";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("change_plan_sandbox"),
    planTier: z.enum(["FREE", "STARTER", "GROWTH", "BUSINESS"]),
  }),
  z.object({
    action: z.literal("create_checkout_session"),
    planTier: z.enum(["STARTER", "GROWTH", "BUSINESS"]),
  }),
  z.object({
    action: z.literal("create_portal_session"),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "billing:read");
    const snapshot = await getOrganizationBillingSnapshot(ctx.organization.id);
    const readiness = getStripeBillingReadiness();

    return NextResponse.json({
      ...snapshot,
      stripeBilling: readiness,
      mode: ctx.organization.mode,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "billing:write");
    const rl = await enforceRateLimitPolicy("billing_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = actionSchema.parse(await req.json());
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
      /\/+$/,
      ""
    );

    if (parsed.action === "change_plan_sandbox") {
      const readiness = getStripeBillingReadiness();
      if (
        ctx.organization.mode === "LIVE" &&
        readiness.liveBillingReady &&
        parsed.planTier !== "FREE"
      ) {
        throw new HttpError(
          400,
          "USE_STRIPE_CHECKOUT",
          "LIVE mode requires Stripe Checkout to upgrade paid plans."
        );
      }

      const sub = await changeOrganizationPlan({
        organizationId: ctx.organization.id,
        targetTier: parsed.planTier,
        status: parsed.planTier === "FREE" ? "ACTIVE" : "TRIALING",
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "billing.plan_changed_sandbox",
        resourceType: "OrganizationSubscription",
        resourceId: sub.id,
        metadata: { planTier: parsed.planTier, mode: ctx.organization.mode },
        ipAddress: getClientIp(req),
      });

      const snapshot = await getOrganizationBillingSnapshot(ctx.organization.id);
      return NextResponse.json({
        updated: true,
        ...snapshot,
        stripeBilling: readiness,
      });
    }

    if (parsed.action === "create_checkout_session") {
      const readiness = getStripeBillingReadiness();
      if (!readiness.stripeSecretConfigured || !getStripePriceIdForTier(parsed.planTier)) {
        throw new HttpError(
          503,
          "STRIPE_BILLING_NOT_CONFIGURED",
          `Stripe SaaS Billing is not yet configured for ${parsed.planTier}. Use Sandbox Plan Preview in TEST mode or configure STRIPE_SECRET_KEY and STRIPE_PRICE_${parsed.planTier}_MONTHLY.`
        );
      }

      const snapshot = await getOrganizationBillingSnapshot(ctx.organization.id);
      const session = await createStripeSaasCheckoutSession({
        organizationId: ctx.organization.id,
        organizationName: ctx.organization.name,
        customerEmail: ctx.userEmail || ctx.organization.supportEmail,
        stripeCustomerId: snapshot.subscription.stripeCustomerId,
        targetTier: parsed.planTier,
        successUrl: `${appUrl}/dashboard/billing?checkout=success&tier=${parsed.planTier}`,
        cancelUrl: `${appUrl}/dashboard/billing?checkout=cancelled`,
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "billing.checkout_initiated",
        resourceType: "OrganizationSubscription",
        resourceId: snapshot.subscription.id,
        metadata: { targetTier: parsed.planTier, checkoutSessionId: session.sessionId },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({ checkoutUrl: session.url, sessionId: session.sessionId });
    }

    // create_portal_session
    const snapshot = await getOrganizationBillingSnapshot(ctx.organization.id);
    if (!snapshot.subscription.stripeCustomerId) {
      throw new HttpError(
        400,
        "NO_STRIPE_CUSTOMER",
        "No Stripe Billing customer profile is linked to this organization yet."
      );
    }

    const portal = await createStripeSaasPortalSession({
      stripeCustomerId: snapshot.subscription.stripeCustomerId,
      returnUrl: `${appUrl}/dashboard/billing`,
    });

    return NextResponse.json({ portalUrl: portal.url });
  } catch (err) {
    return handleApiError(err);
  }
}
