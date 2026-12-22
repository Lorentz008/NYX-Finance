import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import {
  upsertExternalPayout,
  upsertExternalTransaction,
} from "@/lib/payments/unified-sync";
import { recordAuditLog } from "@/lib/audit";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const { connection, adapter } = await loadTenantConnectionAdapter(
      ctx.organization.id,
      id
    );

    if (connection.provider === "CSV") {
      throw new HttpError(
        400,
        "CSV_MANUAL_UPLOAD_REQUIRED",
        "CSV sources sync by uploading new export files."
      );
    }

    await prisma.providerConnection.update({
      where: { id: connection.id },
      data: { lastSyncAttemptAt: new Date(), lastSyncError: null },
    });

    const cursorRow = await prisma.syncCursor.findUnique({
      where: {
        providerConnectionId_resourceType: {
          providerConnectionId: connection.id,
          resourceType: "payments",
        },
      },
    });

    let cursor = cursorRow?.cursor ?? null;
    let totalSynced = 0;

    try {
      // Fetch up to 3 pages per manual sync request to keep request fast & non-blocking
      for (let page = 0; page < 3; page++) {
        const batch = await adapter.fetchPayments(cursor);
        for (const item of batch.items) {
          await upsertExternalTransaction({
            organizationId: ctx.organization.id,
            providerConnectionId: connection.id,
            provider: adapter.providerName,
            sourceType: "API_SYNC",
            externalTransactionId: item.externalTransactionId,
            externalPaymentId: item.externalPaymentId,
            externalOrderId: item.externalOrderId,
            externalPayoutRef: item.externalPayoutRef,
            transactionType: item.status === "REFUNDED" ? "REFUND" : "PAYMENT",
            paymentMethod: item.paymentMethod,
            grossAmountMinor: item.grossAmountMinor,
            feeMinor: item.feeMinor,
            taxMinor: item.taxMinor,
            netAmountMinor: item.netAmountMinor,
            currency: item.currency,
            status: item.status,
            transactionDate: item.transactionDate,
            isSimulated: item.isSimulated || connection.mode === "TEST",
            rawData: item.rawData,
          });
          totalSynced += 1;
        }
        cursor = batch.nextCursor;
        if (!cursor) break;
      }

      if (adapter.capabilities.supportsSettlementFetch || adapter.capabilities.supportsPayoutFetch) {
        const payoutCursorRow = await prisma.syncCursor.findUnique({
          where: {
            providerConnectionId_resourceType: {
              providerConnectionId: connection.id,
              resourceType: "payouts",
            },
          },
        });
        let pCursor = payoutCursorRow?.cursor ?? null;
        for (let page = 0; page < 2; page++) {
          const pBatch = await adapter.fetchPayouts(pCursor);
          for (const payout of pBatch.items) {
            await upsertExternalPayout({
              organizationId: ctx.organization.id,
              providerConnectionId: connection.id,
              provider: adapter.providerName,
              externalPayoutId: payout.externalPayoutId,
              grossAmountMinor: payout.grossAmountMinor,
              feeMinor: payout.feeMinor,
              taxMinor: payout.taxMinor,
              refundDeductionMinor: payout.refundDeductionMinor,
              adjustmentMinor: payout.adjustmentMinor,
              netAmountMinor: payout.netAmountMinor,
              currency: payout.currency,
              payoutStatus: payout.payoutStatus,
              settlementStage: payout.settlementStage,
              initiatedAt: payout.initiatedAt,
              expectedArrivalDate: payout.expectedArrivalDate,
              actualArrivalDate: payout.actualArrivalDate,
              bankReference: payout.bankReference,
              isSimulated: payout.isSimulated || connection.mode === "TEST",
              rawData: payout.rawData,
            });
            totalSynced += 1;
          }
          pCursor = pBatch.nextCursor;
          if (!pCursor) break;
        }
        await prisma.syncCursor.upsert({
          where: {
            providerConnectionId_resourceType: {
              providerConnectionId: connection.id,
              resourceType: "payouts",
            },
          },
          update: {
            cursor: pCursor,
            lastSyncedRecordAt: new Date(),
            lastSuccessfulSyncAt: new Date(),
          },
          create: {
            organizationId: ctx.organization.id,
            providerConnectionId: connection.id,
            resourceType: "payouts",
            cursor: pCursor,
            lastSyncedRecordAt: new Date(),
            lastSuccessfulSyncAt: new Date(),
          },
        });
      }
    } catch (syncErr) {
      const errMsg =
        syncErr instanceof Error ? syncErr.message : "Provider sync request failed.";
      await prisma.providerConnection.update({
        where: { id: connection.id },
        data: { lastSyncError: errMsg.slice(0, 500) },
      });
      throw syncErr;
    }

    const now = new Date();
    await prisma.syncCursor.upsert({
      where: {
        providerConnectionId_resourceType: {
          providerConnectionId: connection.id,
          resourceType: "payments",
        },
      },
      update: {
        cursor,
        lastSyncedRecordAt: now,
        lastSuccessfulSyncAt: now,
      },
      create: {
        organizationId: ctx.organization.id,
        providerConnectionId: connection.id,
        resourceType: "payments",
        cursor,
        lastSyncedRecordAt: now,
        lastSuccessfulSyncAt: now,
      },
    });

    await prisma.providerConnection.update({
      where: { id: connection.id },
      data: { lastSyncedAt: now, connectionStatus: "CONNECTED" },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integration.synced",
      resourceType: "ProviderConnection",
      resourceId: connection.id,
      metadata: { syncedRecords: totalSynced, provider: connection.provider },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      syncedCount: totalSynced,
      hasMore: Boolean(cursor),
      lastSyncedAt: now.toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
