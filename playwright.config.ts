import { defineConfig } from '@playwright/test';

/** Browser tests against a running server (CI starts one on :4600 with a fresh database). */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_URL ?? 'http://localhost:4600',
    ...(process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : {}),
  },
  reporter: [['list']],
});
