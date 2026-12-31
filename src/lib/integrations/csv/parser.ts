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
    "paypal_transaction_id",
    "square_payment_id",
    "transferwise_id",
    "wise_transaction_id",
    "order_id",
    "sub_order_id",
    "merchant_order_id",
    "chq./ref.no.",
    "chq_ref_no",
  ],
  externalPayoutRef: [
    "utr",
    "utr_number",
    "settlement_utr",
    "payout_id",
    "settlement_id",
    "settlement_batch_id",
    "crn_/_remittance_id",
    "awb_/_waybill",
    "approval_code_/_rrn",
    "transfer_id",
    "batch_id",
    "deposit_id",
    "batch_number",
    "reference_id",
  ],
  amount: [
    "amount",
    "gross",
    "gross_amount",
    "cod_amount",
    "cod_collected",
    "order_value",
    "total",
    "total_collected",
    "credit",
    "deposit_amt.",
    "deposit_amount",
    "deposit_amt",
    "withdrawal_amt.",
    "debit",
  ],
  fee: [
    "fee",
    "fees",
    "commission",
    "marketplace_commission",
    "freight_&_cod_charges",
    "shipping_fee",
    "mdr_fee",
    "processing_fee",
    "provider_fee",
    "payment_processing_fee",
    "paypal_fee",
    "total_fees",
  ],
  tax: ["tax", "gst", "gst_on_mdr", "vat", "tcs_tds", "sales_tax", "gst_amount", "vat_amount"],
  net: [
    "net",
    "net_amount",
    "net_payable",
    "payable_amount",
    "net_settlement",
    "settled_amount",
    "net_total",
  ],
  currency: ["currency", "curr", "iso_currency", "currency_code", "source_currency"],
  status: ["status", "state", "payment_status", "transaction_status"],
  method: [
    "method",
    "payment_method",
    "payment_mode",
    "card_/_upi",
    "type",
    "channel",
    "card_brand",
    "source_type",
  ],
  provider: ["provider", "gateway", "source", "processor"],
  date: [
    "date",
    "created",
    "created_at",
    "transaction_date",
    "remittance_date",
    "settled_at",
    "arrival_date",
    "value_dt",
    "value_date",
    "posting_date",
    "timestamp",
    "datetime",
  ],
  customerEmail: ["email", "customer_email", "client_email", "from_email_address", "payer_email"],
  vendor: ["vendor", "merchant", "payee", "supplier", "merchant_name", "name"],
  category: ["category", "expense_category", "account_category"],
  description: [
    "description",
    "notes",
    "memo",
    "narration",
    "particulars",
    "transaction_remarks",
    "item_title",
  ],
  bankReference: [
    "bank_reference",
    "utr",
    "reference_number",
    "bank_ref",
    "chq_ref_number",
    "tran_id",
    "imobile_ref",
  ],
};

export interface CsvPresetTemplate {
  id: string;
  label: string;
  domain: ImportDomain;
  region: string;
  sampleHeaders: string[];
  notes: string;
}

