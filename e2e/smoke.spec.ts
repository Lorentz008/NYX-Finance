import { expect, test } from "@playwright/test";

test.describe("NYX Finance Browser E2E Smoke Suite", () => {
  test("public pages and login OAuth UI render cleanly without runtime errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`${page.url()} :: ${err.message}`));

    for (const path of ["/", "/pricing", "/contact", "/privacy", "/terms"]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.locator("body")).not.toBeEmpty();
    }

    await page.goto("/login");
    await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("full signup -> dashboard overview -> CSV presets -> accounting reports -> settings lifecycle", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    const uniqueEmail = `e2e-${Date.now()}@nyx.test`;
    await page.goto("/signup");
    await page.getByLabel(/full name/i).fill("E2E Browser Owner");
    await page.getByLabel(/work email/i).fill(uniqueEmail);
    await page.getByLabel(/password/i).fill("E2EBrowserPass123!");
    await page.getByLabel(/organization \/ business name/i).fill("E2E Global Inc");

    await page.getByRole("button", { name: /^create account$/i }).click();
    await page.waitForURL(/\/dashboard\/(overview|onboarding)/, { timeout: 20_000 });

    // Email verification reminder banner should show for unverified newly registered user
    await page.goto("/dashboard/overview");
    await expect(page.getByText(/verify your email address/i)).toBeVisible({ timeout: 10_000 });

    // Integrations page shows CSV presets and Stripe OAuth button
    await page.goto("/dashboard/integrations");
    await expect(page.getByRole("button", { name: /connect with stripe/i })).toBeVisible();
    await expect(page.getByText(/Auto-Mapped Provider & Bank Presets/i)).toBeVisible();
    await page.getByRole("button", { name: /PayPal Activity Export/i }).click();
    await expect(page.getByRole("button", { name: /Sample Header CSV/i })).toBeVisible();

    // Reports page shows accounting export profiles
    await page.goto("/dashboard/reports");
    await expect(page.getByText("QuickBooks Online Import")).toBeVisible();
    await expect(page.getByText("Xero Bank Statement Export")).toBeVisible();
    await expect(page.getByText("Zoho Books Ledger Export")).toBeVisible();
    await expect(page.getByText("Tally Prime Voucher Export")).toBeVisible();

    // Settings page shows Active Mobile Sessions, GDPR Data Export, and Workspace Deletion
    await page.goto("/dashboard/settings");
    await expect(page.getByText(/Active Mobile & Device Sessions/i)).toBeVisible();
    await expect(page.getByText(/Full Data Export \(JSON\)/i)).toBeVisible();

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

    expect(errors).toEqual([]);
  });
});
