export interface CurrencyMetadata {
  code: string;
  name: string;
  symbol: string;
  decimals: 0 | 2 | 3;
  defaultLocale: string;
}

export const SUPPORTED_CURRENCIES: Record<string, CurrencyMetadata> = {
  USD: { code: "USD", name: "US Dollar", symbol: "$", decimals: 2, defaultLocale: "en-US" },
  EUR: { code: "EUR", name: "Euro", symbol: "€", decimals: 2, defaultLocale: "en-IE" },
  GBP: { code: "GBP", name: "British Pound", symbol: "£", decimals: 2, defaultLocale: "en-GB" },
  INR: { code: "INR", name: "Indian Rupee", symbol: "₹", decimals: 2, defaultLocale: "en-IN" },
  CAD: { code: "CAD", name: "Canadian Dollar", symbol: "CA$", decimals: 2, defaultLocale: "en-CA" },
  AUD: { code: "AUD", name: "Australian Dollar", symbol: "A$", decimals: 2, defaultLocale: "en-AU" },
  SGD: { code: "SGD", name: "Singapore Dollar", symbol: "S$", decimals: 2, defaultLocale: "en-SG" },
  AED: { code: "AED", name: "UAE Dirham", symbol: "AED ", decimals: 2, defaultLocale: "en-AE" },
  JPY: { code: "JPY", name: "Japanese Yen", symbol: "¥", decimals: 0, defaultLocale: "ja-JP" },
  KRW: { code: "KRW", name: "South Korean Won", symbol: "₩", decimals: 0, defaultLocale: "ko-KR" },
  CHF: { code: "CHF", name: "Swiss Franc", symbol: "CHF ", decimals: 2, defaultLocale: "de-CH" },
  HKD: { code: "HKD", name: "Hong Kong Dollar", symbol: "HK$", decimals: 2, defaultLocale: "en-HK" },
  NZD: { code: "NZD", name: "New Zealand Dollar", symbol: "NZ$", decimals: 2, defaultLocale: "en-NZ" },
  KWD: { code: "KWD", name: "Kuwaiti Dinar", symbol: "KWD ", decimals: 3, defaultLocale: "en-KW" },
  BHD: { code: "BHD", name: "Bahraini Dinar", symbol: "BHD ", decimals: 3, defaultLocale: "en-BH" },
};

export interface CountryMarketPreset {
  code: string;
  name: string;
  defaultCurrency: string;
  defaultTimezone: string;
  defaultLocale: string;
  taxIdLabel: string;
  recommendedProviders: string[];
}

export const COUNTRY_MARKET_PRESETS: CountryMarketPreset[] = [
  {
    code: "US",
    name: "United States",
    defaultCurrency: "USD",
    defaultTimezone: "America/New_York",
    defaultLocale: "en-US",
    taxIdLabel: "EIN",
    recommendedProviders: ["stripe", "csv"],
  },
  {
    code: "GB",
    name: "United Kingdom",
    defaultCurrency: "GBP",
    defaultTimezone: "Europe/London",
    defaultLocale: "en-GB",
    taxIdLabel: "VAT / CRN",
    recommendedProviders: ["stripe", "csv"],
  },
  {
    code: "IN",
    name: "India",
    defaultCurrency: "INR",
    defaultTimezone: "Asia/Kolkata",
    defaultLocale: "en-IN",
    taxIdLabel: "GSTIN",
    recommendedProviders: ["razorpay", "stripe", "csv"],
  },
  {
    code: "CA",
    name: "Canada",
    defaultCurrency: "CAD",
    defaultTimezone: "America/Toronto",
    defaultLocale: "en-CA",
    taxIdLabel: "BN / GST",
    recommendedProviders: ["stripe", "csv"],
  },
  {
    code: "AU",
    name: "Australia",
    defaultCurrency: "AUD",
    defaultTimezone: "Australia/Sydney",
    defaultLocale: "en-AU",
    taxIdLabel: "ABN",
    recommendedProviders: ["stripe", "csv"],
  },
  {
    code: "EU",
    name: "European Union",
    defaultCurrency: "EUR",
    defaultTimezone: "Europe/Berlin",
    defaultLocale: "en-IE",
    taxIdLabel: "EU VAT ID",
    recommendedProviders: ["stripe", "csv"],
  },
  {
    code: "SG",
    name: "Singapore",
    defaultCurrency: "SGD",
    defaultTimezone: "Asia/Singapore",
    defaultLocale: "en-SG",
    taxIdLabel: "UEN",
    recommendedProviders: ["stripe", "razorpay", "csv"],
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    defaultCurrency: "AED",
    defaultTimezone: "Asia/Dubai",
    defaultLocale: "en-AE",
    taxIdLabel: "TRN",
    recommendedProviders: ["stripe", "csv"],
  },
];

