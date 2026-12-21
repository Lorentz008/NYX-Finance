import type {
  ExternalTxStatus,
  ExternalTxType,
  Prisma,
  ReconciliationStatus,
  SettlementStage,
} from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";

export interface UpsertExternalTxInput {
  organizationId: string;
  providerConnectionId?: string | null;
  importedFileId?: string | null;
  customerId?: string | null;
  paymentLinkId?: string | null;
  qrCodeId?: string | null;
  invoiceId?: string | null;
  provider: string;
  sourceType: "API_SYNC" | "WEBHOOK" | "CSV_IMPORT" | "GATEWAY_SANDBOX";
  externalTransactionId: string;
  externalPaymentId?: string | null;
  externalOrderId?: string | null;
  externalPayoutRef?: string | null;
  transactionType?: ExternalTxType;
  paymentMethod?: string;
  grossAmountMinor: number;
  feeMinor?: number;
  taxMinor?: number;
  netAmountMinor?: number;
  currency: string;
  status: ExternalTxStatus;
  transactionDate: Date;
  isSimulated?: boolean;
  rawData?: Record<string, unknown>;
}

function mapLegacyStatusToExternal(status: string): ExternalTxStatus {
  switch (status) {
    case "CAPTURED":
      return "SUCCESSFUL";
    case "AUTHORIZED":
    case "PENDING":
      return "PENDING";
    case "FAILED":
      return "FAILED";
    case "CANCELLED":
      return "CANCELLED";
    case "REFUNDED":
      return "REFUNDED";
    case "PARTIALLY_REFUNDED":
      return "PARTIALLY_REFUNDED";
    case "CREATED":
    default:
      return "CREATED";
  }
}

