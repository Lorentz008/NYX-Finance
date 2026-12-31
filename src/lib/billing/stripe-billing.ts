import crypto from "crypto";
import type { PlanTierName } from "@nyx/shared-types";
import { getEffectivePlanCatalog } from "@/lib/billing/entitlements";

export function getStripePriceIdForTier(tier: PlanTierName): string | null {
  const plan = getEffectivePlanCatalog()[tier];
  if (!plan?.stripePriceEnvKey) return null;
  const val = process.env[plan.stripePriceEnvKey]?.trim();
  return val || null;
}

export function getStripeBillingReadiness(): {
  stripeSecretConfigured: boolean;
  configuredPriceTiers: PlanTierName[];
  webhookConfigured: boolean;
  liveBillingReady: boolean;
} {
  const stripeSecretConfigured = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  const configuredPriceTiers = (["STARTER", "GROWTH", "BUSINESS"] as PlanTierName[]).filter(
    (tier) => Boolean(getStripePriceIdForTier(tier))
  );
  const webhookConfigured = Boolean(process.env.STRIPE_BILLING_WEBHOOK_SECRET?.trim());

  return {
    stripeSecretConfigured,
    configuredPriceTiers,
    webhookConfigured,
    liveBillingReady: stripeSecretConfigured && configuredPriceTiers.length > 0,
  };
}

export async function createStripeSaasCheckoutSession(params: {
  organizationId: string;
  organizationName: string;
  customerEmail?: string | null;
  stripeCustomerId?: string | null;
  targetTier: PlanTierName;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ url: string; sessionId: string }> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const priceId = getStripePriceIdForTier(params.targetTier);
  if (!secretKey || !priceId) {
    throw new Error(
      `Stripe SaaS Billing is not configured for tier ${params.targetTier}. Set STRIPE_SECRET_KEY and the corresponding STRIPE_PRICE_* env variable.`
    );
  }

  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", params.successUrl);
  form.set("cancel_url", params.cancelUrl);
  form.set("metadata[organizationId]", params.organizationId);
  form.set("metadata[targetTier]", params.targetTier);
  form.set("subscription_data[metadata][organizationId]", params.organizationId);
  form.set("subscription_data[metadata][targetTier]", params.targetTier);

  if (params.stripeCustomerId) {
    form.set("customer", params.stripeCustomerId);
  } else if (params.customerEmail) {
    form.set("customer_email", params.customerEmail);
  }

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const data = (await res.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.url || !data.id) {
    throw new Error(data.error?.message || "Failed to initialize Stripe Checkout session.");
  }

  return { id: data.id, sessionId: data.id, url: data.url } as {
    url: string;
    sessionId: string;
  };
}

export async function createStripeSaasPortalSession(params: {
  stripeCustomerId: string;
  returnUrl: string;
}): Promise<{ url: string }> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is not configured.");
  }

  const form = new URLSearchParams();
  form.set("customer", params.stripeCustomerId);
  form.set("return_url", params.returnUrl);

  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const data = (await res.json()) as { url?: string; error?: { message?: string } };
  if (!res.ok || !data.url) {
    throw new Error(data.error?.message || "Failed to create Stripe Billing Portal session.");
  }
  return { url: data.url };
}

export function verifyStripeBillingSignature(
  rawBody: string,
  sigHeader: string | null,
  secret: string
): boolean {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(",").map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith("t="))?.slice(2);
  const v1Parts = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!tPart || v1Parts.length === 0) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${tPart}.${rawBody}`, "utf8")
    .digest("hex");

  const expBuf = Buffer.from(expected, "hex");
  return v1Parts.some((sig) => {
    try {
      const sigBuf = Buffer.from(sig, "hex");
      return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
      return false;
    }
  });
}

const INR_SAAS_TIER_PAISE: Record<"STARTER" | "GROWTH" | "BUSINESS", number> = {
  STARTER: 249_900, // ₹2,499/mo
  GROWTH: 799_900, // ₹7,999/mo
  BUSINESS: 2_499_900, // ₹24,999/mo
};

export function getRazorpayBillingReadiness(): {
  configured: boolean;
  keyId: string | null;
} {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || "";
  return {
    configured: Boolean(keyId && keySecret),
    keyId: keyId || null,
  };
}

export async function createRazorpaySaasOrder(params: {
  organizationId: string;
  targetTier: "STARTER" | "GROWTH" | "BUSINESS";
}): Promise<{
  orderId: string;
  amountPaise: number;
  currency: "INR";
  keyId: string;
}> {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured for Razorpay billing.");
  }

  const amountPaise = INR_SAAS_TIER_PAISE[params.targetTier];
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: `nyx_saas_${params.organizationId.slice(-8)}_${Date.now()}`,
      notes: {
        organizationId: params.organizationId,
        targetTier: params.targetTier,
      },
    }),
  });

  const data = (await res.json()) as { id?: string; error?: { description?: string } };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.description || "Could not create Razorpay SaaS order.");
  }

  return {
    orderId: data.id,
    amountPaise,
    currency: "INR",
    keyId,
  };
}

export function verifyRazorpaySaasSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keySecret) return false;
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest("hex");
  const a = Buffer.from(expected, "hex");
  try {
    const b = Buffer.from(params.signature.trim(), "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
