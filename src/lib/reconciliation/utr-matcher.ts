import type { Prisma } from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/lib/audit";

export interface UtrMatchDetail {
  bankRef: string;
  matchedKind: "CUSTOMER_UTR" | "PAYMENT_LINK_OR_ROLL" | "DISCREPANCY";
  invoiceId?: string | null;
  paymentLinkId?: string | null;
  amountMinor: number;
  currency: string;
  reason: string;
}

export interface AutoUtrMatchResult {
  scannedCsvRows: number;
  matchedUtrCount: number;
  allocatedLinkCount: number;
  discrepancyCount: number;
  details: UtrMatchDetail[];
}

async function allocateMatchInTransaction(params: {
  tx: Prisma.TransactionClient;
  organizationId: string;
  paymentLinkId: string | null;
  invoiceId: string | null;
  externalTransactionId: string;
  amountMinor: number;
  currency: string;
  note: string;
}) {
  const { tx, organizationId, amountMinor, currency, externalTransactionId } = params;
  let targetInvoiceId = params.invoiceId;

  if (params.paymentLinkId) {
    await tx.$queryRaw`
      SELECT id FROM "PaymentLink"
      WHERE id = ${params.paymentLinkId} AND "organizationId" = ${organizationId}
      FOR UPDATE
    `;
    const link = await tx.paymentLink.findUnique({ where: { id: params.paymentLinkId } });
    if (link && link.status !== "CANCELLED" && link.status !== "EXPIRED") {
      if (!targetInvoiceId) {
        targetInvoiceId =
          link.invoiceId ||
          (
            await tx.invoice.findFirst({
              where: { organizationId, paymentLinkId: link.id },
              select: { id: true },
            })
          )?.id ||
          null;
      }
      const applied = Math.min(amountMinor, Math.max(0, link.amountMinor - link.amountPaidMinor));
      if (applied > 0) {
        const nextPaid = link.amountPaidMinor + applied;
        await tx.paymentLink.update({
          where: { id: link.id },
          data: {
            amountPaidMinor: nextPaid,
            status: nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
          },
        });
      }
    }
  }

  if (targetInvoiceId) {
    await tx.$queryRaw`
      SELECT id FROM "Invoice"
      WHERE id = ${targetInvoiceId} AND "organizationId" = ${organizationId}
      FOR UPDATE
    `;
    const inv = await tx.invoice.findUnique({ where: { id: targetInvoiceId } });
    if (inv && inv.invoiceStatus !== "CANCELLED") {
      const existingAlloc = await tx.invoicePayment.findFirst({
        where: { organizationId, invoiceId: inv.id, externalTransactionId },
      });
      if (!existingAlloc) {
        const appliedInv = Math.min(amountMinor, Math.max(0, inv.amountMinor - inv.amountPaidMinor));
        if (appliedInv > 0) {
          const nextInvPaid = inv.amountPaidMinor + appliedInv;
          const nextInvStatus = nextInvPaid >= inv.amountMinor ? "PAID" : "PARTIALLY_PAID";
          await tx.invoicePayment.create({
            data: {
              organizationId,
              invoiceId: inv.id,
              externalTransactionId,
              allocatedMinor: appliedInv,
              currency,
              note: params.note,
            },
          });
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              amountPaidMinor: nextInvPaid,
              invoiceStatus: nextInvStatus,
              paidAt: nextInvStatus === "PAID" ? new Date() : inv.paidAt,
            },
          });
        }
      }
    }
  }
}

/**
 * Attempts to confirm a single bank statement line item against either a PENDING
 * customer-submitted UTR (`CUSTOMER_UTR`) or a unique active PaymentLink/Invoice reference
 * contained in the bank reference or narration.
 */
