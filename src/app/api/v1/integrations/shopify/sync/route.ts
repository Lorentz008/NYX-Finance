import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptString } from "@/lib/security/encryption";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { recordAuditLog } from "@/lib/audit";
import {
  extractShopifyConfigFromAddress,
  mergeShopifyConfigIntoAddress,
  parseShopifyDecimalToMinor,
} from "@/lib/integrations/shopify/store-webhook";

interface ShopifyAdminOrder {
  id: number | string;
  name?: string;
  email?: string;
  currency?: string;
  total_price?: string;
  total_tax?: string;
  financial_status?: string;
  created_at?: string;
  processed_at?: string;
  payment_gateway_names?: string[];
  customer?: {
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
  };
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const cfg = extractShopifyConfigFromAddress(ctx.organization.address);
    if (!cfg.storeDomain || !cfg.adminAccessTokenEncrypted) {
      throw new HttpError(
        400,
        "SHOPIFY_ADMIN_TOKEN_REQUIRED",
        "Save both your Shopify Store Domain and Admin API Access Token (shpat_...) before syncing historical orders."
      );
    }

    const storeHost = cfg.storeDomain
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/, "");
    if (!/^[a-z0-9.-]+\.myshopify\.com$/i.test(storeHost)) {
      throw new HttpError(
        400,
        "INVALID_SHOPIFY_DOMAIN",
        "Store domain must be a valid *.myshopify.com hostname."
      );
    }

    const adminToken = decryptString(cfg.adminAccessTokenEncrypted);
    const res = await fetch(
      `https://${storeHost}/admin/api/2025-01/orders.json?status=any&limit=50`,
      {
        headers: {
          "X-Shopify-Access-Token": adminToken,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      orders?: ShopifyAdminOrder[];
      errors?: unknown;
    };

    if (!res.ok || !Array.isArray(json.orders)) {
      throw new HttpError(
        400,
        "SHOPIFY_SYNC_FAILED",
        `Shopify Admin API returned HTTP ${res.status}. Verify your store domain and read_orders token scope.`
      );
    }

    let importedCount = 0;
    for (const order of json.orders) {
      const currency = (order.currency || ctx.organization.currency || "INR").toUpperCase();
      const grossMinor = parseShopifyDecimalToMinor(order.total_price, currency);
      if (grossMinor <= 0) continue;
      const taxMinor = parseShopifyDecimalToMinor(order.total_tax, currency);

      let customerId: string | null = null;
      const email = (order.customer?.email || order.email || "").trim().toLowerCase();
      if (email) {
        const name =
          [order.customer?.first_name, order.customer?.last_name]
            .filter(Boolean)
            .join(" ")
            .trim() ||
          email.split("@")[0] ||
          "Shopify Client";
        const cust = await prisma.customer.upsert({
          where: { organizationId_email: { organizationId: ctx.organization.id, email } },
          update: { name, deletedAt: null },
          create: {
            organizationId: ctx.organization.id,
            name,
            email,
            phone: order.customer?.phone || null,
            segment: "Online D2C",
          },
        });
        customerId = cust.id;
      }

      const fin = (order.financial_status || "").toLowerCase();
      const status =
        fin === "refunded"
          ? "REFUNDED"
          : fin === "partially_refunded"
            ? "PARTIALLY_REFUNDED"
            : fin === "partially_paid"
              ? "PARTIALLY_PAID"
              : fin === "paid"
                ? "SUCCESSFUL"
                : "PENDING";

      await upsertExternalTransaction({
        organizationId: ctx.organization.id,
        customerId,
        provider: "shopify",
        sourceType: "API_SYNC",
        isSimulated: false,
        externalTransactionId: `shopify_order_${String(order.id)}`,
        externalOrderId: order.name || String(order.id),
        transactionType: fin === "refunded" ? "REFUND" : "PAYMENT",
        paymentMethod: order.payment_gateway_names?.[0] || "CARD",
        grossAmountMinor: grossMinor,
        feeMinor: 0,
        taxMinor,
        netAmountMinor: grossMinor,
        currency,
        status,
        transactionDate: order.processed_at
          ? new Date(order.processed_at)
          : order.created_at
            ? new Date(order.created_at)
            : new Date(),
        rawData: order as unknown as Record<string, unknown>,
      });
      importedCount += 1;
    }

    const updatedCfg = {
      ...cfg,
      lastSyncedAt: new Date().toISOString(),
    };
    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: {
        address: mergeShopifyConfigIntoAddress(
          ctx.organization.address,
          updatedCfg
        ) as Prisma.InputJsonValue,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integrations.shopify_synced",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: { importedCount, storeDomain: storeHost },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      synced: true,
      importedCount,
      lastSyncedAt: updatedCfg.lastSyncedAt,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
