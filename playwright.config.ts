import { mkdirSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const temporaryDirectory =
  process.env['TMPDIR'] ?? fileURLToPath(new URL('./.t', import.meta.url));
mkdirSync(temporaryDirectory, { recursive: true });
process.env['TMPDIR'] = temporaryDirectory;

// TEMP (#312 measurement, remove before merge): runner size in the CI log.
if (process.env['CI'])
  console.log(
    `runner: ${availableParallelism()} cpus, ${Math.round(totalmem() / 2 ** 30)} GiB`,
  );

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  // CI: two workers on the 4-vCPU hosted runner (Chromium and the static
  // server share it); files run in parallel, tests within a file in order.
  // Locally one worker: sandbox tenants share CPU, memory and port 4173.
  workers: process.env['CI'] ? 2 : 1,
  // One CI retry for the UI-only suite; Playwright reports such passes as
  // "flaky" (#130, #134). Real-server E2E keeps retries at 0.
  retries: process.env['CI'] ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    // The production build registers a service worker (ADR-24). Requests it
    // forwards would bypass page.route mocks; only the offline spec allows it.
    serviceWorkers: 'block',
    // CI only: a trace of the retry run, uploaded when the check fails.
    trace: process.env['CI'] ? 'on-first-retry' : 'off',
    launchOptions: {
      executablePath:
        process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'] ??
        '/usr/bin/chromium',
    },
  },
  webServer: {
    command:
      'python3 -m http.server 4173 --bind 127.0.0.1 --directory apps/web/dist/web/browser',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 15_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