export async function confirmCustomerUtrFromBankCredit(params: {
  organizationId: string;
  bankRef: string;
  creditedMinor: number;
  currency: string;
  bankDate: Date;
  remark?: string;
}): Promise<{ matched: boolean; detail?: UtrMatchDetail }> {
  const normalizedRef = params.bankRef.trim().toUpperCase();
  const normalizedCurrency = params.currency.toUpperCase();
  const remarkUpper = `${normalizedRef} ${(params.remark || "").toUpperCase()}`;

  // Stage A: Match PENDING CUSTOMER_UTR row
  const pendingUtrs = await prisma.externalTransaction.findMany({
    where: {
      organizationId: params.organizationId,
      sourceType: "CUSTOMER_UTR",
      status: "PENDING",
      currency: normalizedCurrency,
    },
    take: 500,
  });

  const exactPending = pendingUtrs.find(
    (p) =>
      p.externalTransactionId.trim().toUpperCase() === normalizedRef ||
      (p.externalPayoutRef && p.externalPayoutRef.trim().toUpperCase() === normalizedRef)
  );

  if (exactPending) {
    if (exactPending.grossAmountMinor !== params.creditedMinor) {
      await prisma.externalTransaction.update({
        where: { id: exactPending.id },
        data: {
          reconciliationStatus: "DISCREPANCY",
          rawData: {
            ...(exactPending.rawData && typeof exactPending.rawData === "object"
              ? (exactPending.rawData as Record<string, unknown>)
              : {}),
            bankStatementMismatch: {
              bankRef: params.bankRef,
              bankCreditedMinor: params.creditedMinor,
              submittedUtrMinor: exactPending.grossAmountMinor,
            },
          } as Prisma.InputJsonValue,
        },
      });
      return {
        matched: true,
        detail: {
          bankRef: params.bankRef,
          matchedKind: "DISCREPANCY",
          invoiceId: exactPending.invoiceId,
          paymentLinkId: exactPending.paymentLinkId,
          amountMinor: params.creditedMinor,
          currency: normalizedCurrency,
          reason: `UTR '${params.bankRef}' matched, but bank credit (${params.creditedMinor}) differs from submitted amount (${exactPending.grossAmountMinor}).`,
        },
      };
    }

    await prisma.$transaction(async (tx) => {
      const updated = await tx.externalTransaction.updateMany({
        where: { id: exactPending.id, organizationId: params.organizationId, status: "PENDING" },
        data: {
          status: "SUCCESSFUL",
          reconciliationStatus: "MATCHED",
          transactionDate: params.bankDate,
        },
      });
      if (updated.count === 1) {
        await allocateMatchInTransaction({
          tx,
          organizationId: params.organizationId,
          paymentLinkId: exactPending.paymentLinkId,
          invoiceId: exactPending.invoiceId,
          externalTransactionId: exactPending.id,
          amountMinor: params.creditedMinor,
          currency: normalizedCurrency,
          note: `Bank statement verified UTR: ${params.bankRef}`,
        });
      }
      await tx.notification.create({
        data: {
          organizationId: params.organizationId,
          eventType: "payment.utr_verified",
          title: `Bank UTR Confirmed (${params.bankRef})`,
          message: `Matched incoming bank credit to customer UTR ${params.bankRef}.`,
          type: "SUCCESS",
          link: "/dashboard/campus-fees",
        },
      });
    });

    return {
      matched: true,
      detail: {
        bankRef: params.bankRef,
        matchedKind: "CUSTOMER_UTR",
        invoiceId: exactPending.invoiceId,
        paymentLinkId: exactPending.paymentLinkId,
        amountMinor: params.creditedMinor,
        currency: normalizedCurrency,
        reason: `Verified pending customer UTR '${params.bankRef}' against bank credit.`,
      },
    };
  }

  // Stage B: Match unique active PaymentLink shortCode or Roll No / referenceId in bank narration
  const activeLinks = await prisma.paymentLink.findMany({
    where: {
      organizationId: params.organizationId,
      currency: normalizedCurrency,
      status: { in: ["ACTIVE", "PARTIALLY_PAID"] },
    },
    take: 500,
  });

  const matchingLinks = activeLinks.filter((l) => {
    const codeMatch = remarkUpper.includes(l.shortCode.toUpperCase());
    const refMatch = Boolean(
      l.referenceId && l.referenceId.trim().length >= 3 && remarkUpper.includes(l.referenceId.trim().toUpperCase())
    );
    const remaining = Math.max(0, l.amountMinor - l.amountPaidMinor);
    const amountOk =
      remaining > 0 &&
      (l.allowPartial ? params.creditedMinor <= remaining : params.creditedMinor === remaining);
    return (codeMatch || refMatch) && amountOk;
  });

  if (matchingLinks.length === 1) {
    const targetLink = matchingLinks[0]!;
    await prisma.$transaction(async (tx) => {
      const existingCsvTx = await tx.externalTransaction.findUnique({
        where: {
          organizationId_provider_externalTransactionId: {
            organizationId: params.organizationId,
            provider: "bank_transfer",
            externalTransactionId: params.bankRef,
          },
        },
      });
      if (existingCsvTx) return;

      const extTx = await tx.externalTransaction.create({
        data: {
          organizationId: params.organizationId,
          customerId: targetLink.customerId,
          paymentLinkId: targetLink.id,
          invoiceId: targetLink.invoiceId,
          provider: "bank_transfer",
          sourceType: "CSV_IMPORT",
          externalTransactionId: params.bankRef,
          externalPaymentId: params.bankRef,
          externalPayoutRef: params.bankRef,
          transactionType: "PAYMENT",
          paymentMethod: "BANK_TRANSFER",
          grossAmountMinor: params.creditedMinor,
          feeMinor: 0,
          taxMinor: 0,
          netAmountMinor: params.creditedMinor,
          currency: normalizedCurrency,
          currencyDecimals: getCurrencyDecimals(normalizedCurrency),
          status: "SUCCESSFUL",
          transactionDate: params.bankDate,
          reconciliationStatus: "MATCHED",
          isSimulated: false,
          rawData: {
            bankRef: params.bankRef,
            remark: params.remark || null,
            matchedBy: "BANK_NARRATION_REFERENCE",
          } as Prisma.InputJsonValue,
        },
      });

      await allocateMatchInTransaction({
        tx,
        organizationId: params.organizationId,
        paymentLinkId: targetLink.id,
        invoiceId: targetLink.invoiceId,
        externalTransactionId: extTx.id,
        amountMinor: params.creditedMinor,
        currency: normalizedCurrency,
        note: `Auto-matched from bank remark (${params.bankRef})`,
      });
    });

    return {
      matched: true,
      detail: {
        bankRef: params.bankRef,
        matchedKind: "PAYMENT_LINK_OR_ROLL",
        invoiceId: targetLink.invoiceId,
        paymentLinkId: targetLink.id,
        amountMinor: params.creditedMinor,
        currency: normalizedCurrency,
        reason: `Auto-matched bank remark '${params.bankRef}' to payment link '${targetLink.shortCode}'.`,
      },
    };
  }

  return { matched: false };
}

