import { prisma } from "@/lib/prisma";
import { logStructured } from "@/lib/audit";
import { dispatchWebhookEvent, redeliverWebhookEvent } from "@/lib/payment-engine/webhooks";
import { sendOperationalAlert } from "@/lib/monitoring/alerts";
import type { deliverWebhookSafely } from "@/lib/security/outbound-webhook";
import { buildAdapterFromConnection } from "@/lib/integrations/registry";
import { syncProviderConnectionIncremental } from "@/lib/integrations/sync-runner";
import type { ProviderCollectionAdapter } from "@/lib/integrations/base/types";
import { runOrganizationReconciliation } from "@/lib/reconciliation/engine";
import { autoMatchBankCsvUtrs } from "@/lib/reconciliation/utr-matcher";
import { runOrganizationFeeAutomation } from "@/lib/campus/automation-rules";

export interface ScheduledCronSummary {
  webhookRetries: {
    scanned: number;
    claimed: number;
    delivered: number;
    failed: number;
  };
  providerSyncs: {
    scanned: number;
    claimed: number;
    succeeded: number;
    failed: number;
    recordsSynced: number;
  };
  reconciliationRuns: {
    organizationsProcessed: number;
    failed: number;
  };
  feeAutomations: {
    organizationsChecked: number;
    remindersSent: number;
    lateFeesApplied: number;
  };
}

/**
 * Executes due scheduled maintenance safely across active organizations:
 * 1. Outbound webhook retries with atomic nextRetryAt claiming.
 * 2. Stale provider connection incremental syncs with cooldown lease locking.
 * 3. Automatic reconciliation for organizations receiving new synced records.
 */
