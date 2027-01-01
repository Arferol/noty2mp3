import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test",
  timeout: 30000,
  forbidOnly: !!process.env.CI,
  use: { baseURL: "http://127.0.0.1:47400", launchOptions: process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {} },
  webServer: { command: "node tools/web.mjs && node test/server.mjs", url: "http://127.0.0.1:47400/", reuseExistingServer: false },
});