/**
 * Scans unlinked CSV_IMPORT ExternalTransaction credits against PENDING CUSTOMER_UTR
 * submissions and active PaymentLink/Invoice references inside the organization.
 */
export async function autoMatchBankCsvUtrs(params: {
  organizationId: string;
  triggeredById?: string | null;
}): Promise<AutoUtrMatchResult> {
  const csvCredits = await prisma.externalTransaction.findMany({
    where: {
      organizationId: params.organizationId,
      sourceType: "CSV_IMPORT",
      transactionType: "PAYMENT",
      status: "SUCCESSFUL",
      reconciliationStatus: "UNRECONCILED",
    },
    orderBy: { transactionDate: "asc" },
    take: 500,
  });

  let matchedUtrCount = 0;
  let allocatedLinkCount = 0;
  let discrepancyCount = 0;
  const details: UtrMatchDetail[] = [];

  for (const csvTx of csvCredits) {
    const raw = (csvTx.rawData || {}) as Record<string, unknown>;
    const remark = [
      typeof raw.narration === "string" ? raw.narration : "",
      typeof raw.description === "string" ? raw.description : "",
      typeof raw.remark === "string" ? raw.remark : "",
      typeof raw.remarks === "string" ? raw.remarks : "",
    ]
      .filter(Boolean)
      .join(" ");

    const refToCheck = (csvTx.externalPayoutRef || csvTx.externalTransactionId).trim();
    const res = await confirmCustomerUtrFromBankCredit({
      organizationId: params.organizationId,
      bankRef: refToCheck,
      creditedMinor: csvTx.grossAmountMinor,
      currency: csvTx.currency,
      bankDate: csvTx.transactionDate,
      remark,
    });

    if (res.matched && res.detail) {
      details.push(res.detail);
      if (res.detail.matchedKind === "DISCREPANCY") {
        discrepancyCount += 1;
        await prisma.externalTransaction.update({
          where: { id: csvTx.id },
          data: { reconciliationStatus: "DISCREPANCY" },
        });
      } else {
        matchedUtrCount += res.detail.matchedKind === "CUSTOMER_UTR" ? 1 : 0;
        allocatedLinkCount += res.detail.paymentLinkId ? 1 : 0;
        await prisma.externalTransaction.update({
          where: { id: csvTx.id },
          data: {
            reconciliationStatus: "MATCHED",
            paymentLinkId: res.detail.paymentLinkId || csvTx.paymentLinkId,
            invoiceId: res.detail.invoiceId || csvTx.invoiceId,
          },
        });
      }
    }
  }

  if (matchedUtrCount > 0 || allocatedLinkCount > 0 || discrepancyCount > 0) {
    await recordAuditLog({
      organizationId: params.organizationId,
      actorId: params.triggeredById || undefined,
      action: "reconciliation.utr_auto_matched",
      resourceType: "ExternalTransaction",
      metadata: {
        scannedCsvRows: csvCredits.length,
        matchedUtrCount,
        allocatedLinkCount,
        discrepancyCount,
      },
    });
  }

  return {
    scannedCsvRows: csvCredits.length,
    matchedUtrCount,
    allocatedLinkCount,
    discrepancyCount,
    details,
  };
}
