import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import {
  computeStripeConnectFeeSplit,
  extractStripeSplitConfigFromAddress,
  mergeStripeSplitConfigIntoAddress,
  stripeConnectSplitSchema,
  type StripeConnectSplitConfig,
} from "@/lib/integrations/stripe/connect-splits";
import { recordAuditLog } from "@/lib/audit";

const manualStripeTransferSchema = z.object({
  externalTransactionId: z.string().trim().min(4),
  providerConnectionId: z.string().min(1),
  destinationAccountId: z.string().trim().regex(/^acct_[A-Za-z0-9]{6,36}$/).optional(),
  amountMinor: z.number().int().positive().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const config = extractStripeSplitConfigFromAddress(ctx.organization.address);

    const recentTransfers = await prisma.auditLog.findMany({
      where: {
        organizationId: ctx.organization.id,
        action: "stripe.connect_transfer_created",
      },
      orderBy: { createdAt: "desc" },
      take: 15,
    });

    return NextResponse.json({
      config,
      recentTransfers,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const parsed = stripeConnectSplitSchema.parse(await req.json());

    const nextConfig: StripeConnectSplitConfig = {
      enabled: parsed.enabled,
      destinationAccountId: parsed.destinationAccountId?.trim() || null,
      recipientLabel: parsed.recipientLabel?.trim() || null,
      platformFeeBps: parsed.platformFeeBps,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeStripeSplitConfigIntoAddress(
      ctx.organization.address,
      nextConfig
    );

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.stripe_connect_split_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        destinationAccountId: nextConfig.destinationAccountId,
        platformFeeBps: nextConfig.platformFeeBps,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ config: nextConfig });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = manualStripeTransferSchema.parse(await req.json());
    const config = extractStripeSplitConfigFromAddress(ctx.organization.address);
    const targetAcc = parsed.destinationAccountId || config.destinationAccountId;
    if (!targetAcc) {
      throw new HttpError(
        400,
        "CONNECTED_ACCOUNT_REQUIRED",
        "Configure a Stripe Connected Account ID (acct_...) first."
      );
    }

    const txRecord = await prisma.externalTransaction.findFirst({
      where: {
        organizationId: ctx.organization.id,
        provider: "stripe",
        externalTransactionId: parsed.externalTransactionId,
        status: "SUCCESSFUL",
      },
    });
    if (!txRecord) {
      throw new HttpError(
        404,
        "STRIPE_PAYMENT_NOT_FOUND",
        "Matching succeeded Stripe payment not found."
      );
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      ctx.organization.id,
      parsed.providerConnectionId
    );
    if (connection.provider !== "STRIPE" || !adapter.createConnectTransfer) {
      throw new HttpError(
        400,
        "STRIPE_CONNECT_UNSUPPORTED",
        "Selected provider connection does not support Stripe Connect transfers."
      );
    }

    const transferAmountMinor =
      parsed.amountMinor ??
      computeStripeConnectFeeSplit({
        grossAmountMinor: txRecord.grossAmountMinor,
        config: { ...config, enabled: true, destinationAccountId: targetAcc },
      }).destinationAmountMinor;

    if (transferAmountMinor <= 0 || transferAmountMinor > txRecord.grossAmountMinor) {
      throw new HttpError(
        400,
        "INVALID_TRANSFER_AMOUNT",
        "Transfer amount must be positive and cannot exceed transaction gross amount."
      );
    }

    const transfer = await adapter.createConnectTransfer({
      destinationAccountId: targetAcc,
      amountMinor: transferAmountMinor,
      currency: txRecord.currency,
      notes: {
        nyx_org_id: ctx.organization.id,
        recipient: config.recipientLabel || "Stripe Connect Partner",
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "stripe.connect_transfer_created",
      resourceType: "ExternalTransaction",
      resourceId: txRecord.id,
      metadata: {
        transferId: transfer.transferId,
        destinationAccountId: targetAcc,
        amountMinor: transferAmountMinor,
        currency: txRecord.currency,
        status: transfer.status,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      transfer,
      amountMinor: transferAmountMinor,
      currency: txRecord.currency,
      destinationAccountId: targetAcc,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
