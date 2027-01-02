import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:3100",
    channel: "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    // Dev server: dev mode uses the local in-memory rate limiter, and NEXT_E2E=1 relaxes CSP for HMR.
    command: "pnpm exec next dev -p 3100 -H 127.0.0.1",
    url: "http://127.0.0.1:3100/",
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      NEXTAUTH_URL: "http://127.0.0.1:3100",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
      NEXT_E2E: "1",
    },
  },
});
