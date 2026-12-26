import { defineConfig } from '@playwright/test';

const port = process.env.PORT ?? '4190';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: 2,
  // A local app that answers in milliseconds: short waits keep the fault check short.
  timeout: 6_000,
  expect: { timeout: 1_500 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    actionTimeout: 2_000,
    viewport: { width: 1000, height: 560 },
    screenshot: process.env.SHOTS ? 'on' : 'off',
  },
  webServer: { command: 'node shop/server.mjs', url: `http://127.0.0.1:${port}`, reuseExistingServer: true },
});