export interface TaxRegimePreset {
  countryCode: string;
  taxName: string;
  defaultRateBps: number;
  standardRatesBps: number[];
  notes: string;
}

export const TAX_REGIME_PRESETS: Record<string, TaxRegimePreset> = {
  US: {
    countryCode: "US",
    taxName: "Sales Tax",
    defaultRateBps: 825,
    standardRatesBps: [0, 600, 725, 825, 888],
    notes: "State and local sales tax rates vary by nexus; verify destination rate.",
  },
  GB: {
    countryCode: "GB",
    taxName: "VAT",
    defaultRateBps: 2000,
    standardRatesBps: [0, 500, 2000],
    notes: "UK standard VAT rate 20%, reduced 5%, zero-rated 0%.",
  },
  IN: {
    countryCode: "IN",
    taxName: "GST",
    defaultRateBps: 1800,
    standardRatesBps: [0, 500, 1200, 1800, 2800],
    notes: "India GST slabs (0%, 5%, 12%, 18%, 28%). Services commonly use 18%.",
  },
  CA: {
    countryCode: "CA",
    taxName: "GST / HST",
    defaultRateBps: 500,
    standardRatesBps: [500, 1300, 1500],
    notes: "Federal GST 5%; harmonized HST applies in participating provinces.",
  },
  AU: {
    countryCode: "AU",
    taxName: "GST",
    defaultRateBps: 1000,
    standardRatesBps: [0, 1000],
    notes: "Australian standard Goods and Services Tax rate is 10%.",
  },
  EU: {
    countryCode: "EU",
    taxName: "VAT",
    defaultRateBps: 1900,
    standardRatesBps: [0, 700, 1900, 2000, 2100],
    notes: "Standard EU VAT varies by member state (typically 17%–27%).",
  },
  SG: {
    countryCode: "SG",
    taxName: "GST",
    defaultRateBps: 900,
    standardRatesBps: [0, 900],
    notes: "Singapore standard GST rate is 9%.",
  },
  AE: {
    countryCode: "AE",
    taxName: "VAT",
    defaultRateBps: 500,
    standardRatesBps: [0, 500],
    notes: "UAE standard VAT rate is 5%.",
  },
};

export function getTaxRegimeForCountry(countryCode: string): TaxRegimePreset {
  const upper = countryCode.trim().toUpperCase();
  return (
    TAX_REGIME_PRESETS[upper] ?? {
      countryCode: upper || "US",
      taxName: "Tax",
      defaultRateBps: 0,
      standardRatesBps: [0],
      notes: "Custom regional tax regime.",
    }
  );
}

export function getCurrencyMetadata(currency: string): CurrencyMetadata {
  const upper = currency.trim().toUpperCase();
  return (
    SUPPORTED_CURRENCIES[upper] ?? {
      code: upper || "USD",
      name: upper || "Currency",
      symbol: `${upper || "USD"} `,
      decimals: 2,
      defaultLocale: "en-US",
    }
  );
}

export function getCurrencyDecimals(currency: string): 0 | 2 | 3 {
  return getCurrencyMetadata(currency).decimals;
}

/**
 * Formats integer minor units cleanly according to ISO-4217 currency precision.
 * Uses pure integer division/modulo for fractional digits to avoid float drift.
 */
export function formatMoney(
  amountMinor: number,
  currency: string = "USD",
  options?: { locale?: string; showCode?: boolean }
): string {
  const meta = getCurrencyMetadata(currency);
  const decimals = meta.decimals;
  const factor = 10 ** decimals;
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(amountMinor));

  if (decimals === 0) {
    const formattedWhole = abs.toLocaleString(options?.locale || meta.defaultLocale);
    const base = `${sign}${meta.symbol}${formattedWhole}`;
    return options?.showCode ? `${base} ${meta.code}` : base;
  }

  const whole = Math.floor(abs / factor);
  const frac = abs % factor;
  const formattedWhole = whole.toLocaleString(options?.locale || meta.defaultLocale);
  const fracStr = String(frac).padStart(decimals, "0");
  const base = `${sign}${meta.symbol}${formattedWhole}.${fracStr}`;
  return options?.showCode ? `${base} ${meta.code}` : base;
}

/**
 * Compact international currency display (B / M / K) without float accumulation issues.
 */
export function formatCompactMoney(amountMinor: number, currency: string = "USD"): string {
  const meta = getCurrencyMetadata(currency);
  const factor = 10 ** meta.decimals;
  const major = amountMinor / factor;
  const absMajor = Math.abs(major);
  const sign = major < 0 ? "-" : "";

  if (absMajor >= 1_000_000_000) {
    return `${sign}${meta.symbol}${(absMajor / 1_000_000_000).toFixed(2)}B`;
  }
  if (absMajor >= 1_000_000) {
    return `${sign}${meta.symbol}${(absMajor / 1_000_000).toFixed(2)}M`;
  }
  if (absMajor >= 10_000) {
    return `${sign}${meta.symbol}${(absMajor / 1_000).toFixed(1)}K`;
  }
  return formatMoney(amountMinor, meta.code);
}

