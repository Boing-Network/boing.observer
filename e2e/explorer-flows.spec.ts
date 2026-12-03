import { test, expect } from "@playwright/test";
import { installMinimalRpcMocks } from "./fixtures/rpc-mock";

/** Deterministic testnet faucet account; see `src/lib/testnet-constants.ts`. */
const TESTNET_FAUCET_ACCOUNT_HEX =
  "1e1a11f9eb8612aee66bdf0286dbb29ca662cadf7d76e384ac19449d62433615";

test.describe("Explorer account & transaction flows", () => {
  test("invalid transaction id shows validation error", async ({ page }) => {
    await page.goto("/tx/not-valid-hex");
    await expect(
      page.locator('[role="alert"]').filter({ hasText: /Invalid transaction id/i }),
    ).toBeVisible();
  });

  test("well-formed unknown transaction id shows no receipt", async ({ page }) => {
    await installMinimalRpcMocks(page);
    const unknown64 = "f".repeat(64);
    await page.goto(`/tx/${unknown64}`);
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText(/No receipt for this id/i)).toBeVisible();
  });

  test("invalid address shows validation error on account route", async ({ page }) => {
    await page.goto("/account/0xdeadbeef");
    await expect(page.locator('[role="alert"]').filter({ hasText: /Invalid address/i })).toBeVisible();
  });

  test("invalid address shows validation error on asset route", async ({ page }) => {
    await page.goto("/asset/0xdeadbeef");
    await expect(page.locator('[role="alert"]').filter({ hasText: /Invalid address/i })).toBeVisible();
  });

  test("testnet faucet account page loads contract hints section", async ({ page }) => {
    await installMinimalRpcMocks(page);
    await page.goto(`/account/${TESTNET_FAUCET_ACCOUNT_HEX}`);
    await expect(page.getByRole("heading", { name: /^Account$/i })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Contract & network hints/i })).toBeVisible();
    await expect(page.getByText(/Technical details/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Transaction history/i })).toBeVisible();
  });

  test("asset page loads same on-chain view for a valid address", async ({ page }) => {
    await installMinimalRpcMocks(page);
    await page.goto(`/asset/${TESTNET_FAUCET_ACCOUNT_HEX}`);
    await expect(page.getByRole("heading", { name: /^Asset$/i })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Contract & network hints/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Token transactions/i })).toBeVisible();
  });

  test("account page handles plain-text Cloudflare 1101 from /api/items without crashing", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await installMinimalRpcMocks(page);
    await page.route("**/api/items**", async (route) => {
      await route.fulfill({
        status: 502,
        contentType: "text/plain",
        body: "error code: 1101 ",
      });
    });
    await page.goto(`/account/${TESTNET_FAUCET_ACCOUNT_HEX}`);
    await expect(page.getByRole("heading", { name: /^Account$/i })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  });

  test("account page stays quiet on /api/items 503 unconfigured response", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await installMinimalRpcMocks(page);
    await page.route("**/api/items**", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ configured: false, items: [], error: "NFT indexer is not configured for testnet." }),
      });
    });
    await page.goto(`/account/${TESTNET_FAUCET_ACCOUNT_HEX}`);
    await expect(page.getByRole("heading", { name: /^Account$/i })).toBeVisible();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText(/NFT indexer is not configured/i)).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("mobile and desktop viewports have no horizontal document overflow on core routes", async ({ page }) => {
    await installMinimalRpcMocks(page, {
      boing_qaPoolConfig: () => ({
        max_pending_items: 20,
        max_pending_per_deployer: 2,
        review_window_secs: 604800,
        quorum_fraction: 0.5,
        allow_threshold_fraction: 0.66,
        reject_threshold_fraction: 0.34,
        default_on_expiry: "reject",
        dev_open_voting: false,
        public_membership: false,
        administrator_count: 3,
        accepts_new_pending: true,
        pending_count: 0,
      }),
      boing_qaPoolList: () => ({ items: [] }),
      boing_getQaRegistry: () => ({
        max_bytecode_size: 32768,
        blocklist: [],
        scam_patterns: [],
        always_review_categories: [],
        content_blocklist: [],
      }),
    });

    for (const vp of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      for (const path of ["/", "/qa", `/account/${TESTNET_FAUCET_ACCOUNT_HEX}`]) {
        await page.goto(path);
        await expect(page.locator("#main-content")).toBeVisible();
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `overflow on ${path} at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      }
    }
  });
});

