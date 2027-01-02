import { expect, test } from "@playwright/test";

test.describe("NYX Finance Browser E2E Smoke Suite", () => {
  test("public pages and login OAuth UI render cleanly without runtime errors", async ({ page }) => {
    const errors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => errors.push(`${page.url()} :: ${err.message}`));
    page.on("response", (res) => {
      if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
    });

    for (const path of [
      "/",
      "/features",
      "/providers",
      "/pricing",
      "/products",
      "/developers",
      "/docs",
      "/about",
      "/contact",
      "/privacy",
      "/terms",
      "/security",
      "/portal",
      "/forgot-password",
      "/manifest.webmanifest",
    ]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.locator("body")).not.toBeEmpty();
    }

    await page.goto("/login");
    await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();

    expect(errors).toEqual([]);
    expect(server500s).toEqual([]);
  });

  test("full signup -> all 31 dashboard routes zero-error crawl -> workspace lifecycle", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    const server500s: string[] = [];
    page.on("pageerror", (err) => errors.push(`${page.url()} :: ${err.message}`));
    page.on("response", (res) => {
      if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
    });

    const uniqueEmail = `e2e-${Date.now()}@nyx.test`;
    await page.addInitScript(() => window.localStorage.setItem("nyx_cookie_consent", "essential"));
    await page.goto("/signup");
    await page.getByLabel(/full name/i).fill("E2E Browser Owner");
    await page.getByLabel(/work email/i).fill(uniqueEmail);
    await page.getByLabel(/password/i).fill("E2EBrowserPass123!");
    await page.getByLabel(/organization \/ business name/i).fill("E2E Global Inc");
    const demoBox = page.locator('input[type="checkbox"]');
    if ((await demoBox.count()) > 0 && (await demoBox.isChecked())) {
      await demoBox.uncheck();
    }

    await page.getByRole("button", { name: /^create account$/i }).click();
    await page.waitForURL(/\/dashboard\/(overview|onboarding)/, { timeout: 20_000 });

    // Crawl every single dashboard route in Chrome and ensure zero crashes / 500s
    const dashboardRoutes = [
      "/dashboard/overview",
      "/dashboard/onboarding",
      "/dashboard/qr-codes",
      "/dashboard/payment-links",
      "/dashboard/checkout",
      "/dashboard/invoices",
      "/dashboard/bridal-orders",
      "/dashboard/campus-fees",
      "/dashboard/payments",
      "/dashboard/transactions",
      "/dashboard/orders",
      "/dashboard/refunds",
      "/dashboard/disputes",
      "/dashboard/payouts",
      "/dashboard/settlements",
      "/dashboard/reconciliation",
      "/dashboard/customers",
      "/dashboard/products",
      "/dashboard/subscriptions",
      "/dashboard/expenses",
      "/dashboard/analytics",
      "/dashboard/analytics/revenue",
      "/dashboard/analytics/cash-flow",
      "/dashboard/analytics/profitability",
      "/dashboard/reports",
      "/dashboard/integrations",
      "/dashboard/developers",
      "/dashboard/api-keys",
      "/dashboard/webhooks",
      "/dashboard/team",
      "/dashboard/billing",
      "/dashboard/notifications",
      "/dashboard/settings",
    ];

    for (const route of dashboardRoutes) {
      const res = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(res?.status(), `Unexpected status on ${route}`).toBeLessThan(500);
      await expect(page.locator("body")).not.toBeEmpty();
    }

    // Verify key Phase 9D-9F interactive elements
    await page.goto("/dashboard/overview");
    await expect(page.getByText(/verify your email address/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Quick-Start Your/i)).toBeVisible({ timeout: 10_000 });

    await page.goto("/dashboard/integrations");
    await expect(page.getByText(/Direct Receiving Bank & Real UPI Setup/i)).toBeVisible();
    await expect(page.getByText(/Shopify D2C Storefront Sync/i)).toBeVisible();
    await expect(page.getByText(/Official WhatsApp Business Cloud API/i)).toBeVisible();
    await expect(page.getByText(/Live Bank Feed \/ Account Aggregator Webhook/i)).toBeVisible();
    await expect(page.getByText(/Razorpay Route Marketplace Splits/i)).toBeVisible();
    await expect(page.getByText(/Stripe Connect Marketplace Splits/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /connect with stripe/i })).toBeVisible();
    await expect(page.getByText(/Auto-Mapped Provider & Bank Presets/i)).toBeVisible();
    await page.getByRole("button", { name: /PayPal Activity Export/i }).click();
    await expect(page.getByRole("button", { name: /Sample Header CSV/i })).toBeVisible();

    await page.goto("/dashboard/bridal-orders");
    await expect(page.getByText(/Bridal & Bespoke Couture Orders/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /New Couture Order/i })).toBeVisible();

    await page.goto("/dashboard/campus-fees");
    await expect(page.getByText(/Campus & Batch Fee Collection/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Auto-Remind & Late Fees/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Roll Out Student Fees/i })).toBeVisible();

    await page.goto("/dashboard/reconciliation");
    await expect(page.getByRole("button", { name: /Match Bank UTRs/i })).toBeVisible();

    await page.goto("/dashboard/reports");
    await expect(page.getByText("QuickBooks Online Import")).toBeVisible();
    await expect(page.getByText("Xero Bank Statement Export")).toBeVisible();
    await expect(page.getByText("Zoho Books Ledger Export")).toBeVisible();
    await expect(page.getByText("Tally Prime Voucher Export")).toBeVisible();

    await page.goto("/dashboard/settings");
    // Settings renders a skeleton until /api/organizations/switch resolves; CI cold starts can exceed the 5s default.
    await expect(page.getByText(/Whitelabel Portal, Custom Domain & Branded Email/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Active Mobile & Device Sessions/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: /Android APK/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Full Data Export \(JSON\)/i)).toBeVisible({ timeout: 15_000 });

    const slugText = await page.getByText(/^Slug:/).textContent();
    const slug = slugText?.replace(/^Slug:\s*/i, "").trim() || "";
    expect(slug.length).toBeGreaterThan(2);

    await page.getByRole("button", { name: /^Delete Workspace$/i }).click();
    await page.getByPlaceholder(slug).fill(slug);
    const deleteResPromise = page.waitForResponse(
      (res) => res.url().includes("/api/organizations") && res.request().method() === "DELETE"
    );
    await page.getByRole("button", { name: /^Confirm Permanent Delete$/i }).click();
    const deleteRes = await deleteResPromise;
    expect(deleteRes.status()).toBe(200);
    await page.waitForURL(/\/dashboard\/(overview|onboarding)/, {
      waitUntil: "commit",
      timeout: 15_000,
    });
    await expect(page.getByText(/No Active Workspace/i)).toBeVisible({ timeout: 10_000 });

    expect(errors).toEqual([]);
    expect(server500s).toEqual([]);
  });
});
