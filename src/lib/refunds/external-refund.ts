import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { sha256Hex } from "@/lib/crypto";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import type {
  CreateCollectionRefundInput,
  CreateCollectionRefundResult,
} from "@/lib/integrations/base/types";
import { recordAuditLog } from "@/lib/audit";

export type ExternalRefundExecutor = (params: {
  organizationId: string;
  providerConnectionId: string;
  input: CreateCollectionRefundInput;
}) => Promise<{
  providerName: string;
  displayName: string;
  mode: "TEST" | "LIVE";
  supportsRefunds: boolean;
  result: CreateCollectionRefundResult;
}>;

async function defaultRefundExecutor(params: {
  organizationId: string;
  providerConnectionId: string;
  input: CreateCollectionRefundInput;
}) {
  const { connection, adapter } = await loadTenantConnectionAdapter(
    params.organizationId,
    params.providerConnectionId
  );
  if (!adapter.capabilities.supportsRefunds) {
    throw new HttpError(
      400,
      "REFUND_UNSUPPORTED",
      `Provider '${adapter.providerName}' does not support API refunds.`
    );
  }
  const result = await adapter.createRefund(params.input);
  return {
    providerName: adapter.providerName,
    displayName: connection.displayName,
    mode: connection.mode,
    supportsRefunds: adapter.capabilities.supportsRefunds,
    result,
  };
}