export async function upsertExternalTransaction(input: UpsertExternalTxInput) {
  const currency = input.currency.toUpperCase();
  const decimals = getCurrencyDecimals(currency);
  const feeMinor = input.feeMinor ?? 0;
  const taxMinor = input.taxMinor ?? 0;
  const netAmountMinor =
    input.netAmountMinor ?? input.grossAmountMinor - feeMinor;

  const providerLower = input.provider.toLowerCase();

  return prisma.$transaction(async (txDb) => {
    const prior = await txDb.externalTransaction.findUnique({
      where: {
        organizationId_provider_externalTransactionId: {
          organizationId: input.organizationId,
          provider: providerLower,
          externalTransactionId: input.externalTransactionId,
        },
      },
      select: { id: true, status: true },
    });

    const tx = await txDb.externalTransaction.upsert({
      where: {
        organizationId_provider_externalTransactionId: {
          organizationId: input.organizationId,
          provider: providerLower,
          externalTransactionId: input.externalTransactionId,
        },
      },
      update: {
        status: input.status,
        feeMinor,
        taxMinor,
        netAmountMinor,
        externalPaymentId: input.externalPaymentId ?? undefined,
        externalOrderId: input.externalOrderId ?? undefined,
        externalPayoutRef: input.externalPayoutRef ?? undefined,
        paymentLinkId: input.paymentLinkId ?? undefined,
        qrCodeId: input.qrCodeId ?? undefined,
        invoiceId: input.invoiceId ?? undefined,
        customerId: input.customerId ?? undefined,
        rawData: (input.rawData ?? undefined) as Prisma.InputJsonValue | undefined,
      },
      create: {
        organizationId: input.organizationId,
        providerConnectionId: input.providerConnectionId || null,
        importedFileId: input.importedFileId || null,
        customerId: input.customerId || null,
        paymentLinkId: input.paymentLinkId || null,
        qrCodeId: input.qrCodeId || null,
        invoiceId: input.invoiceId || null,
        provider: providerLower,
        sourceType: input.sourceType,
        externalTransactionId: input.externalTransactionId,
        externalPaymentId: input.externalPaymentId || null,
        externalOrderId: input.externalOrderId || null,
        externalPayoutRef: input.externalPayoutRef || null,
        transactionType: input.transactionType ?? "PAYMENT",
        paymentMethod: input.paymentMethod || "OTHER",
        grossAmountMinor: input.grossAmountMinor,
        feeMinor,
        taxMinor,
        netAmountMinor,
        currency,
        currencyDecimals: decimals,
        status: input.status,
        transactionDate: input.transactionDate,
        isSimulated: Boolean(input.isSimulated),
        rawData: (input.rawData ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });

    const transitionedToSuccessful =
      input.status === "SUCCESSFUL" && prior?.status !== "SUCCESSFUL";

    // Update associated QRCode / PaymentLink statuses only on first confirmed transition
    if (transitionedToSuccessful) {
      if (input.qrCodeId) {
        await txDb.qRCode.updateMany({
          where: {
            id: input.qrCodeId,
            organizationId: input.organizationId,
            usageMode: "SINGLE_USE",
            status: "ACTIVE",
          },
          data: { status: "PAID" },
        });
      }
      // GATEWAY_SANDBOX rows mirror Payment records whose PaymentLink accounting is already atomic
      if (input.paymentLinkId && input.sourceType !== "GATEWAY_SANDBOX") {
        await txDb.$queryRaw`
          SELECT id FROM "PaymentLink"
          WHERE id = ${input.paymentLinkId} AND "organizationId" = ${input.organizationId}
          FOR UPDATE
        `;
        const link = await txDb.paymentLink.findFirst({
          where: { id: input.paymentLinkId, organizationId: input.organizationId },
        });
        if (link && link.status !== "CANCELLED" && link.status !== "EXPIRED") {
          const nextPaid = Math.min(
            link.amountMinor,
            link.amountPaidMinor + input.grossAmountMinor
          );
          await txDb.paymentLink.update({
            where: { id: link.id },
            data: {
              amountPaidMinor: nextPaid,
              status: nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
            },
          });
        }
      }
    }

    return tx;
  });
}

/**
 * Projects any un-synced NYX Payment Engine records into ExternalTransaction
 * so the Unified "All Payments" inbox renders gateway/sandbox + external provider payments cleanly without duplicates.
 */
export async function syncGatewayPaymentsToUnifiedInbox(organizationId: string) {
  const [gatewayCount, projectedCount] = await Promise.all([
    prisma.payment.count({ where: { organizationId } }),
    prisma.externalTransaction.count({
      where: { organizationId, sourceType: "GATEWAY_SANDBOX" },
    }),
  ]);

  if (gatewayCount === 0) return;

  const gatewayPayments = await prisma.payment.findMany({
    where: { organizationId },
    orderBy: { updatedAt: "desc" },
    take: gatewayCount === projectedCount ? 10 : 500,
    include: {
      order: { select: { providerOrderId: true, receipt: true } },
      settlement: { select: { utr: true, providerSettlementRef: true } },
    },
  });

  for (const p of gatewayPayments) {
    const extId = p.providerPaymentId || `nyx_gw_${p.id}`;
    await upsertExternalTransaction({
      organizationId,
      customerId: p.customerId,
      paymentLinkId: p.paymentLinkId,
      provider: p.provider || "mock",
      sourceType: "GATEWAY_SANDBOX",
      externalTransactionId: extId,
      externalPaymentId: p.id,
      externalOrderId: p.order?.providerOrderId || p.order?.receipt || null,
      externalPayoutRef:
        p.settlement?.providerSettlementRef || p.settlement?.utr || null,
      transactionType: p.status === "REFUNDED" ? "REFUND" : "PAYMENT",
      paymentMethod: p.method,
      grossAmountMinor: p.amountMinor,
      feeMinor: p.feeMinor,
      taxMinor: p.taxMinor,
      netAmountMinor: p.amountMinor - p.feeMinor,
      currency: p.currency,
      status: mapLegacyStatusToExternal(p.status),
      transactionDate: p.capturedAt || p.createdAt,
      isSimulated: p.isSimulated,
      rawData: {
        nyxPaymentId: p.id,
        description: p.description,
        safeMethodDetails: p.safeMethodDetails,
      },
    });
  }
}

export function buildUnifiedWhereClause(
  organizationId: string,
  url: URL
): Prisma.ExternalTransactionWhereInput {
  const search = url.searchParams.get("search")?.trim() || "";
  const provider = url.searchParams.get("provider")?.trim().toLowerCase() || "";
  const method = url.searchParams.get("method")?.trim().toUpperCase() || "";
  const status = url.searchParams.get("status")?.trim().toUpperCase() || "";
  const currency = url.searchParams.get("currency")?.trim().toUpperCase() || "";
  const recon = url.searchParams.get("reconciliationStatus")?.trim().toUpperCase() || "";
  const range = url.searchParams.get("range") || "all";
  const startDate = url.searchParams.get("startDate");
  const endDate = url.searchParams.get("endDate");

  const where: Prisma.ExternalTransactionWhereInput = { organizationId };

  if (provider && provider !== "all") {
    where.provider = provider;
  }
  if (method && method !== "ALL") {
    where.paymentMethod = method;
  }
  if (status && status !== "ALL") {
    where.status = status as ExternalTxStatus;
  }
  if (currency && currency !== "ALL") {
    where.currency = currency;
  }
  if (recon && recon !== "ALL") {
    where.reconciliationStatus = recon as ReconciliationStatus;
  }

  if (startDate || endDate) {
    const dateFilter: Prisma.DateTimeFilter = {};
    if (startDate) {
      const d = new Date(startDate);
      if (!Number.isNaN(d.getTime())) dateFilter.gte = d;
    }
    if (endDate) {
      const d = new Date(endDate);
      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        dateFilter.lte = d;
      }
    }
    if (Object.keys(dateFilter).length > 0) {
      where.transactionDate = dateFilter;
    }
  } else if (range !== "all") {
    const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : 0;
    if (days > 0) {
      where.transactionDate = { gte: new Date(Date.now() - days * 86_400_000) };
    }
  }

  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { externalTransactionId: { contains: search, mode: "insensitive" } },
      { externalPaymentId: { contains: search, mode: "insensitive" } },
      { externalOrderId: { contains: search, mode: "insensitive" } },
      { customer: { name: { contains: search, mode: "insensitive" } } },
      { customer: { email: { contains: search, mode: "insensitive" } } },
    ];
  }

  return where;
}

