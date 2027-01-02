import type { NextConfig } from "next";

// NOTE: 'unsafe-inline' for script/style is required for Next.js inline bootstrap scripts and Tailwind;
// tighten to nonces if/when middleware-based nonce injection is added.
// E2E-only: next dev needs 'unsafe-eval' for HMR; never set outside Playwright.
const e2e = process.env.NEXT_E2E === "1";
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${e2e ? " 'unsafe-eval'" : ""} https://checkout.razorpay.com https://js.stripe.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.razorpay.com https://*.stripe.com https://*.paypal.com https://api.resend.com https://api.frankfurter.dev",
  "frame-src https://checkout.razorpay.com https://js.stripe.com https://hooks.stripe.com https://*.razorpay.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const securityHeaders = [
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  poweredByHeader: false,
  transpilePackages: [
    "@nyx/shared-types",
    "@nyx/financial-core",
    "@nyx/validation",
    "@nyx/api-client",
  ],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
