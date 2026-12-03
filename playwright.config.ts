import fs from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
const CONTAINER_HEADLESS_SHELL = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const fallbackExecutablePath =
  !fs.existsSync(chromium.executablePath()) && fs.existsSync(CONTAINER_HEADLESS_SHELL)
    ? CONTAINER_HEADLESS_SHELL
    : undefined;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    ...(fallbackExecutablePath ? { launchOptions: { executablePath: fallbackExecutablePath } } : {}),
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run start",
    url: baseURL,
    env: { ...process.env, PORT: "3000" },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
