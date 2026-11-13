import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'apps/api/test/**/*.test.ts',
      'packages/contracts/test/**/*.test.ts',
      'packages/mcp-server/test/**/*.test.ts',
    ],
    environment: 'node',
    clearMocks: true,
    // Real SQLite files on the shared Pi runner (ADR-26) can exceed the 5 s
    // default under I/O load; a hung test still fails well before the job timeout.
    testTimeout: 20_000,
  },
});
