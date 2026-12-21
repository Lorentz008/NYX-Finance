import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://nyxfinance.app").replace(
    /\/+$/,
    ""
  );

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/features",
          "/providers",
          "/pricing",
          "/products",
          "/developers",
          "/docs",
          "/security",
          "/privacy",
          "/terms",
          "/about",
          "/contact",
        ],
        disallow: ["/dashboard/", "/api/", "/pay/"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