export async function runScheduledJobs(options?: {
  now?: Date;
  maxWebhookRetries?: number;
  maxSyncConnections?: number;
  syncCooldownMs?: number;
  organizationId?: string;
  deliverWebhook?: typeof deliverWebhookSafely;
  adapterFactory?: (connection: Parameters<typeof buildAdapterFromConnection>[0]) => ProviderCollectionAdapter;
}): Promise<ScheduledCronSummary> {
  const now = options?.now ?? new Date();
  const maxWebhookRetries = options?.maxWebhookRetries ?? 25;
  const maxSyncConnections = options?.maxSyncConnections ?? 20;
  const syncCooldownMs = options?.syncCooldownMs ?? 5 * 60_000;
  const leaseCutoff = new Date(now.getTime() - syncCooldownMs);

  const summary: ScheduledCronSummary = {
    webhookRetries: { scanned: 0, claimed: 0, delivered: 0, failed: 0 },
    providerSyncs: { scanned: 0, claimed: 0, succeeded: 0, failed: 0, recordsSynced: 0 },
    reconciliationRuns: { organizationsProcessed: 0, failed: 0 },
    feeAutomations: { organizationsChecked: 0, remindersSent: 0, lateFeesApplied: 0 },
  };

  // 1. Due outbound webhook retries
  const dueEvents = await prisma.webhookEvent.findMany({
    where: {
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
      deliveryStatus: "FAILED",
      nextRetryAt: { lte: now },
      webhook: { active: true },
    },
    orderBy: { nextRetryAt: "asc" },
    take: maxWebhookRetries,
    select: { id: true, organizationId: true },
  });
  summary.webhookRetries.scanned = dueEvents.length;

  for (const evt of dueEvents) {
    const claimed = await prisma.webhookEvent.updateMany({
      where: {
        id: evt.id,
        deliveryStatus: "FAILED",
        nextRetryAt: { lte: now },
      },
      data: { nextRetryAt: null },
    });
    if (claimed.count === 0) continue;
    summary.webhookRetries.claimed += 1;

    try {
      const updated = await redeliverWebhookEvent({
        organizationId: evt.organizationId,
        eventId: evt.id,
        deliver: options?.deliverWebhook,
      });
      if (updated.deliveryStatus === "DELIVERED") {
        summary.webhookRetries.delivered += 1;
      } else {
        summary.webhookRetries.failed += 1;
      }
    } catch (err) {
      summary.webhookRetries.failed += 1;
      logStructured("warn", "cron_webhook_retry_failed", {
        eventId: evt.id,
        organizationId: evt.organizationId,
        error: err instanceof Error ? err.message.slice(0, 180) : "unknown",
      });
    }
  }

  // 2. Stale connected payment-provider incremental syncs
  const staleConnections = await prisma.providerConnection.findMany({
    where: {
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
      connectionStatus: "CONNECTED",
      provider: { in: ["STRIPE", "RAZORPAY", "MOCK"] },
      organization: { deletedAt: null },
      OR: [{ lastSyncAttemptAt: null }, { lastSyncAttemptAt: { lt: leaseCutoff } }],
    },
    orderBy: [{ lastSyncedAt: "asc" }, { createdAt: "asc" }],
    take: maxSyncConnections,
  });
  summary.providerSyncs.scanned = staleConnections.length;

  const orgsNeedingReconciliation = new Set<string>();
  const getAdapter = options?.adapterFactory ?? buildAdapterFromConnection;

  for (const conn of staleConnections) {
    if (
      (conn.provider === "STRIPE" || conn.provider === "RAZORPAY") &&
      !conn.encryptedCredentials
    ) {
      continue;
    }

    const lease = await prisma.providerConnection.updateMany({
      where: {
        id: conn.id,
        OR: [{ lastSyncAttemptAt: null }, { lastSyncAttemptAt: { lt: leaseCutoff } }],
      },
      data: { lastSyncAttemptAt: now, lastSyncError: null },
    });
    if (lease.count === 0) continue;
    summary.providerSyncs.claimed += 1;

    try {
      const adapter = getAdapter(conn);
      const result = await syncProviderConnectionIncremental({
        connection: conn,
        adapter,
        maxPaymentPages: 2,
        maxPayoutPages: 1,
        skipAttemptUpdate: true,
      });
      summary.providerSyncs.succeeded += 1;
      summary.providerSyncs.recordsSynced += result.syncedCount;
      if (result.syncedCount > 0) {
        orgsNeedingReconciliation.add(conn.organizationId);
      }
    } catch (err) {
      summary.providerSyncs.failed += 1;
      const errMsg = err instanceof Error ? err.message.slice(0, 180) : "unknown";
      logStructured("warn", "cron_provider_sync_failed", {
        connectionId: conn.id,
        organizationId: conn.organizationId,
        provider: conn.provider,
        error: errMsg,
      });
      await sendOperationalAlert({
        event: "cron.provider_sync_failed",
        severity: "warning",
        title: "Scheduled Provider Sync Failed",
        message: `Provider ${conn.provider} incremental sync failed: ${errMsg}`,
        organizationId: conn.organizationId,
        metadata: { connectionId: conn.id, provider: conn.provider },
      });
    }
  }

  // 3. Auto-reconcile organizations that ingested new records
  for (const orgId of orgsNeedingReconciliation) {
    try {
      await autoMatchBankCsvUtrs({ organizationId: orgId, triggeredById: null }).catch(() => null);
      const run = await runOrganizationReconciliation(orgId, null);
      summary.reconciliationRuns.organizationsProcessed += 1;

      if (run.discrepancyCount > 0) {
        await prisma.notification.create({
          data: {
            organizationId: orgId,
            eventType: "reconciliation.discrepancy",
            title: `${run.discrepancyCount} Reconciliation Discrepancy Detected`,
            message: `Scheduled reconciliation matched ${run.matchedCount}/${run.totalTransactions} transactions with ${run.discrepancyCount} exception(s).`,
            type: "WARNING",
            link: "/dashboard/reconciliation",
          },
        });

        await dispatchWebhookEvent({
          organizationId: orgId,
          eventType: "reconciliation.discrepancy",
          externalEventId: `recon_disc_${run.id}`,
          payload: {
            reconciliationRunId: run.id,
            totalTransactions: run.totalTransactions,
            matchedCount: run.matchedCount,
            discrepancyCount: run.discrepancyCount,
          },
          deliver: options?.deliverWebhook,
        }).catch(() => {});

        await sendOperationalAlert({
          event: "reconciliation.discrepancy",
          severity: "warning",
          title: "Scheduled Reconciliation Discrepancy Detected",
          message: `Organization ${orgId} recorded ${run.discrepancyCount} discrepancy(ies) across ${run.totalTransactions} transactions.`,
          organizationId: orgId,
          metadata: {
            runId: run.id,
            matchedCount: run.matchedCount,
            discrepancyCount: run.discrepancyCount,
          },
        });
      }
    } catch (err) {
      summary.reconciliationRuns.failed += 1;
      const errMsg = err instanceof Error ? err.message.slice(0, 180) : "unknown";
      logStructured("warn", "cron_reconciliation_failed", {
        organizationId: orgId,
        error: errMsg,
      });
      await sendOperationalAlert({
        event: "cron.reconciliation_failed",
        severity: "critical",
        title: "Scheduled Reconciliation Failed",
        message: `Auto-reconciliation failed: ${errMsg}`,
        organizationId: orgId,
      });
    }
  }

  // 4. Automated due/overdue invoice reminders and daily late-fee accrual
  const activeOrgsForAutomation = await prisma.organization.findMany({
    where: {
      ...(options?.organizationId ? { id: options.organizationId } : {}),
      deletedAt: null,
    },
    select: { id: true },
    take: 50,
  });
  for (const org of activeOrgsForAutomation) {
    try {
      summary.feeAutomations.organizationsChecked += 1;
      const autoRes = await runOrganizationFeeAutomation({
        organizationId: org.id,
        now,
      });
      summary.feeAutomations.remindersSent += autoRes.remindersSentCount;
      summary.feeAutomations.lateFeesApplied += autoRes.lateFeesAppliedCount;
    } catch (err) {
      logStructured("warn", "cron_fee_automation_failed", {
        organizationId: org.id,
        error: err instanceof Error ? err.message.slice(0, 140) : "unknown",
      });
    }
  }

  logStructured("info", "cron_scheduled_run_completed", { ...summary });
  return summary;
}