export interface UpsertExternalPayoutInput {
  organizationId: string;
  providerConnectionId?: string | null;
  importedFileId?: string | null;
  provider: string;
  externalPayoutId: string;
  grossAmountMinor: number;
  feeMinor?: number;
  taxMinor?: number;
  refundDeductionMinor?: number;
  adjustmentMinor?: number;
  netAmountMinor: number;
  currency: string;
  payoutStatus: string;
  settlementStage: SettlementStage;
  initiatedAt?: Date;
  expectedArrivalDate?: Date;
  actualArrivalDate?: Date;
  bankReference?: string;
  isSimulated?: boolean;
  rawData?: Record<string, unknown>;
}

export async function upsertExternalPayout(input: UpsertExternalPayoutInput) {
  const currency = input.currency.toUpperCase();
  const decimals = getCurrencyDecimals(currency);

  return prisma.externalPayout.upsert({
    where: {
      organizationId_provider_externalPayoutId: {
        organizationId: input.organizationId,
        provider: input.provider.toLowerCase(),
        externalPayoutId: input.externalPayoutId,
      },
    },
    update: {
      grossAmountMinor: input.grossAmountMinor,
      feeMinor: input.feeMinor ?? 0,
      taxMinor: input.taxMinor ?? 0,
      refundDeductionMinor: input.refundDeductionMinor ?? 0,
      adjustmentMinor: input.adjustmentMinor ?? 0,
      netAmountMinor: input.netAmountMinor,
      payoutStatus: input.payoutStatus,
      actualArrivalDate: input.actualArrivalDate ?? undefined,
      bankReference: input.bankReference ?? undefined,
      rawData: (input.rawData ?? undefined) as Prisma.InputJsonValue | undefined,
    },
    create: {
      organizationId: input.organizationId,
      providerConnectionId: input.providerConnectionId || null,
      importedFileId: input.importedFileId || null,
      provider: input.provider.toLowerCase(),
      externalPayoutId: input.externalPayoutId,
      grossAmountMinor: input.grossAmountMinor,
      feeMinor: input.feeMinor ?? 0,
      taxMinor: input.taxMinor ?? 0,
      refundDeductionMinor: input.refundDeductionMinor ?? 0,
      adjustmentMinor: input.adjustmentMinor ?? 0,
      netAmountMinor: input.netAmountMinor,
      currency,
      currencyDecimals: decimals,
      payoutStatus: input.payoutStatus,
      settlementStage: input.settlementStage,
      initiatedAt: input.initiatedAt || null,
      expectedArrivalDate: input.expectedArrivalDate || null,
      actualArrivalDate: input.actualArrivalDate || null,
      bankReference: input.bankReference || null,
      isSimulated: Boolean(input.isSimulated),
      rawData: (input.rawData ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}
