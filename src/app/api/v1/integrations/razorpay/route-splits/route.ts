import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import {
  computeRouteTransferSplit,
  extractRouteSplitConfigFromAddress,
  mergeRouteSplitConfigIntoAddress,
  routeSplitConfigSchema,
  type RouteSplitConfig,
} from "@/lib/integrations/razorpay/route-splits";
import { recordAuditLog } from "@/lib/audit";

const manualTransferSchema = z.object({
  externalTransactionId: z.string().trim().min(4),
  providerConnectionId: z.string().min(1),
  linkedAccountId: z.string().trim().regex(/^acc_[A-Za-z0-9]{6,32}$/).optional(),
  amountMinor: z.number().int().positive().optional(),
  onHold: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "integrations:read");
    const config = extractRouteSplitConfigFromAddress(ctx.organization.address);

    const recentTransfers = await prisma.auditLog.findMany({
      where: {
        organizationId: ctx.organization.id,
        action: "razorpay.route_transfer_created",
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
    const parsed = routeSplitConfigSchema.parse(await req.json());

    const nextConfig: RouteSplitConfig = {
      enabled: parsed.enabled,
      linkedAccountId: parsed.linkedAccountId?.trim() || null,
      recipientLabel: parsed.recipientLabel?.trim() || null,
      splitBps: parsed.splitBps,
      splitMode: parsed.splitMode,
      onHoldUntilSettlement: parsed.onHoldUntilSettlement,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeRouteSplitConfigIntoAddress(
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
      action: "organization.route_split_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        enabled: nextConfig.enabled,
        linkedAccountId: nextConfig.linkedAccountId,
        splitBps: nextConfig.splitBps,
        splitMode: nextConfig.splitMode,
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

    const parsed = manualTransferSchema.parse(await req.json());
    const config = extractRouteSplitConfigFromAddress(ctx.organization.address);

    const targetAccountId = parsed.linkedAccountId || config.linkedAccountId;
    if (!targetAccountId) {
      throw new HttpError(
        400,
        "LINKED_ACCOUNT_REQUIRED",
        "Configure a Razorpay Linked Account ID (acc_...) before creating a Route transfer."
      );
    }

    const txRecord = await prisma.externalTransaction.findFirst({
      where: {
        organizationId: ctx.organization.id,
        provider: "razorpay",
        externalTransactionId: parsed.externalTransactionId,
        status: "SUCCESSFUL",
      },
    });
    if (!txRecord) {
      throw new HttpError(
        404,
        "RAZORPAY_PAYMENT_NOT_FOUND",
        "Matching captured Razorpay payment not found in this organization."
      );
    }

    const { connection, adapter } = await loadTenantConnectionAdapter(
      ctx.organization.id,
      parsed.providerConnectionId
    );
    if (connection.provider !== "RAZORPAY" || !adapter.createRouteTransfer) {
      throw new HttpError(
        400,
        "ROUTE_UNSUPPORTED",
        "Selected provider connection does not support Razorpay Route transfers."
      );
    }

    const transferAmountMinor =
      parsed.amountMinor ??
      computeRouteTransferSplit({
        grossAmountMinor: txRecord.grossAmountMinor,
        config: { ...config, enabled: true, linkedAccountId: targetAccountId },
      }).transferAmountMinor;

    if (transferAmountMinor <= 0 || transferAmountMinor > txRecord.grossAmountMinor) {
      throw new HttpError(
        400,
        "INVALID_SPLIT_AMOUNT",
        "Transfer split amount must be between 1 minor unit and payment gross amount."
      );
    }

    const transfer = await adapter.createRouteTransfer({
      providerPaymentId: txRecord.externalPaymentId || txRecord.externalTransactionId,
      linkedAccountId: targetAccountId,
      amountMinor: transferAmountMinor,
      currency: txRecord.currency,
      onHold: parsed.onHold,
      notes: {
        nyx_org_id: ctx.organization.id,
        recipient: config.recipientLabel || "Linked Account",
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "razorpay.route_transfer_created",
      resourceType: "ExternalTransaction",
      resourceId: txRecord.id,
      metadata: {
        transferId: transfer.transferId,
        linkedAccountId: targetAccountId,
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
      linkedAccountId: targetAccountId,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
