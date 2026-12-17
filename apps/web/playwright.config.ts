import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const MAC_CHROME =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const useSystemChrome =
  process.env.PLAYWRIGHT_USE_BUNDLED_CHROMIUM !== 'true' &&
  existsSync(MAC_CHROME);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:3110',
    trace: 'retain-on-failure',
    ...(useSystemChrome ? { channel: 'chrome' } : {}),
  },
  webServer: {
    command: 'pnpm exec next start -p 3110 -H 127.0.0.1',
    url: 'http://127.0.0.1:3110/api/healthz',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      API_INTERNAL_URL: 'http://127.0.0.1:59999',
    },
  },
});