export async function createExternalRefundWithReservation(params: {
  organizationId: string;
  externalTransactionId: string;
  amountMinor?: number;
  reason?: string;
  speed?: "normal" | "instant";
  idempotencyKey?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  executor?: ExternalRefundExecutor;
}) {
  const executor = params.executor ?? defaultRefundExecutor;
  const reservationIdSuffix = params.idempotencyKey
    ? `idem_${sha256Hex(`${params.externalTransactionId}:${params.idempotencyKey}`).slice(0, 24)}`
    : `res_${crypto.randomBytes(12).toString("hex")}`;

  // Step 1: Short PostgreSQL row-locked reservation transaction (never held across HTTP calls)
  const reserved = await prisma.$transaction(async (tx) => {
    const lockRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "ExternalTransaction"
      WHERE id = ${params.externalTransactionId} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;
    if (lockRows.length === 0) {
      throw new HttpError(404, "TRANSACTION_NOT_FOUND", "Payment transaction not found.");
    }

    const ext = await tx.externalTransaction.findFirst({
      where: {
        id: params.externalTransactionId,
        organizationId: params.organizationId,
      },
    });
    if (!ext) {
      throw new HttpError(404, "TRANSACTION_NOT_FOUND", "Payment transaction not found.");
    }
    if (ext.transactionType !== "PAYMENT") {
      throw new HttpError(400, "INVALID_TX_TYPE", "Refunds can only be initiated on payments.");
    }
    if (!["SUCCESSFUL", "PARTIALLY_REFUNDED"].includes(ext.status)) {
      throw new HttpError(
        400,
        "PAYMENT_NOT_REFUNDABLE",
        `Cannot refund payment in status '${ext.status}'.`
      );
    }
    if (!ext.providerConnectionId) {
      throw new HttpError(
        400,
        "PROVIDER_CONNECTION_REQUIRED",
        "This imported record does not have an active provider API connection for refunds."
      );
    }

    const parentPaymentRef = ext.externalPaymentId || ext.externalTransactionId;
    const reservationExternalId = `nyx_refund_${reservationIdSuffix}`;
    const domainIdemRecordKey = params.idempotencyKey
      ? `ext_refund:${params.externalTransactionId}:${params.idempotencyKey}`
      : null;

    if (params.idempotencyKey && domainIdemRecordKey) {
      const completedRecord = await tx.idempotencyRecord.findUnique({
        where: {
          organizationId_key: {
            organizationId: params.organizationId,
            key: domainIdemRecordKey,
          },
        },
      });
      if (completedRecord && completedRecord.expiresAt > new Date()) {
        if (params.amountMinor !== undefined) {
          const reqHash = sha256Hex(
            JSON.stringify({
              externalTransactionId: params.externalTransactionId,
              amountMinor: params.amountMinor,
            })
          );
          if (completedRecord.requestHash !== reqHash) {
            throw new HttpError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency-Key was already used with a different refund amount."
            );
          }
        }
        const body = completedRecord.responseBody as {
          externalRefundId?: string;
          providerStatus?: "PROCESSED" | "PENDING";
        };
        if (body.externalRefundId) {
          const priorRefund = await tx.externalTransaction.findFirst({
            where: {
              id: body.externalRefundId,
              organizationId: params.organizationId,
            },
          });
          if (priorRefund) {
            return {
              replay: true as const,
              externalRefund: priorRefund,
              providerStatus: body.providerStatus ?? ("PROCESSED" as const),
            };
          }
        }
      }

      const existingByReservation = await tx.externalTransaction.findUnique({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: params.organizationId,
            provider: ext.provider,
            externalTransactionId: reservationExternalId,
          },
        },
      });
      if (existingByReservation) {
        if (existingByReservation.status === "PENDING" || existingByReservation.status === "PROCESSING") {
          throw new HttpError(
            409,
            "REFUND_IN_PROGRESS",
            "A refund request with this Idempotency-Key is currently in progress."
          );
        }
        if (existingByReservation.status === "REFUNDED") {
          return {
            replay: true as const,
            externalRefund: existingByReservation,
            providerStatus: "PROCESSED" as const,
          };
        }
        // Previous attempt with same key had FAILED; clean old reservation key so safe retry can proceed
        await tx.externalTransaction.update({
          where: { id: existingByReservation.id },
          data: {
            externalTransactionId: `${reservationExternalId}_failed_${existingByReservation.id}`,
          },
        });
      }
    }

    // Sum all active reservations (PENDING/PROCESSING) and confirmed refunds (REFUNDED)
    const priorRefunds = await tx.externalTransaction.aggregate({
      where: {
        organizationId: params.organizationId,
        transactionType: "REFUND",
        externalPaymentId: parentPaymentRef,
        status: { in: ["PENDING", "PROCESSING", "REFUNDED"] },
      },
      _sum: { grossAmountMinor: true },
    });

    const reservedOrRefunded = priorRefunds._sum.grossAmountMinor ?? 0;
    const remaining = ext.grossAmountMinor - reservedOrRefunded;
    const refundMinor = params.amountMinor ?? remaining;

    if (refundMinor <= 0 || refundMinor > remaining) {
      throw new HttpError(
        400,
        "REFUND_EXCEEDS_AVAILABLE",
        `Requested refund (${refundMinor}) exceeds remaining refundable balance (${Math.max(0, remaining)}).`
      );
    }

    const reservation = await tx.externalTransaction.create({
      data: {
        organizationId: params.organizationId,
        providerConnectionId: ext.providerConnectionId,
        customerId: ext.customerId,
        provider: ext.provider,
        sourceType: "API_SYNC",
        externalTransactionId: reservationExternalId,
        externalPaymentId: parentPaymentRef,
        transactionType: "REFUND",
        paymentMethod: ext.paymentMethod,
        grossAmountMinor: refundMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: -refundMinor,
        currency: ext.currency,
        currencyDecimals: getCurrencyDecimals(ext.currency),
        status: "PENDING",
        transactionDate: new Date(),
        isSimulated: ext.isSimulated,
        rawData: {
          reservation: true,
          idempotencyKey: params.idempotencyKey ?? null,
        } as Prisma.InputJsonValue,
      },
    });

    return {
      replay: false as const,
      ext,
      parentPaymentRef,
      refundMinor,
      reservation,
    };
  });

  if (reserved.replay) {
    return {
      externalRefund: reserved.externalRefund,
      providerStatus: reserved.providerStatus,
    };
  }

  // Step 2: Invoke external provider OUTSIDE the DB transaction
  let providerOutcome: Awaited<ReturnType<ExternalRefundExecutor>>;
  try {
    providerOutcome = await executor({
      organizationId: params.organizationId,
      providerConnectionId: reserved.ext.providerConnectionId!,
      input: {
        providerPaymentId: reserved.parentPaymentRef,
        amountMinor: reserved.refundMinor,
        currency: reserved.ext.currency,
        reason: params.reason,
        speed: params.speed,
        idempotencyKey: params.idempotencyKey,
      },
    });
  } catch (err) {
    await releaseFailedExternalReservation({
      organizationId: params.organizationId,
      parentId: reserved.ext.id,
      reservationId: reserved.reservation.id,
      reason: err instanceof Error ? err.message : "Provider refund request failed",
    });
    throw err;
  }

  if (providerOutcome.result.status === "FAILED") {
    await releaseFailedExternalReservation({
      organizationId: params.organizationId,
      parentId: reserved.ext.id,
      reservationId: reserved.reservation.id,
      reason: "Provider rejected the refund request.",
    });
    throw new HttpError(
      502,
      "PROVIDER_REFUND_FAILED",
      "Provider rejected the refund request."
    );
  }

  // Step 3: Commit provider refund details & reconcile parent status atomically
  const finalized = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "ExternalTransaction"
      WHERE id = ${reserved.ext.id} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;

    const isProcessed = providerOutcome.result.status === "PROCESSED";
    const isSim = providerOutcome.result.isSimulated || providerOutcome.mode === "TEST";
    const canonicalStatus = isProcessed ? "REFUNDED" : "PENDING";

    // Handle rare race where webhook arrived before our API call returned
    const webhookAlreadyCreated = await tx.externalTransaction.findUnique({
      where: {
        organizationId_provider_externalTransactionId: {
          organizationId: params.organizationId,
          provider: providerOutcome.providerName.toLowerCase(),
          externalTransactionId: providerOutcome.result.providerRefundId,
        },
      },
    });

    let refundRecord;
    if (webhookAlreadyCreated && webhookAlreadyCreated.id !== reserved.reservation.id) {
      await tx.externalTransaction.delete({ where: { id: reserved.reservation.id } });
      refundRecord = await tx.externalTransaction.update({
        where: { id: webhookAlreadyCreated.id },
        data: {
          status: canonicalStatus,
          externalPaymentId: reserved.parentPaymentRef,
          customerId: reserved.ext.customerId ?? webhookAlreadyCreated.customerId,
          isSimulated: isSim,
          rawData: providerOutcome.result.rawData as Prisma.InputJsonValue,
        },
      });
    } else {
      refundRecord = await tx.externalTransaction.update({
        where: { id: reserved.reservation.id },
        data: {
          externalTransactionId: providerOutcome.result.providerRefundId,
          status: canonicalStatus,
          isSimulated: isSim,
          rawData: providerOutcome.result.rawData as Prisma.InputJsonValue,
        },
      });
    }

    if (isProcessed) {
      const confirmedAgg = await tx.externalTransaction.aggregate({
        where: {
          organizationId: params.organizationId,
          transactionType: "REFUND",
          externalPaymentId: reserved.parentPaymentRef,
          status: "REFUNDED",
        },
        _sum: { grossAmountMinor: true },
      });
      const confirmedSum = confirmedAgg._sum.grossAmountMinor ?? 0;
      await tx.externalTransaction.update({
        where: { id: reserved.ext.id },
        data: {
          status:
            confirmedSum >= reserved.ext.grossAmountMinor
              ? "REFUNDED"
              : "PARTIALLY_REFUNDED",
        },
      });
    }

    if (params.idempotencyKey) {
      const domainIdemRecordKey = `ext_refund:${params.externalTransactionId}:${params.idempotencyKey}`;
      await tx.idempotencyRecord.upsert({
        where: {
          organizationId_key: {
            organizationId: params.organizationId,
            key: domainIdemRecordKey,
          },
        },
        create: {
          organizationId: params.organizationId,
          key: domainIdemRecordKey,
          method: "POST",
          path: "/api/v1/refunds",
          requestHash: sha256Hex(
            JSON.stringify({
              externalTransactionId: params.externalTransactionId,
              amountMinor: reserved.refundMinor,
            })
          ),
          statusCode: 201,
          responseBody: {
            externalRefundId: refundRecord.id,
            providerStatus: providerOutcome.result.status,
          } as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {
          responseBody: {
            externalRefundId: refundRecord.id,
            providerStatus: providerOutcome.result.status,
          } as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
    }

    return refundRecord;
  });

  await prisma.notification.create({
    data: {
      organizationId: params.organizationId,
      eventType: "refund.created",
      title: `Refund ${providerOutcome.result.status === "PROCESSED" ? "Processed" : "Initiated"}`,
      message: `Refund ${providerOutcome.result.providerRefundId} created via ${providerOutcome.displayName}.`,
      type: "INFO",
      link: "/dashboard/refunds",
    },
  });

  await recordAuditLog({
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: "refund.provider_initiated",
    resourceType: "ExternalTransaction",
    resourceId: finalized.id,
    metadata: {
      provider: providerOutcome.providerName,
      providerRefundId: providerOutcome.result.providerRefundId,
      amountMinor: reserved.refundMinor,
      status: providerOutcome.result.status,
    },
  });

  return {
    externalRefund: finalized,
    providerStatus: providerOutcome.result.status,
  };
}

async function releaseFailedExternalReservation(params: {
  organizationId: string;
  parentId: string;
  reservationId: string;
  reason: string;
}) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "ExternalTransaction"
      WHERE id = ${params.parentId} AND "organizationId" = ${params.organizationId}
      FOR UPDATE
    `;
    await tx.externalTransaction.updateMany({
      where: {
        id: params.reservationId,
        organizationId: params.organizationId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      data: {
        status: "FAILED",
        rawData: {
          failedReservation: true,
          reason: params.reason,
        } as Prisma.InputJsonValue,
      },
    });
  });
}
