import type { ImportDomain } from "@prisma/client";

export interface ParsedCsvDocument {
  headers: string[];
  rows: Record<string, string>[];
}

/**
 * Strict RFC-4180 CSV parser handling UTF-8 BOM, quoted fields, embedded commas,
 * escaped quotes (""), and CRLF/LF newlines without external dependencies.
 */
export function parseCsvText(rawInput: string): ParsedCsvDocument {
  const input = rawInput.replace(/^\uFEFF/, "");
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        matrix.push(row);
      }
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        matrix.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      matrix.push(row);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = matrix[0]!.map((h, idx) => h || `column_${idx + 1}`);
  const rows = matrix.slice(1).map((cells) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cells[idx] ?? "";
    });
    return rec;
  });

  return { headers, rows };
}

const ALIASES: Record<string, string[]> = {
  externalTransactionId: [
    "transaction_id",
    "id",
    "payment_id",
    "balance_transaction_id",
    "tx_id",
    "reference",
  ],
  externalPayoutRef: ["payout_id", "settlement_id", "transfer_id", "utr", "batch_id"],
  amount: ["amount", "gross", "gross_amount", "total", "credit"],
  fee: ["fee", "fees", "processing_fee", "provider_fee"],
  tax: ["tax", "gst", "vat"],
  net: ["net", "net_amount", "settled_amount"],
  currency: ["currency", "curr", "iso_currency"],
  status: ["status", "state", "payment_status"],
  method: ["method", "payment_method", "type", "channel"],
  provider: ["provider", "gateway", "source"],
  date: ["date", "created", "created_at", "transaction_date", "settled_at", "arrival_date"],
  customerEmail: ["email", "customer_email", "client_email"],
  vendor: ["vendor", "merchant", "payee", "supplier"],
  category: ["category", "expense_category"],
  description: ["description", "notes", "memo", "narration"],
  bankReference: ["bank_reference", "utr", "reference_number", "bank_ref"],
};

export function suggestColumnMapping(
  headers: string[],
  domain: ImportDomain
): Record<string, string> {
  const lowerMap = new Map<string, string>();
  for (const h of headers) {
    lowerMap.set(h.toLowerCase().replace(/[\s-]+/g, "_"), h);
  }

  const pick = (canonical: string): string | undefined => {
    const candidates = ALIASES[canonical] || [];
    for (const alias of candidates) {
      const match = lowerMap.get(alias);
      if (match) return match;
    }
    return undefined;
  };

  const mapping: Record<string, string> = {};
  const fieldsByDomain: Record<ImportDomain, string[]> = {
    TRANSACTIONS: [
      "externalTransactionId",
      "externalPayoutRef",
      "amount",
      "fee",
      "tax",
      "currency",
      "status",
      "method",
      "provider",
      "date",
      "customerEmail",
    ],
    REFUNDS: [
      "externalTransactionId",
      "externalPayoutRef",
      "amount",
      "currency",
      "status",
      "provider",
      "date",
    ],
    SETTLEMENTS: [
      "externalPayoutRef",
      "amount",
      "fee",
      "tax",
      "net",
      "currency",
      "status",
      "provider",
      "date",
    ],
    PAYOUTS: [
      "externalPayoutRef",
      "amount",
      "fee",
      "tax",
      "net",
      "currency",
      "status",
      "provider",
      "date",
    ],
    BANK_STATEMENTS: ["bankReference", "externalPayoutRef", "amount", "currency", "date", "description"],
    EXPENSES: ["vendor", "category", "amount", "tax", "currency", "date", "method", "description"],
  };

  for (const field of fieldsByDomain[domain]) {
    const found = pick(field);
    if (found) mapping[field] = found;
  }

  return mapping;
}
