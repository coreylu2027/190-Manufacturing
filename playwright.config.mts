import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:3190";

export default defineConfig({
  testDir: "./e2e/tests",
  outputDir: "./e2e/.output/results",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { outputFolder: "e2e/.output/report", open: "never" }]] : "list",
  use: { baseURL, actionTimeout: 10_000, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "setup", testMatch: "season.setup.mts" },
    { name: "shop", testMatch: ["access.spec.mts", "shop.spec.mts"], dependencies: ["setup"], use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone", testMatch: "phone.spec.mts", dependencies: ["setup"], use: devices["Pixel 7"] },
    // Hides one robot and shows it again while other tests are not adding parts to it.
    { name: "robots", testMatch: "robots.spec.mts", dependencies: ["shop", "phone"], use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    // A staged sync alerts every administrator with a dialog, and load tests
    // compete for the write lock, so both wait until the other tests are done.
    { name: "sync", testMatch: "sync.spec.mts", dependencies: ["robots"], use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "load", testMatch: "load.spec.mts", dependencies: ["sync"], use: devices["Desktop Chrome"] },
  ],
  webServer: { command: "node --experimental-strip-types e2e/serve.mts", url: `${baseURL}/login`, timeout: 300_000, reuseExistingServer: !process.env.CI },
});
