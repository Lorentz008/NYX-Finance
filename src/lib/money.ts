import {
  SUPPORTED_CURRENCIES,
  COUNTRY_MARKET_PRESETS,
  TAX_REGIME_PRESETS,
  getCurrencyMetadata,
  getCurrencyDecimals,
  getTaxRegimeForCountry,
  formatMoney,
  formatCompactMoney,
  parseMajorToMinor,
  calculateBpsMinor,
  convertMinorAmount,
  formatDateInTimezone,
} from "@nyx/financial-core";

export {
  SUPPORTED_CURRENCIES,
  COUNTRY_MARKET_PRESETS,
  TAX_REGIME_PRESETS,
  getCurrencyMetadata,
  getCurrencyDecimals,
  getTaxRegimeForCountry,
  formatMoney,
  formatCompactMoney,
  parseMajorToMinor,
  calculateBpsMinor,
  convertMinorAmount,
  formatDateInTimezone,
};

export type SupportedCurrency = keyof typeof SUPPORTED_CURRENCIES;

export const CURRENCY_SYMBOLS: Record<string, string> = Object.fromEntries(
  Object.values(SUPPORTED_CURRENCIES).map((c) => [c.code, c.symbol])
);

/**
 * Legacy sandbox fee estimator preserved for MockPaymentProvider TEST simulations.
 * Live provider transactions use exact provider-reported fee and tax amounts.
 */
export function calculatePlatformFeeMinor(amountMinor: number, method: string): number {
  const m = method.toUpperCase();
  if (m === "UPI") return 0;
  if (m === "CARD_DEBIT") return calculateBpsMinor(amountMinor, 90);
  if (m === "NETBANKING") return calculateBpsMinor(amountMinor, 150);
  if (m === "WALLET") return calculateBpsMinor(amountMinor, 180);
  if (m === "INTERNATIONAL") return calculateBpsMinor(amountMinor, 300);
  return calculateBpsMinor(amountMinor, 200);
}

/**
 * Configurable tax calculation in basis points (defaults to 0 unless explicitly configured).
 * Legacy sandbox helper preserves 1800 bps (18%) when called with 1 argument for backwards-compatible TEST simulations.
 */
export function calculateTaxMinor(feeMinor: number, taxRateBps: number = 1800): number {
  return calculateBpsMinor(feeMinor, taxRateBps);
}
