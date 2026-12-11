import { defineConfig, devices } from "@playwright/test";

/**
 * e2e on the exported web build, against the real API (AUTH_MODE=dev) and a seeded PostgreSQL.
 * Build the web app first: pnpm --filter @padelcoach/app build:web (with EXPO_PUBLIC_AUTH_MODE=dev).
 */
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://padel:padel@localhost:5432/padelcoach_e2e";

export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:8081",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL ?? "chrome" } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel: process.env.PW_CHANNEL ?? "chrome" } },
  ],
  webServer: [
    {
      command: `pnpm --filter @padelcoach/api exec tsx scripts/migrate.ts --reset && pnpm --filter @padelcoach/api exec tsx scripts/seed.ts && pnpm --filter @padelcoach/api exec tsx src/server.ts`,
      url: "http://localhost:8787/health",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL,
        AUTH_MODE: "dev",
        NODE_ENV: "test",
        SUPABASE_JWT_SECRET: "e2e-secret",
        TOKEN_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        CALENDAR_PROVIDER: "fake",
      },
    },
    {
      command: "node serve-web.mjs ../app/dist 8081",
      url: "http://localhost:8081",
      reuseExistingServer: false,
    },
  ],
});
