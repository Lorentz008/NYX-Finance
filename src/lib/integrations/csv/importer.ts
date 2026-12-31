import type {
  ExpenseCategory,
  ExternalTxStatus,
  ImportDomain,
  ImportStatus,
  Prisma,
} from "@prisma/client";
import { getCurrencyDecimals, parseMajorToMinor } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { HttpError } from "@/lib/rbac";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import {
  autoMatchBankCsvUtrs,
  confirmCustomerUtrFromBankCredit,
} from "@/lib/reconciliation/utr-matcher";
import { parseCsvText, suggestColumnMapping } from "./parser";

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;

export interface CsvRowError {
  rowNumber: number;
  reason: string;
  rawRow: Record<string, string>;
}

const VALID_EXPENSE_CATEGORIES = new Set<string>([
  "SALARIES",
  "MARKETING",
  "SOFTWARE",
  "RENT",
  "UTILITIES",
  "TRAVEL",
  "EQUIPMENT",
  "OPERATIONS",
  "OTHER",
]);

function normalizeExternalStatus(raw: string, domain: ImportDomain): ExternalTxStatus {
  if (domain === "REFUNDS") return "REFUNDED";
  const s = raw.trim().toLowerCase();
  if (["captured", "succeeded", "paid", "success", "successful", "settled"].includes(s)) {
    return "SUCCESSFUL";
  }
  if (["failed", "declined", "error"].includes(s)) return "FAILED";
  if (["refunded"].includes(s)) return "REFUNDED";
  if (["partially_refunded", "partial_refund"].includes(s)) return "PARTIALLY_REFUNDED";
  if (["cancelled", "canceled"].includes(s)) return "CANCELLED";
  if (["processing"].includes(s)) return "PROCESSING";
  return "PENDING";
}

function normalizeExpenseCategory(raw: string): ExpenseCategory {
  const upper = raw.trim().toUpperCase().replace(/\s+/g, "_");
  return (VALID_EXPENSE_CATEGORIES.has(upper) ? upper : "OTHER") as ExpenseCategory;
}

function getField(
  row: Record<string, string>,
  mapping: Record<string, string>,
  key: string
): string {
  const col = mapping[key];
  if (col && row[col] !== undefined) return row[col]!.trim();
  return (row[key] ?? "").trim();
}

export function previewCsvImport(params: {
  rawCsv: string;
  importDomain: ImportDomain;
  columnMapping?: Record<string, string>;
  currencyFallback: string;
}) {
  if (Buffer.byteLength(params.rawCsv, "utf8") > MAX_CSV_BYTES) {
    throw new HttpError(400, "FILE_TOO_LARGE", "CSV file exceeds 5 MB maximum upload limit.");
  }

  const parsed = parseCsvText(params.rawCsv);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    throw new HttpError(400, "EMPTY_CSV", "CSV file must contain a header row and at least 1 data row.");
  }
  if (parsed.rows.length > MAX_CSV_ROWS) {
    throw new HttpError(
      400,
      "TOO_MANY_ROWS",
      `CSV exceeds ${MAX_CSV_ROWS} row limit per upload batch.`
    );
  }

  const mapping = {
    ...suggestColumnMapping(parsed.headers, params.importDomain),
    ...(params.columnMapping || {}),
  };

  const sampleErrors: CsvRowError[] = [];
  parsed.rows.slice(0, 25).forEach((row, idx) => {
    const currency = (getField(row, mapping, "currency") || params.currencyFallback).toUpperCase();
    const amountRaw = getField(row, mapping, "amount") || getField(row, mapping, "net");
    try {
      parseMajorToMinor(amountRaw, currency, { allowZero: true });
      if (params.importDomain === "EXPENSES" && !getField(row, mapping, "vendor")) {
        throw new Error("Vendor name is required.");
      }
      if (
        (params.importDomain === "TRANSACTIONS" || params.importDomain === "REFUNDS") &&
        !getField(row, mapping, "externalTransactionId")
      ) {
        throw new Error("Transaction ID column is required.");
      }
    } catch (err) {
      sampleErrors.push({
        rowNumber: idx + 2,
        reason: err instanceof Error ? err.message : "Invalid row values",
        rawRow: row,
      });
    }
  });

  return {
    headers: parsed.headers,
    suggestedMapping: mapping,
    totalRows: parsed.rows.length,
    sampleRows: parsed.rows.slice(0, 10),
    sampleErrors,
  };
}

