import { calculateBpsMinor } from "@nyx/financial-core";

export interface InvoiceLineInput {
  productId?: string | null;
  description: string;
  quantityMilli: number; // 1000 = 1.000 unit
  unitPriceMinor: number;
  discountMinor?: number;
  taxRateBps?: number;
}

export interface ComputedInvoiceLine extends InvoiceLineInput {
  discountMinor: number;
  taxRateBps: number;
  taxableMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
}

export interface ComputedInvoiceTotals {
  items: ComputedInvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export function computeInvoiceTotals(
  rawItems: InvoiceLineInput[],
  invoiceDiscountMinor: number = 0
): ComputedInvoiceTotals {
  if (rawItems.length === 0) {
    throw new Error("Invoice must contain at least one line item.");
  }
  if (!Number.isSafeInteger(invoiceDiscountMinor) || invoiceDiscountMinor < 0) {
    throw new Error("Invoice discount must be a non-negative integer.");
  }

  let subtotalMinor = 0;
  let taxMinor = 0;

  const items: ComputedInvoiceLine[] = rawItems.map((item) => {
    if (!Number.isSafeInteger(item.quantityMilli) || item.quantityMilli <= 0) {
      throw new Error("Line item quantity must be positive.");
    }
    if (!Number.isSafeInteger(item.unitPriceMinor) || item.unitPriceMinor < 0) {
      throw new Error("Line item unit price must be a non-negative integer.");
    }
    const discountMinor = item.discountMinor ?? 0;
    const taxRateBps = item.taxRateBps ?? 0;
    if (discountMinor < 0 || taxRateBps < 0) {
      throw new Error("Discounts and tax rates cannot be negative.");
    }

    // Exact BigInt quantity (milli-units) * unitPriceMinor / 1000 half-up
    const rawLineBig =
      (BigInt(item.quantityMilli) * BigInt(item.unitPriceMinor) + 500n) / 1000n;
    const rawLine = Number(rawLineBig);
    if (!Number.isSafeInteger(rawLine)) {
      throw new Error("Line item total exceeded safe integer range.");
    }

    const taxableMinor = Math.max(0, rawLine - discountMinor);
    const itemTaxMinor = calculateBpsMinor(taxableMinor, taxRateBps);
    const lineTotalMinor = taxableMinor + itemTaxMinor;

    subtotalMinor += taxableMinor;
    taxMinor += itemTaxMinor;

    return {
      ...item,
      discountMinor,
      taxRateBps,
      taxableMinor,
      taxMinor: itemTaxMinor,
      lineTotalMinor,
    };
  });

  const totalMinor = Math.max(0, subtotalMinor - invoiceDiscountMinor + taxMinor);
  return {
    items,
    subtotalMinor,
    discountMinor: invoiceDiscountMinor,
    taxMinor,
    totalMinor,
  };
}
