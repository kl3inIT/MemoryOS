import { defineConfig, devices } from "@playwright/test";

/**
 * The citation-locating benchmark against a running MemoryOS (tests/citation-bench/METHOD.md). It signs in with a
 * Keycloak session the caller provides as a storage state, and runs one question at a time.
 */
export default defineConfig({
  testDir: "./tests/citation-bench",
  testMatch: ["*.bench.ts", "*.test.ts"],
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 0,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    locale: "vi-VN",
    storageState: process.env.MEMORYOS_BENCH_STATE,
    launchOptions: process.env.MEMORYOS_BENCH_CHROMIUM
      ? { executablePath: process.env.MEMORYOS_BENCH_CHROMIUM }
      : {},
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