export async function executeCsvImport(params: {
  organizationId: string;
  providerConnectionId?: string | null;
  fileName: string;
  rawCsv: string;
  importDomain: ImportDomain;
  columnMapping?: Record<string, string>;
  uploadedById?: string | null;
  currencyFallback: string;
}) {
  const byteLen = Buffer.byteLength(params.rawCsv, "utf8");
  if (byteLen > MAX_CSV_BYTES) {
    throw new HttpError(400, "FILE_TOO_LARGE", "CSV file exceeds 5 MB limit.");
  }

  const parsed = parseCsvText(params.rawCsv);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    throw new HttpError(400, "EMPTY_CSV", "CSV must contain headers and at least one row.");
  }
  if (parsed.rows.length > MAX_CSV_ROWS) {
    throw new HttpError(400, "TOO_MANY_ROWS", `CSV exceeds ${MAX_CSV_ROWS} row limit.`);
  }

  const mapping = {
    ...suggestColumnMapping(parsed.headers, params.importDomain),
    ...(params.columnMapping || {}),
  };

  const importedFile = await prisma.importedFile.create({
    data: {
      organizationId: params.organizationId,
      providerConnectionId: params.providerConnectionId || null,
      importDomain: params.importDomain,
      fileName: params.fileName.slice(0, 160),
      fileSize: byteLen,
      fileHash: sha256Hex(params.rawCsv),
      importStatus: "PROCESSING",
      columnMapping: mapping as Prisma.InputJsonValue,
      totalRows: parsed.rows.length,
      uploadedById: params.uploadedById || null,
    },
  });

  let successfulRows = 0;
  let duplicateRows = 0;
  let failedRows = 0;
  const errors: CsvRowError[] = [];

  for (let i = 0; i < parsed.rows.length; i++) {
    const row = parsed.rows[i]!;
    const rowNumber = i + 2;

    try {
      const currency = (getField(row, mapping, "currency") || params.currencyFallback).toUpperCase();
      const decimals = getCurrencyDecimals(currency);
      const dateRaw = getField(row, mapping, "date");
      const parsedDate = dateRaw ? new Date(dateRaw) : new Date();
      if (Number.isNaN(parsedDate.getTime())) {
        throw new Error(`Invalid date '${dateRaw}'.`);
      }

      if (params.importDomain === "TRANSACTIONS" || params.importDomain === "REFUNDS") {
        const externalTransactionId = getField(row, mapping, "externalTransactionId");
        if (!externalTransactionId) {
          throw new Error("Missing transaction ID.");
        }
        const amountStr = getField(row, mapping, "amount");
        const grossMinor = parseMajorToMinor(amountStr, currency);
        const feeStr = getField(row, mapping, "fee");
        const taxStr = getField(row, mapping, "tax");
        const feeMinor = feeStr ? parseMajorToMinor(feeStr, currency, { allowZero: true }) : 0;
        const taxMinor = taxStr ? parseMajorToMinor(taxStr, currency, { allowZero: true }) : 0;
        const provider = (getField(row, mapping, "provider") || "csv").toLowerCase();

        const existing = await prisma.externalTransaction.findUnique({
          where: {
            organizationId_provider_externalTransactionId: {
              organizationId: params.organizationId,
              provider,
              externalTransactionId,
            },
          },
        });
        if (existing) {
          duplicateRows += 1;
          continue;
        }

        const status = normalizeExternalStatus(
          getField(row, mapping, "status") || "successful",
          params.importDomain
        );
        const method = (getField(row, mapping, "method") || "OTHER").toUpperCase();
        const payoutRef = getField(row, mapping, "externalPayoutRef") || null;

        await upsertExternalTransaction({
          organizationId: params.organizationId,
          providerConnectionId: params.providerConnectionId,
          importedFileId: importedFile.id,
          provider,
          sourceType: "CSV_IMPORT",
          externalTransactionId,
          externalPayoutRef: payoutRef,
          transactionType: params.importDomain === "REFUNDS" ? "REFUND" : "PAYMENT",
          paymentMethod: method,
          grossAmountMinor: grossMinor,
          feeMinor,
          taxMinor,
          netAmountMinor:
            params.importDomain === "REFUNDS" ? -grossMinor : grossMinor - feeMinor,
          currency,
          status,
          transactionDate: parsedDate,
          isSimulated: false,
          rawData: row,
        });
        successfulRows += 1;
      } else if (
        params.importDomain === "SETTLEMENTS" ||
        params.importDomain === "PAYOUTS"
      ) {
        const externalPayoutId =
          getField(row, mapping, "externalPayoutRef") ||
          getField(row, mapping, "externalTransactionId");
        if (!externalPayoutId) {
          throw new Error("Missing settlement/payout reference ID.");
        }
        const provider = (getField(row, mapping, "provider") || "csv").toLowerCase();
        const existing = await prisma.externalPayout.findUnique({
          where: {
            organizationId_provider_externalPayoutId: {
              organizationId: params.organizationId,
              provider,
              externalPayoutId,
            },
          },
        });
        if (existing) {
          duplicateRows += 1;
          continue;
        }

        const netStr = getField(row, mapping, "net") || getField(row, mapping, "amount");
        const netMinor = parseMajorToMinor(netStr, currency, { allowZero: true });
        const grossStr = getField(row, mapping, "amount") || netStr;
        const grossMinor = parseMajorToMinor(grossStr, currency, { allowZero: true });
        const feeStr = getField(row, mapping, "fee");
        const taxStr = getField(row, mapping, "tax");
        const feeMinor = feeStr ? parseMajorToMinor(feeStr, currency, { allowZero: true }) : 0;
        const taxMinor = taxStr ? parseMajorToMinor(taxStr, currency, { allowZero: true }) : 0;
        const payoutStatus = (getField(row, mapping, "status") || "SETTLED").toUpperCase();

        await prisma.externalPayout.create({
          data: {
            organizationId: params.organizationId,
            providerConnectionId: params.providerConnectionId || null,
            importedFileId: importedFile.id,
            provider,
            externalPayoutId,
            grossAmountMinor: grossMinor,
            feeMinor,
            taxMinor,
            netAmountMinor: netMinor,
            currency,
            currencyDecimals: decimals,
            payoutStatus,
            settlementStage:
              payoutStatus === "SETTLED" || payoutStatus === "PAID"
                ? "SETTLEMENT_COMPLETED"
                : "SETTLEMENT_INITIATED",
            initiatedAt: parsedDate,
            actualArrivalDate:
              payoutStatus === "SETTLED" || payoutStatus === "PAID" ? parsedDate : null,
            rawData: row as Prisma.InputJsonValue,
          },
        });
        successfulRows += 1;
      } else if (params.importDomain === "BANK_STATEMENTS") {
        const bankRef =
          getField(row, mapping, "bankReference") || getField(row, mapping, "externalPayoutRef");
        const amountStr = getField(row, mapping, "amount");
        if (!bankRef) {
          throw new Error("Bank reference / UTR is required.");
        }
        const creditedMinor = parseMajorToMinor(amountStr, currency);

        const candidate = await prisma.externalPayout.findFirst({
          where: {
            organizationId: params.organizationId,
            currency,
            netAmountMinor: creditedMinor,
            OR: [{ externalPayoutId: bankRef }, { bankReference: bankRef }],
          },
        });
        if (candidate) {
          if (candidate.settlementStage === "BANK_VERIFIED") {
            duplicateRows += 1;
            continue;
          }
          await prisma.externalPayout.update({
            where: { id: candidate.id },
            data: {
              settlementStage: "BANK_VERIFIED",
              bankVerifiedAt: parsedDate,
              bankReference: bankRef,
            },
          });
          successfulRows += 1;
        } else {
          const remark = getField(row, mapping, "description");
          const utrRes = await confirmCustomerUtrFromBankCredit({
            organizationId: params.organizationId,
            bankRef,
            creditedMinor,
            currency,
            bankDate: parsedDate,
            remark,
          });
          if (!utrRes.matched) {
            throw new Error(
              `No matching payout, pending UTR, or active fee reference found for bank ref '${bankRef}' (${currency} ${amountStr}).`
            );
          }
          successfulRows += 1;
        }
      } else if (params.importDomain === "EXPENSES") {
        const vendor = getField(row, mapping, "vendor");
        if (!vendor) throw new Error("Vendor is required.");
        const amountMinor = parseMajorToMinor(getField(row, mapping, "amount"), currency);
        const taxStr = getField(row, mapping, "tax");
        const taxMinor = taxStr ? parseMajorToMinor(taxStr, currency, { allowZero: true }) : 0;

        await prisma.expense.create({
          data: {
            organizationId: params.organizationId,
            importedFileId: importedFile.id,
            vendor,
            category: normalizeExpenseCategory(getField(row, mapping, "category")),
            amountMinor,
            taxMinor,
            currency,
            expenseDate: parsedDate,
            paymentMethod: getField(row, mapping, "method") || "Bank / Card",
            description: getField(row, mapping, "description") || null,
            sourceType: "CSV_IMPORT",
            createdById: params.uploadedById || null,
          },
        });
        successfulRows += 1;
      }
    } catch (err) {
      failedRows += 1;
      errors.push({
        rowNumber,
        reason: err instanceof Error ? err.message : "Validation error",
        rawRow: row,
      });
    }
  }

  const finalStatus: ImportStatus =
    successfulRows === 0 && duplicateRows === 0 && failedRows > 0
      ? "FAILED"
      : failedRows > 0
        ? "PARTIAL"
        : "COMPLETED";

  const updatedFile = await prisma.importedFile.update({
    where: { id: importedFile.id },
    data: {
      importStatus: finalStatus,
      successfulRows,
      duplicateRows,
      failedRows,
      errorReport: errors.slice(0, 500) as unknown as Prisma.InputJsonValue,
    },
  });

  let utrMatchSummary = null;
  if (params.importDomain === "TRANSACTIONS" && successfulRows > 0) {
    utrMatchSummary = await autoMatchBankCsvUtrs({
      organizationId: params.organizationId,
      triggeredById: params.uploadedById,
    }).catch(() => null);
  }

  return {
    importedFile: updatedFile,
    errors: errors.slice(0, 100),
    utrMatchSummary,
  };
}
