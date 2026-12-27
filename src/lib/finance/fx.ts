import {
  convertMinorAmount,
  type CurrencyConversionResult,
} from "@nyx/financial-core";

export type FxSource =
  | "identity"
  | "frankfurter_ecb"
  | "static_reference_fallback";

export interface FxRatesSnapshot {
  baseCurrency: string;
  /**
   * Maps SOURCE currency -> micro-units of BASE currency per 1 major unit of SOURCE currency.
   * Example when baseCurrency = "USD" and 1 USD = 84 INR:
   *   ratesToBaseMicros["INR"] = Math.round((1 / 84) * 1_000_000) = 11_905.
   * So convertMinorAmount({ fromCurrency: "INR", toCurrency: "USD", fxRateMicros: 11_905, ... })
   * accurately converts INR minor units into USD minor units.
   */
  ratesToBaseMicros: Record<string, number>;
  fetchedAt: string;
  source: FxSource;
}

/**
 * Fallback cross-rates expressed as USD value per 1 major unit of each currency, in micros.
 * Used strictly as an offline / network-timeout fallback when Frankfurter ECB is unreachable.
 */
const STATIC_USD_PER_UNIT_MICROS: Record<string, number> = {
  USD: 1_000_000,
  EUR: 1_085_000,
  GBP: 1_270_000,
  INR: 11_850,
  CAD: 715_000,
  AUD: 650_000,
  SGD: 745_000,
  AED: 272_294,
  JPY: 6_550,
  KWD: 3_255_000,
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const fxCache = new Map<string, { expiresAt: number; snapshot: FxRatesSnapshot }>();

function buildFallbackSnapshot(baseCurrency: string): FxRatesSnapshot {
  const base = baseCurrency.trim().toUpperCase() || "USD";
  const baseUsdMicros = STATIC_USD_PER_UNIT_MICROS[base] ?? 1_000_000;
  const ratesToBaseMicros: Record<string, number> = { [base]: 1_000_000 };

  for (const [curr, currUsdMicros] of Object.entries(STATIC_USD_PER_UNIT_MICROS)) {
    if (curr === base) continue;
    const rateMicros = Math.max(1, Math.round((currUsdMicros / baseUsdMicros) * 1_000_000));
    ratesToBaseMicros[curr] = rateMicros;
  }

  return {
    baseCurrency: base,
    ratesToBaseMicros,
    fetchedAt: new Date().toISOString(),
    source: "static_reference_fallback",
  };
}

export function clearFxCacheForTesting() {
  fxCache.clear();
}

export async function getFxRatesToBase(
  baseCurrency: string,
  options?: {
    fetchImpl?: typeof fetch;
    bypassCache?: boolean;
    timeoutMs?: number;
  }
): Promise<FxRatesSnapshot> {
  const base = baseCurrency.trim().toUpperCase() || "USD";
  const now = Date.now();

  if (!options?.bypassCache) {
    const cached = fxCache.get(base);
    if (cached && cached.expiresAt > now) {
      return cached.snapshot;
    }
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? 3000);

  try {
    // Frankfurter returns official European Central Bank reference rates with no API key required
    const res = await fetchFn(
      `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(base)}`,
      {
        method: "GET",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      }
    );

    if (!res.ok) {
      throw new Error(`FX HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      base?: string;
      date?: string;
      rates?: Record<string, number>;
    };

    if (!payload?.rates || typeof payload.rates !== "object") {
      throw new Error("Malformed FX payload");
    }

    // Start from fallback map so currencies not published by ECB (e.g. AED, KWD) still have safe cross-rates
    const fallback = buildFallbackSnapshot(base);
    const ratesToBaseMicros: Record<string, number> = {
      ...fallback.ratesToBaseMicros,
      [base]: 1_000_000,
    };

    for (const [quoteCurrency, quotePerBase] of Object.entries(payload.rates)) {
      if (typeof quotePerBase === "number" && Number.isFinite(quotePerBase) && quotePerBase > 0) {
        const upper = quoteCurrency.trim().toUpperCase();
        // Frankfurter gives `1 BASE = quotePerBase QUOTE`, so `1 QUOTE = (1 / quotePerBase) BASE`
        ratesToBaseMicros[upper] = Math.max(1, Math.round((1 / quotePerBase) * 1_000_000));
      }
    }

    const snapshot: FxRatesSnapshot = {
      baseCurrency: base,
      ratesToBaseMicros,
      fetchedAt: payload.date
        ? new Date(`${payload.date}T16:00:00Z`).toISOString()
        : new Date().toISOString(),
      source: "frankfurter_ecb",
    };

    if (!options?.bypassCache) {
      fxCache.set(base, { expiresAt: now + CACHE_TTL_MS, snapshot });
    }
    return snapshot;
  } catch {
    const fallback = buildFallbackSnapshot(base);
    if (!options?.bypassCache) {
      // Cache fallback briefly (15 min) so repeated requests don't stall if upstream is down
      fxCache.set(base, { expiresAt: now + 15 * 60 * 1000, snapshot: fallback });
    }
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}

export function convertToBaseCurrency(
  amountMinor: number,
  fromCurrency: string,
  snapshot: FxRatesSnapshot
): CurrencyConversionResult {
  const from = fromCurrency.trim().toUpperCase() || snapshot.baseCurrency;
  const to = snapshot.baseCurrency;

  if (from === to) {
    return convertMinorAmount({
      amountMinor,
      fromCurrency: from,
      toCurrency: to,
      fxRateMicros: 1_000_000,
      fxTimestamp: snapshot.fetchedAt,
      fxSource: "identity",
    });
  }

  const rateMicros = snapshot.ratesToBaseMicros[from];
  if (!rateMicros || !Number.isSafeInteger(rateMicros) || rateMicros <= 0) {
    throw new Error(`Missing FX rate from ${from} to ${to}.`);
  }

  return convertMinorAmount({
    amountMinor,
    fromCurrency: from,
    toCurrency: to,
    fxRateMicros: rateMicros,
    fxTimestamp: snapshot.fetchedAt,
    fxSource: snapshot.source,
  });
}
