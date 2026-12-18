import { defineConfig } from '@playwright/test';

const port = process.env['DREAM_STREAM_E2E_PORT'] ?? '4174';
const origin = `https://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e-real',
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: origin,
    ignoreHTTPSErrors: true,
    browserName: 'chromium',
    // #352 (ADR-39 §5): German default so existing suites stay unchanged.
    locale: 'de-DE',
    // Same app behaviour as before ADR-24; the shell is covered in e2e/offline.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath:
        process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'] ??
        '/usr/bin/chromium',
    },
  },
  webServer: {
    command: 'node e2e-real/server.mjs',
    url: origin,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 15_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
