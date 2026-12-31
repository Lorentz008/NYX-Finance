import { NextRequest, NextResponse } from "next/server";
import type { Prisma, ProviderType } from "@prisma/client";
import type { ProviderId } from "@nyx/shared-types";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { encryptJson, encryptString } from "@/lib/security/encryption";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import { assertEntitlementLimit } from "@/lib/billing/entitlements";
import { recordAuditLog } from "@/lib/audit";
import { StripeCollectionAdapter } from "@/lib/integrations/stripe/adapter";
import { RazorpayCollectionAdapter } from "@/lib/integrations/razorpay/adapter";
import { PayPalCollectionAdapter } from "@/lib/integrations/paypal/adapter";

const connectProviderSchema = z.object({
  provider: z.enum(["RAZORPAY", "STRIPE", "PAYPAL", "CSV", "MOCK"]),
  displayName: z.string().trim().min(2).max(100),
  mode: z.enum(["TEST", "LIVE"]).default("TEST"),
  providerAccountId: z.string().trim().max(120).optional().or(z.literal("")),
  verifyImmediately: z.boolean().optional().default(false),
  credentials: z
    .object({
      apiKeyId: z.string().trim().optional(),
      apiSecret: z.string().trim().optional(),
      restrictedKey: z.string().trim().optional(),
      webhookSecret: z.string().trim().optional(),
    })
    .optional(),
});

function toProviderId(type: ProviderType): ProviderId {
  return type.toLowerCase() as ProviderId;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");

    const connections = await prisma.providerConnection.findMany({
      where: { organizationId: ctx.organization.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        provider: true,
        displayName: true,
        mode: true,
        providerAccountId: true,
        capabilities: true,
        connectionStatus: true,
        lastSyncedAt: true,
        lastSyncAttemptAt: true,
        lastSyncError: true,
        createdAt: true,
        updatedAt: true,
        encryptedCredentials: true,
        webhookSecretEncrypted: true,
      },
    });

    return NextResponse.json({
      connections: connections.map((c) => ({
        id: c.id,
        provider: c.provider,
        displayName: c.displayName,
        mode: c.mode,
        providerAccountId: c.providerAccountId,
        hasCredentials: Boolean(c.encryptedCredentials),
        hasWebhookSecret: Boolean(c.webhookSecretEncrypted),
        capabilities: c.capabilities,
        connectionStatus: c.connectionStatus,
        lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
        lastSyncAttemptAt: c.lastSyncAttemptAt?.toISOString() ?? null,
        lastSyncError: c.lastSyncError,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
      catalog: (["razorpay", "stripe", "paypal", "csv", "mock"] as ProviderId[]).map((p) => ({
        provider: p.toUpperCase(),
        capabilities: getDefaultCapabilities(p),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    await assertEntitlementLimit(ctx.organization.id, { type: "provider_connection" });
    const body = await req.json();
    const parsed = connectProviderSchema.parse(body);

    const providerKey = toProviderId(parsed.provider);
    const defaultCaps = getDefaultCapabilities(providerKey);

    const secretToken =
      parsed.credentials?.apiSecret || parsed.credentials?.restrictedKey || "";
    const keyIdToken = parsed.credentials?.apiKeyId || "";

    // Enforce clear TEST vs LIVE key-prefix hygiene so sandbox keys never enter LIVE mode
    if (parsed.provider === "STRIPE" && secretToken) {
      if (
        parsed.mode === "LIVE" &&
        (secretToken.startsWith("sk_test_") || secretToken.startsWith("rk_test_"))
      ) {
        throw new HttpError(
          400,
          "KEY_MODE_MISMATCH",
          "Cannot connect a Stripe TEST key (sk_test_/rk_test_) in LIVE mode."
        );
      }
      if (
        parsed.mode === "TEST" &&
        (secretToken.startsWith("sk_live_") || secretToken.startsWith("rk_live_"))
      ) {
        throw new HttpError(
          400,
          "KEY_MODE_MISMATCH",
          "Cannot connect a Stripe LIVE key (sk_live_/rk_live_) in TEST mode."
        );
      }
    }
    if (parsed.provider === "RAZORPAY" && keyIdToken) {
      if (parsed.mode === "LIVE" && keyIdToken.startsWith("rzp_test_")) {
        throw new HttpError(
          400,
          "KEY_MODE_MISMATCH",
          "Cannot connect a Razorpay TEST key (rzp_test_) in LIVE mode."
        );
      }
      if (parsed.mode === "TEST" && keyIdToken.startsWith("rzp_live_")) {
        throw new HttpError(
          400,
          "KEY_MODE_MISMATCH",
          "Cannot connect a Razorpay LIVE key (rzp_live_) in TEST mode."
        );
      }
    }

    let discoveredAccountId = parsed.providerAccountId || null;
    if (
      parsed.verifyImmediately &&
      (parsed.provider === "STRIPE" ||
        parsed.provider === "RAZORPAY" ||
        parsed.provider === "PAYPAL")
    ) {
      const adapter =
        parsed.provider === "STRIPE"
          ? new StripeCollectionAdapter({ secretKey: secretToken })
          : parsed.provider === "PAYPAL"
            ? new PayPalCollectionAdapter({
                clientId: keyIdToken,
                clientSecret: secretToken,
                sandbox: parsed.mode === "TEST",
              })
            : new RazorpayCollectionAdapter({ keyId: keyIdToken, keySecret: secretToken });
      const check = await adapter.verifyCredentials();
      if (!check.valid) {
        throw new HttpError(
          400,
          "INVALID_PROVIDER_CREDENTIALS",
          check.error || "Provider rejected these API credentials."
        );
      }
      if (!discoveredAccountId && check.accountId) {
        discoveredAccountId = check.accountId;
      }
    }

    let encryptedCredentials: string | null = null;
    if (
      parsed.credentials &&
      (parsed.credentials.apiKeyId ||
        parsed.credentials.apiSecret ||
        parsed.credentials.restrictedKey)
    ) {
      encryptedCredentials = encryptJson({
        apiKeyId: parsed.credentials.apiKeyId || "",
        apiSecret: parsed.credentials.apiSecret || "",
        restrictedKey: parsed.credentials.restrictedKey || "",
      });
    }

    const webhookSecretEncrypted = parsed.credentials?.webhookSecret
      ? encryptString(parsed.credentials.webhookSecret)
      : null;

    const status =
      parsed.provider === "CSV" || parsed.provider === "MOCK" || encryptedCredentials
        ? "CONNECTED"
        : "PENDING";

    const created = await prisma.providerConnection.create({
      data: {
        organizationId: ctx.organization.id,
        provider: parsed.provider,
        displayName: parsed.displayName,
        mode: parsed.mode,
        providerAccountId: discoveredAccountId,
        encryptedCredentials,
        webhookSecretEncrypted,
        capabilities: defaultCaps as unknown as Prisma.InputJsonValue,
        connectionStatus: status,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integration.connected",
      resourceType: "ProviderConnection",
      resourceId: created.id,
      metadata: {
        provider: created.provider,
        mode: created.mode,
        connectionStatus: created.connectionStatus,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(
      {
        connection: {
          id: created.id,
          provider: created.provider,
          displayName: created.displayName,
          mode: created.mode,
          providerAccountId: created.providerAccountId,
          hasCredentials: Boolean(created.encryptedCredentials),
          hasWebhookSecret: Boolean(created.webhookSecretEncrypted),
          capabilities: created.capabilities,
          connectionStatus: created.connectionStatus,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
