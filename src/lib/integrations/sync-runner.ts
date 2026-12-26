import type { ProviderConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  upsertExternalPayout,
  upsertExternalTransaction,
} from "@/lib/payments/unified-sync";
import type { ProviderCollectionAdapter } from "./base/types";

export interface IncrementalSyncResult {
  syncedCount: number;
  hasMore: boolean;
  lastSyncedAt: Date;
}

/**
 * Performs cursor-based incremental payment and payout synchronization for a
 * single ProviderConnection, updating SyncCursor and connection sync state.
 */
export async function syncProviderConnectionIncremental(params: {
  connection: ProviderConnection;
  adapter: ProviderCollectionAdapter;
  maxPaymentPages?: number;
  maxPayoutPages?: number;
  skipAttemptUpdate?: boolean;
}): Promise<IncrementalSyncResult> {
  const { connection, adapter } = params;
  const maxPaymentPages = params.maxPaymentPages ?? 3;
  const maxPayoutPages = params.maxPayoutPages ?? 2;

  if (!params.skipAttemptUpdate) {
    await prisma.providerConnection.update({
      where: { id: connection.id },
      data: { lastSyncAttemptAt: new Date(), lastSyncError: null },
    });
  }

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
    for (let page = 0; page < maxPaymentPages; page++) {
      const batch = await adapter.fetchPayments(cursor);
      for (const item of batch.items) {
        await upsertExternalTransaction({
          organizationId: connection.organizationId,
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

    if (
      adapter.capabilities.supportsSettlementFetch ||
      adapter.capabilities.supportsPayoutFetch
    ) {
      const payoutCursorRow = await prisma.syncCursor.findUnique({
        where: {
          providerConnectionId_resourceType: {
            providerConnectionId: connection.id,
            resourceType: "payouts",
          },
        },
      });
      let pCursor = payoutCursorRow?.cursor ?? null;
      for (let page = 0; page < maxPayoutPages; page++) {
        const pBatch = await adapter.fetchPayouts(pCursor);
        for (const payout of pBatch.items) {
          await upsertExternalPayout({
            organizationId: connection.organizationId,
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
      const payoutNow = new Date();
      await prisma.syncCursor.upsert({
        where: {
          providerConnectionId_resourceType: {
            providerConnectionId: connection.id,
            resourceType: "payouts",
          },
        },
        update: {
          cursor: pCursor,
          lastSyncedRecordAt: payoutNow,
          lastSuccessfulSyncAt: payoutNow,
        },
        create: {
          organizationId: connection.organizationId,
          providerConnectionId: connection.id,
          resourceType: "payouts",
          cursor: pCursor,
          lastSyncedRecordAt: payoutNow,
          lastSuccessfulSyncAt: payoutNow,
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
      organizationId: connection.organizationId,
      providerConnectionId: connection.id,
      resourceType: "payments",
      cursor,
      lastSyncedRecordAt: now,
      lastSuccessfulSyncAt: now,
    },
  });

  await prisma.providerConnection.update({
    where: { id: connection.id },
    data: { lastSyncedAt: now, connectionStatus: "CONNECTED", lastSyncError: null },
  });

  return {
    syncedCount: totalSynced,
    hasMore: Boolean(cursor),
    lastSyncedAt: now,
  };
}
