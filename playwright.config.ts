import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const temporaryDirectory =
  process.env['TMPDIR'] ?? fileURLToPath(new URL('./.t', import.meta.url));
mkdirSync(temporaryDirectory, { recursive: true });
process.env['TMPDIR'] = temporaryDirectory;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  // CI: two workers on the hosted runner (2 vCPUs, 8 GiB for this private
  // repository, measured in #312): about 1.3–2.4 min faster than one. More
  // workers only share the same two CPUs. Files run in parallel, tests within
  // a file in order. Locally one worker: sandbox tenants share CPU, memory
  // and port 4173.
  workers: process.env['CI'] ? 2 : 1,
  // One CI retry for the UI-only suite; Playwright reports such passes as
  // "flaky" (#130, #134). Real-server E2E keeps retries at 0.
  retries: process.env['CI'] ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    // #352 (ADR-39 §5): German default so existing suites stay unchanged.
    locale: 'de-DE',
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
