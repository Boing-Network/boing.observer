import { expect, test } from "@playwright/test";
import { mockRpcMethods } from "./fixtures/rpc-mock";

const MS = "39907b3a3d18f446d43ce69140ecd1d6cdd7e0125fed524846dbc197233d345d";
const A = "11".repeat(32);
const B = "22".repeat(32);
const C = "33".repeat(32);

test.describe("native multisig account view", () => {
  test("shows owners, threshold and proposals for a multisig account", async ({ page }) => {
    await mockRpcMethods(page, {
      boing_getMultisig: () => ({
        as_of_height: 230_000,
        active_from_height: 0,
        multisig: {
          account: `0x${MS}`,
          threshold: 2,
          owners: [`0x${A}`, `0x${B}`],
          epoch: 1,
          balance: "250000000000000000000",
          balance_boing: "250",
          proposal_count: 2,
          scanned_from_id: 1,
          proposals: [
            {
              id: 2,
              status: "open",
              action: { type: "transfer", to: `0x${C}`, amount: "5000000000000000000", amount_boing: "5" },
              approvals: 1,
              approved_by: [`0x${A}`],
              expires_at: 4_000_000_000,
              epoch: 1,
            },
            {
              id: 1,
              status: "executed",
              action: { type: "set_owners", owners: [`0x${A}`, `0x${B}`], threshold: 2 },
              approvals: 2,
              approved_by: [`0x${A}`, `0x${B}`],
              expires_at: 1_700_000_000,
              epoch: 1,
            },
          ],
        },
      }),
    });
    await page.goto(`/account/${MS}?network=testnet`);
    const panel = page.getByTestId("account-multisig");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("account-multisig-threshold")).toHaveText("2 of 2");
    await expect(page.getByTestId("account-multisig-owners").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("account-multisig-proposal")).toHaveCount(2);
    await expect(panel).toContainText("Open");
    await expect(panel).toContainText("Executed");
    const shot = process.env.MULTISIG_SCREENSHOT;
    if (shot) await panel.screenshot({ path: shot });
  });

  test("stays hidden for an ordinary account", async ({ page }) => {
    await mockRpcMethods(page, {
      boing_getMultisig: () => ({ as_of_height: 1, active_from_height: null, multisig: null }),
    });
    await page.goto(`/account/${A}?network=testnet`);
    await expect(page.getByRole("heading", { name: "Transaction history" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("account-multisig")).toHaveCount(0);
  });
});
