import type { MetadataRoute } from "next";

const PUBLIC_PATHS = [
  "/",
  "/features",
  "/providers",
  "/pricing",
  "/products",
  "/products/payment-gateway",
  "/products/payment-links",
  "/products/subscriptions",
  "/products/payouts",
  "/products/marketplace",
  "/developers",
  "/docs",
  "/security",
  "/privacy",
  "/terms",
  "/about",
  "/contact",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://nyxfinance.app").replace(
    /\/+$/,
    ""
  );
  const now = new Date();

  return PUBLIC_PATHS.map((path) => ({
    url: `${baseUrl}${path}`,
    lastModified: now,
    changeFrequency: path === "/" || path === "/pricing" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path === "/pricing" || path === "/features" ? 0.9 : 0.7,
  }));
}
