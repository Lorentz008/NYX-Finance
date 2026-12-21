export interface DeepLinkTarget {
  pathname: string;
  params?: Record<string, string>;
}

const PATH_MAPPING: Array<{ prefix: string; target: string }> = [
  { prefix: "/dashboard/payments", target: "/(tabs)/payments" },
  { prefix: "/dashboard/transactions", target: "/(tabs)/payments" },
  { prefix: "/dashboard/qr-codes", target: "/(tabs)/collect" },
  { prefix: "/dashboard/payment-links", target: "/(tabs)/collect" },
  { prefix: "/dashboard/checkout", target: "/(tabs)/collect" },
  { prefix: "/dashboard/reconciliation", target: "/(tabs)/finance" },
  { prefix: "/dashboard/settlements", target: "/(tabs)/finance" },
  { prefix: "/dashboard/expenses", target: "/(tabs)/finance" },
  { prefix: "/dashboard/invoices", target: "/invoices" },
  { prefix: "/dashboard/customers", target: "/customers" },
  { prefix: "/dashboard/notifications", target: "/notifications" },
  { prefix: "/dashboard/onboarding", target: "/onboarding" },
  { prefix: "/dashboard/overview", target: "/(tabs)" },
  { prefix: "/dashboard", target: "/(tabs)" },
];

/**
 * Normalizes both NYX Web relative links (`/dashboard/invoices`) and native URLs
 * (`nyxfinance://invoices`, `https://app.nyx.finance/dashboard/payments/123`)
 * into valid Expo Router targets without passing untrusted host URLs.
 */
export function resolveMobileDeepLink(rawUrl?: string | null): DeepLinkTarget {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { pathname: "/(tabs)" };
  }

  let normalizedPath = rawUrl.trim();
  if (!normalizedPath) return { pathname: "/(tabs)" };

  if (normalizedPath.startsWith("nyxfinance://")) {
    normalizedPath = `/${normalizedPath.slice("nyxfinance://".length).replace(/^\/+/, "")}`;
  } else if (/^https?:\/\//i.test(normalizedPath)) {
    try {
      const parsed = new URL(normalizedPath);
      normalizedPath = parsed.pathname || "/";
    } catch {
      return { pathname: "/(tabs)" };
    }
  }

  const [rawCleanPath, queryString] = normalizedPath.split("?");
  const cleanPath = rawCleanPath || "/";
  const params: Record<string, string> = {};
  if (queryString) {
    const searchParams = new URLSearchParams(queryString);
    searchParams.forEach((value, key) => {
      if (value) params[key] = value;
    });
  }

  for (const rule of PATH_MAPPING) {
    if (cleanPath === rule.prefix || cleanPath.startsWith(`${rule.prefix}/`)) {
      return Object.keys(params).length > 0
        ? { pathname: rule.target, params }
        : { pathname: rule.target };
    }
  }

  if (cleanPath === "/invoices" || cleanPath.startsWith("/invoices/")) {
    return { pathname: "/invoices", params: Object.keys(params).length > 0 ? params : undefined };
  }
  if (cleanPath === "/customers" || cleanPath.startsWith("/customers/")) {
    return { pathname: "/customers", params: Object.keys(params).length > 0 ? params : undefined };
  }
  if (cleanPath === "/notifications") {
    return { pathname: "/notifications" };
  }
  if (cleanPath === "/onboarding") {
    return { pathname: "/onboarding" };
  }
  if (cleanPath === "/collect") {
    return { pathname: "/(tabs)/collect" };
  }
  if (cleanPath === "/payments") {
    return { pathname: "/(tabs)/payments" };
  }
  if (cleanPath === "/finance") {
    return { pathname: "/(tabs)/finance" };
  }

  return { pathname: "/(tabs)" };
}