export const CSV_PRESET_TEMPLATES: CsvPresetTemplate[] = [
  {
    id: "paypal_activity",
    label: "PayPal Activity Export",
    domain: "TRANSACTIONS",
    region: "Global",
    sampleHeaders: [
      "Date",
      "Name",
      "Type",
      "Status",
      "Currency",
      "Gross",
      "Fee",
      "Net",
      "From Email Address",
      "Transaction ID",
    ],
    notes: "Standard PayPal Business Activity CSV report.",
  },
  {
    id: "square_transactions",
    label: "Square Transactions CSV",
    domain: "TRANSACTIONS",
    region: "US / UK / CA / AU",
    sampleHeaders: [
      "Date",
      "Gross Amount",
      "Fees",
      "Net Total",
      "Currency",
      "Payment ID",
      "Customer Email",
      "Description",
    ],
    notes: "Square Dashboard -> Transactions export.",
  },
  {
    id: "wise_statement",
    label: "Wise Business Statement",
    domain: "BANK_STATEMENTS",
    region: "Global",
    sampleHeaders: [
      "TransferWise ID",
      "Date",
      "Amount",
      "Currency",
      "Description",
      "Payment Reference",
      "Total fees",
    ],
    notes: "Wise multi-currency account statement export.",
  },
  {
    id: "hdfc_icici_bank",
    label: "Indian Bank Statement (HDFC / ICICI)",
    domain: "BANK_STATEMENTS",
    region: "India",
    sampleHeaders: [
      "Date",
      "Narration",
      "Chq Ref Number",
      "Value Date",
      "Deposit Amount",
      "Withdrawal Amt",
    ],
    notes: "Maps UTR/Cheque reference and deposit amounts for settlement verification.",
  },
  {
    id: "us_mercury_chase",
    label: "US Business Checking (Mercury / Chase)",
    domain: "BANK_STATEMENTS",
    region: "United States",
    sampleHeaders: ["Posting Date", "Description", "Amount", "Bank Reference", "Currency"],
    notes: "Standard US business bank CSV export.",
  },
  {
    id: "shopify_payouts",
    label: "Shopify Payouts & Transactions",
    domain: "TRANSACTIONS",
    region: "Global",
    sampleHeaders: [
      "Transaction Date",
      "Order",
      "Payment Method",
      "Currency",
      "Amount",
      "Fee",
      "Net",
      "Payout ID",
    ],
    notes: "Shopify Admin -> Finances -> Payouts -> Export transactions.",
  },
  {
    id: "nykaa_fashion_settlement",
    label: "Nykaa Fashion Marketplace Settlement",
    domain: "SETTLEMENTS",
    region: "India",
    sampleHeaders: [
      "Settlement Date",
      "Sub Order ID",
      "Order Value",
      "Commission",
      "GST",
      "Net Payable",
      "UTR Number",
      "Currency",
    ],
    notes: "Maps Nykaa Seller Panel settlement sheets, commission, and UTR payout references.",
  },
  {
    id: "pernias_aza_couture",
    label: "Pernia's Pop-Up / Aza Marketplace",
    domain: "SETTLEMENTS",
    region: "India / Global",
    sampleHeaders: [
      "Date",
      "Order ID",
      "Gross Amount",
      "Marketplace Commission",
      "Tax",
      "Net Payable",
      "UTR",
      "Currency",
    ],
    notes: "Luxury multi-designer boutique partner payout statement.",
  },
  {
    id: "shiprocket_cod_remittance",
    label: "Shiprocket COD Remittance",
    domain: "SETTLEMENTS",
    region: "India D2C",
    sampleHeaders: [
      "Remittance Date",
      "CRN / Remittance ID",
      "Order ID",
      "COD Amount",
      "Freight & COD Charges",
      "Payable Amount",
      "UTR Number",
      "Currency",
    ],
    notes: "Reconciles D2C courier COD collections, freight deductions, and bank UTR remittances.",
  },
  {
    id: "delhivery_cod_settlement",
    label: "Delhivery / BlueDart COD Payout",
    domain: "SETTLEMENTS",
    region: "India D2C",
    sampleHeaders: [
      "Date",
      "AWB / Waybill",
      "Order ID",
      "COD Collected",
      "Shipping Fee",
      "Net Settlement",
      "UTR",
      "Currency",
    ],
    notes: "Waybill-level COD settlement and shipping deduction reconciliation.",
  },
  {
    id: "pine_labs_pos",
    label: "Pine Labs / Offline Store POS Batch",
    domain: "TRANSACTIONS",
    region: "India Retail Stores",
    sampleHeaders: [
      "Transaction Date",
      "Approval Code / RRN",
      "Card / UPI",
      "Gross Amount",
      "MDR Fee",
      "GST on MDR",
      "Net Amount",
      "Settlement Batch ID",
      "Currency",
    ],
    notes: "Offline boutique & mall POS card/UPI batch reconciliation.",
  },
  {
    id: "shopify_pos_paytm",
    label: "Paytm POS / Retail Terminal",
    domain: "TRANSACTIONS",
    region: "India Retail Stores",
    sampleHeaders: [
      "Date",
      "Merchant Order ID",
      "Transaction ID",
      "Payment Mode",
      "Gross Amount",
      "Fee",
      "Tax",
      "Settled Amount",
      "UTR",
      "Currency",
    ],
    notes: "In-store retail QR & EDC terminal settlement CSV.",
  },
];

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
