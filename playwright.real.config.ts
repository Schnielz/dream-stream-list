import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-real',
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'https://127.0.0.1:4174',
    ignoreHTTPSErrors: true,
    browserName: 'chromium',
    launchOptions: {
      executablePath:
        process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'] ??
        '/usr/bin/chromium',
    },
  },
  webServer: {
    command: 'node e2e-real/server.mjs',
    url: 'https://127.0.0.1:4174',
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 15_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
