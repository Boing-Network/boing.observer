import { test, expect } from "@playwright/test";
import { installMinimalRpcMocks } from "./fixtures/rpc-mock";

/** Deterministic testnet faucet account; see `src/lib/testnet-constants.ts`. */
const TESTNET_FAUCET_ACCOUNT_HEX =
  "1e1a11f9eb8612aee66bdf0286dbb29ca662cadf7d76e384ac19449d62433615";

test.describe("Explorer account & transaction flows", () => {
  test("invalid transaction id shows validation error", async ({ page }) => {
    await page.goto("/tx/not-valid-hex");
    await expect(
      page.getByRole("main").getByRole("alert").filter({ hasText: /Invalid transaction id/i }),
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
    await expect(page.getByRole("main").getByRole("alert").filter({ hasText: /Invalid address/i })).toBeVisible();
  });

  test("invalid address shows validation error on asset route", async ({ page }) => {
    await page.goto("/asset/0xdeadbeef");
    await expect(page.getByRole("main").getByRole("alert").filter({ hasText: /Invalid address/i })).toBeVisible();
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

  test("search validates invalid .boing names and surfaces 429 instead of misrouting 64-hex queries", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installMinimalRpcMocks(page);
    await page.goto("/");

    const input = page.getByRole("main").getByTestId("explorer-search-input");
    await expect(input).toBeVisible();
    // Polling widgets can also show a 429. Assert the alert beside the search form.
    const searchAlert = page.getByRole("main").locator('form[role="search"] + [role="alert"]');
    await input.fill("ab.boing");
    await input.press("Enter");
    await expect(
      searchAlert.filter({ hasText: /Names are 3-32 characters/i }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");

    await page.route("**/api/rpc**", async (route) => {
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "3" },
        contentType: "application/json",
        body: JSON.stringify({ error: "Rate limited", code: -32016 }),
      });
    });

    await input.fill("a".repeat(64));
    await input.press("Enter");
    await expect(
      searchAlert.filter({ hasText: /rate-limited|Too many requests|Try again/i }),
    ).toBeVisible({ timeout: 10_000 });
    expect(new URL(page.url()).pathname).toBe("/");
  });

  test("qa reviewer panel renders connect and install CTAs cleanly", async ({ page }) => {
    await installMinimalRpcMocks(page, {
      boing_qaPoolConfig: () => ({
        max_pending_items: 20,
        max_pending_per_deployer: 2,
        review_window_secs: 604800,
        quorum_fraction: 0.5,
        allow_threshold_fraction: 0.66,
        reject_threshold_fraction: 0.34,
        default_on_expiry: "reject",
        dev_open_voting: true,
        public_membership: true,
        administrator_count: 3,
        accepts_new_pending: true,
        pending_count: 0,
      }),
      boing_qaPoolList: () => ({ items: [] }),
    });

    await page.goto("/qa");
    await expect(page.getByRole("button", { name: /Connect with boing\.express web wallet/i })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("link", { name: /Install Boing Express/i })).toBeVisible();
  });

  test("home shows live chain_native totals and /qa reflects live reward_per_counted_vote config", async ({ page }) => {
    await installMinimalRpcMocks(page, {
      boing_chainHeight: () => 5,
      boing_getNetworkInfo: () => ({
        head_height: 5,
        native_currency: { symbol: "BOING", decimals: 18, base_units_from_height: 1050 },
        chain_native: {
          account_count: 42,
          total_balance: "1000",
          total_stake: "250",
          total_native_held: "1250",
          as_of_height: 5,
        },
        rpc: { not_available_note: "Circulating schedule is external to live ledger totals." },
        end_user: {},
      }),
      boing_qaPoolConfig: () => ({
        max_pending_items: 20,
        max_pending_per_deployer: 2,
        review_window_secs: 604800,
        review_window_blocks: 302400,
        quorum_fraction: 0.5,
        allow_threshold_fraction: 0.66,
        reject_threshold_fraction: 0.34,
        default_on_expiry: "reject",
        dev_open_voting: true,
        public_membership: true,
        administrator_count: 3,
        accepts_new_pending: true,
        pending_count: 0,
        reward_per_counted_vote: "2500000000000000000",
        min_voter_stake: "10000000000000000000",
        min_quorum_votes: 5,
        pay_abstain: false,
        source: "governance",
      }),
      boing_qaPoolList: () => ({ items: [] }),
    });

    await page.goto("/");
    await expect(page.getByText(/Circulating schedule is external/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("42 (at #5)", { exact: true })).toBeVisible();

    await page.goto("/qa");
    await expect(page.getByText("2.5 BOING", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/earn 2\.5 BOING per counted vote/i).first()).toBeVisible();
    await expect(page.getByText(/Abstain votes do not pay rewards/i).first()).toBeVisible();
  });
});