/**
 * Converts a major decimal string ("19.99", "1500") strictly into integer minor units
 * using the currency's decimal precision (0, 2, or 3). Throws on invalid or non-positive values.
 */
export function parseMajorToMinor(
  value: string,
  currency: string = "USD",
  options?: { allowZero?: boolean }
): number {
  const decimals = getCurrencyDecimals(currency);
  const cleaned = value.trim().replace(/,/g, "");
  const pattern =
    decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);

  if (!pattern.test(cleaned)) {
    throw new Error(
      decimals === 0
        ? `Invalid whole-number amount for ${currency.toUpperCase()}.`
        : `Invalid monetary amount for ${currency.toUpperCase()} (max ${decimals} decimals).`
    );
  }

  const [wholePart, fracPart = ""] = cleaned.split(".");
  const factor = 10 ** decimals;
  const minor =
    decimals === 0
      ? Number(wholePart)
      : Number(wholePart) * factor + Number(fracPart.padEnd(decimals, "0"));

  if (!Number.isSafeInteger(minor) || (options?.allowZero ? minor < 0 : minor <= 0)) {
    throw new Error(
      options?.allowZero
        ? "Amount cannot be negative."
        : "Amount must be greater than zero."
    );
  }

  return minor;
}

/**
 * Deterministic basis-point calculation (100 bps = 1%) using BigInt half-up rounding.
 */
export function calculateBpsMinor(amountMinor: number, bps: number): number {
  if (!Number.isSafeInteger(amountMinor) || !Number.isSafeInteger(bps)) {
    throw new Error("Basis-point calculation requires integer inputs.");
  }
  if (amountMinor === 0 || bps === 0) return 0;
  const sign = amountMinor < 0 ? -1n : 1n;
  const absAmount = BigInt(Math.abs(amountMinor));
  const absBps = BigInt(Math.abs(bps));
  const product = absAmount * absBps + 5000n;
  const result = Number(sign * (product / 10000n));
  if (!Number.isSafeInteger(result)) {
    throw new Error("Monetary calculation exceeded safe integer range.");
  }
  return result;
}

export interface CurrencyConversionInput {
  amountMinor: number;
  fromCurrency: string;
  toCurrency: string;
  /** Exchange rate scaled by 1,000,000 (e.g., 1.250000 = 1_250_000) */
  fxRateMicros: number;
  fxTimestamp: string;
  fxSource: string;
}

export interface CurrencyConversionResult {
  originalAmountMinor: number;
  originalCurrency: string;
  convertedAmountMinor: number;
  targetCurrency: string;
  fxRateMicros: number;
  fxTimestamp: string;
  fxSource: string;
}

/**
 * Converts minor units from source currency to target currency using integer micro-rate arithmetic
 * and preserves full conversion provenance metadata.
 */
export function convertMinorAmount(input: CurrencyConversionInput): CurrencyConversionResult {
  const fromMeta = getCurrencyMetadata(input.fromCurrency);
  const toMeta = getCurrencyMetadata(input.toCurrency);

  if (fromMeta.code === toMeta.code) {
    return {
      originalAmountMinor: input.amountMinor,
      originalCurrency: fromMeta.code,
      convertedAmountMinor: input.amountMinor,
      targetCurrency: toMeta.code,
      fxRateMicros: 1_000_000,
      fxTimestamp: input.fxTimestamp,
      fxSource: input.fxSource,
    };
  }

  if (!Number.isSafeInteger(input.fxRateMicros) || input.fxRateMicros <= 0) {
    throw new Error("fxRateMicros must be a positive integer.");
  }

  const fromScale = BigInt(10 ** fromMeta.decimals);
  const toScale = BigInt(10 ** toMeta.decimals);
  const denominator = fromScale * 1_000_000n;
  const sign = input.amountMinor < 0 ? -1n : 1n;
  const numerator =
    BigInt(Math.abs(input.amountMinor)) * BigInt(input.fxRateMicros) * toScale +
    denominator / 2n;
  const converted = Number(sign * (numerator / denominator));

  if (!Number.isSafeInteger(converted)) {
    throw new Error("Converted monetary value exceeded safe integer range.");
  }

  return {
    originalAmountMinor: input.amountMinor,
    originalCurrency: fromMeta.code,
    convertedAmountMinor: converted,
    targetCurrency: toMeta.code,
    fxRateMicros: input.fxRateMicros,
    fxTimestamp: input.fxTimestamp,
    fxSource: input.fxSource,
  };
}

export function formatDateInTimezone(
  dateInput: Date | string | number,
  timezone: string = "UTC",
  locale: string = "en-US"
): string {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone || "UTC",
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(d);
  }
}
