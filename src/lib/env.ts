import { z } from "zod";
import { isEncryptionConfigured } from "@/lib/security/encryption";
import { isDistributedRateLimitConfigured } from "@/lib/rate-limit";

const serverEnvSchema = z.object({
  DATABASE_URL: z.string().trim().min(1, "DATABASE_URL is required"),
  NEXTAUTH_SECRET: z.string().min(16, "NEXTAUTH_SECRET must be at least 16 characters"),
  NEXTAUTH_URL: z.string().trim().url().optional(),
  CREDENTIAL_ENCRYPTION_KEY: z.string().trim().optional().default(""),
  MOBILE_JWT_SECRET: z.string().optional().default(""),
  PAYMENT_PROVIDER: z
    .preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["mock", "razorpay", "stripe"]))
    .default("mock"),
  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
  STRIPE_CLIENT_ID: z.string().optional().default(""),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  RESEND_API_KEY: z.string().optional().default(""),
  EMAIL_FROM: z.string().optional().default("NYX Finance <noreply@nyxfinance.app>"),
  UPSTASH_REDIS_REST_URL: z.string().optional().default(""),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().default(""),
  RATE_LIMIT_REDIS_KEY_PREFIX: z.string().optional().default("nyx"),
  TRUSTED_PROXY_PROVIDER: z
    .preprocess(
      (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
      z.enum(["vercel", "cloudflare", "standard"])
    )
    .optional()
    .default("vercel"),
  OBJECT_STORAGE_ENDPOINT: z.string().optional().default(""),
  OBJECT_STORAGE_BUCKET: z.string().optional().default(""),
  OBJECT_STORAGE_ACCESS_KEY: z.string().optional().default(""),
  OBJECT_STORAGE_SECRET_KEY: z.string().optional().default(""),
  OBJECT_STORAGE_REGION: z.string().optional().default("auto"),
  CRON_SECRET: z.string().optional().default(""),
  ALERT_WEBHOOK_URL: z.string().optional().default(""),
});

export interface EnvHealth {
  valid: boolean;
  issues: string[];
  capabilities: {
    paymentProvider: string;
    credentialEncryptionConfigured: boolean;
    mobileAuthConfigured: boolean;
    liveRazorpayConfigured: boolean;
    razorpayWebhookConfigured: boolean;
    stripeConfigured: boolean;
    googleOAuthConfigured: boolean;
    transactionalEmailConfigured: boolean;
    objectStorageConfigured: boolean;
    distributedRateLimitConfigured: boolean;
    cronConfigured: boolean;
    operationalAlertingConfigured: boolean;
  };
}

export function inspectEnvironment(): EnvHealth {
  const parsed = serverEnvSchema.safeParse(process.env);
  const issues: string[] = [];

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push(`${issue.path.join(".")}: ${issue.message}`);
    }
  }

  const objectStorageConfigured = Boolean(
    process.env.OBJECT_STORAGE_ENDPOINT?.trim() &&
      process.env.OBJECT_STORAGE_BUCKET?.trim() &&
      process.env.OBJECT_STORAGE_ACCESS_KEY?.trim() &&
      process.env.OBJECT_STORAGE_SECRET_KEY?.trim()
  );

  if (process.env.NODE_ENV === "production") {
    if (!process.env.NEXTAUTH_SECRET || process.env.NEXTAUTH_SECRET.length < 32) {
      issues.push("NEXTAUTH_SECRET should be at least 32 random characters in production");
    }
    if (!process.env.MOBILE_JWT_SECRET || process.env.MOBILE_JWT_SECRET.length < 32) {
      issues.push("MOBILE_JWT_SECRET should be at least 32 random characters in production");
    }
    if (!isEncryptionConfigured()) {
      issues.push("CREDENTIAL_ENCRYPTION_KEY must be set in production");
    }
    if (!isDistributedRateLimitConfigured()) {
      issues.push(
        "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured in production"
      );
    }
    if (!objectStorageConfigured) {
      issues.push(
        "OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ACCESS_KEY, and OBJECT_STORAGE_SECRET_KEY must be set in production"
      );
    }
    if (!process.env.CRON_SECRET || process.env.CRON_SECRET.trim().length < 16) {
      issues.push("CRON_SECRET (at least 16 characters) must be configured in production");
    }
  }

  const keyId = process.env.RAZORPAY_KEY_ID || "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";

  return {
    valid: issues.length === 0,
    issues,
    capabilities: {
      paymentProvider: (process.env.PAYMENT_PROVIDER || "mock").toLowerCase(),
      credentialEncryptionConfigured: isEncryptionConfigured(),
      mobileAuthConfigured: Boolean(
        process.env.MOBILE_JWT_SECRET || process.env.NEXTAUTH_SECRET
      ),
      liveRazorpayConfigured: Boolean(keyId && keySecret),
      razorpayWebhookConfigured: Boolean(webhookSecret),
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      googleOAuthConfigured: Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
      transactionalEmailConfigured: Boolean(process.env.RESEND_API_KEY),
      objectStorageConfigured,
      distributedRateLimitConfigured: isDistributedRateLimitConfigured(),
      cronConfigured: Boolean(process.env.CRON_SECRET?.trim()),
      operationalAlertingConfigured: Boolean(process.env.ALERT_WEBHOOK_URL?.trim()),
    },
  };
}
