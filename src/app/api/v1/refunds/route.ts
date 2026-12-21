import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { checkIdempotency, saveIdempotency } from "@/lib/idempotency";
import { createRefundForPayment } from "@/lib/payment-engine/service";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { recordApiRequestLog, recordAuditLog } from "@/lib/audit";

const refundSchema = z
  .object({
    paymentId: z.string().min(1).optional(),
    externalTransactionId: z.string().min(1).optional(),
    amountMinor: z.number().int().positive().max(1_000_000_000).optional(),
    reason: z.string().max(240).optional(),
    speed: z.enum(["normal", "instant"]).optional().default("normal"),
  })
  .refine((v) => Boolean(v.paymentId || v.externalTransactionId), {
    message: "Either paymentId or externalTransactionId is required.",
  });

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "refunds:read");
    const [refunds, externalRefunds] = await Promise.all([
      prisma.refund.findMany({
        where: { organizationId: ctx.organization.id },
        include: {
          payment: {
            select: {
              id: true,
              amountMinor: true,
              method: true,
              status: true,
              customer: { select: { name: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.externalTransaction.findMany({
        where: { organizationId: ctx.organization.id, transactionType: "REFUND" },
        include: {
          customer: { select: { name: true, email: true } },
        },
        orderBy: { transactionDate: "desc" },
        take: 100,
      }),
    ]);

    return NextResponse.json({ refunds, externalRefunds });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  try {
    const ctx = await requireTenantContext(req, "refunds:write");
    const body = await req.json();
    const idempotencyKey = req.headers.get("idempotency-key");
    const replay = await checkIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/refunds",
      body,
    });
    if (replay) return replay;

    const parsed = refundSchema.parse(body);
    let result: Record<string, unknown>;

    if (parsed.paymentId) {
      result = await createRefundForPayment({
        organizationId: ctx.organization.id,
        paymentId: parsed.paymentId,
        mode: ctx.organization.mode,
        amountMinor: parsed.amountMinor,
        reason: parsed.reason,
        speed: parsed.speed,
        idempotencyKey,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
      });
    } else {
      const ext = await prisma.externalTransaction.findFirst({
        where: {
          id: parsed.externalTransactionId!,
          organizationId: ctx.organization.id,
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

      // Compute prior confirmed refunds against this external payment ID
      const priorRefunds = await prisma.externalTransaction.aggregate({
        where: {
          organizationId: ctx.organization.id,
          transactionType: "REFUND",
          externalPaymentId: ext.externalPaymentId || ext.externalTransactionId,
        },
        _sum: { grossAmountMinor: true },
      });

      const refundedSoFar = priorRefunds._sum.grossAmountMinor ?? 0;
      const remaining = ext.grossAmountMinor - refundedSoFar;
      const refundMinor = parsed.amountMinor ?? remaining;
      if (refundMinor <= 0 || refundMinor > remaining) {
        throw new HttpError(
          400,
          "REFUND_EXCEEDS_AVAILABLE",
          `Requested refund (${refundMinor}) exceeds remaining refundable balance (${remaining}).`
        );
      }

      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        ext.providerConnectionId
      );
      if (!adapter.capabilities.supportsRefunds) {
        throw new HttpError(
          400,
          "REFUND_UNSUPPORTED",
          `Provider '${adapter.providerName}' does not support API refunds.`
        );
      }

      const providerRef = await adapter.createRefund({
        providerPaymentId: ext.externalPaymentId || ext.externalTransactionId,
        amountMinor: refundMinor,
        currency: ext.currency,
        reason: parsed.reason,
        speed: parsed.speed,
      });

      if (providerRef.status === "FAILED") {
        throw new HttpError(502, "PROVIDER_REFUND_FAILED", "Provider rejected the refund request.");
      }

      const refundRecord = await upsertExternalTransaction({
        organizationId: ctx.organization.id,
        providerConnectionId: connection.id,
        customerId: ext.customerId,
        provider: adapter.providerName,
        sourceType: "API_SYNC",
        externalTransactionId: providerRef.providerRefundId,
        externalPaymentId: ext.externalPaymentId || ext.externalTransactionId,
        transactionType: "REFUND",
        paymentMethod: ext.paymentMethod,
        grossAmountMinor: refundMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: -refundMinor,
        currency: ext.currency,
        status: providerRef.status === "PROCESSED" ? "REFUNDED" : "PENDING",
        transactionDate: new Date(),
        isSimulated: providerRef.isSimulated || connection.mode === "TEST",
        rawData: providerRef.rawData,
      });

      if (providerRef.status === "PROCESSED") {
        await prisma.externalTransaction.update({
          where: { id: ext.id },
          data: {
            status: refundedSoFar + refundMinor >= ext.grossAmountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED",
          },
        });
      }

      await prisma.notification.create({
        data: {
          organizationId: ctx.organization.id,
          eventType: "refund.created",
          title: `Refund ${providerRef.status === "PROCESSED" ? "Processed" : "Initiated"}`,
          message: `Refund ${providerRef.providerRefundId} created via ${connection.displayName}.`,
          type: "INFO",
          link: "/dashboard/refunds",
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "refund.provider_initiated",
        resourceType: "ExternalTransaction",
        resourceId: refundRecord.id,
        metadata: {
          provider: connection.provider,
          providerRefundId: providerRef.providerRefundId,
          amountMinor: refundMinor,
          status: providerRef.status,
        },
        ipAddress: getClientIp(req),
      });

      result = { externalRefund: refundRecord, providerStatus: providerRef.status };
    }

    await saveIdempotency({
      organizationId: ctx.organization.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/v1/refunds",
      body,
      statusCode: 201,
      responseBody: result,
    });

    await recordApiRequestLog({
      organizationId: ctx.organization.id,
      apiKeyId: ctx.apiKey?.id,
      method: "POST",
      path: "/api/v1/refunds",
      statusCode: 201,
      latencyMs: Date.now() - start,
      idempotencyKey,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
