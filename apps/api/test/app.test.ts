import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';

void (() => {
  // @ts-expect-error An app with an implemented registration contract needs storage.
  buildApp();
});

describe('bootstrap health', () => {
  it('serves the public contract through real Fastify injection', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'dream-stream-app-'));
    const app = buildApp({
      storage: openStorage({ databasePath: join(directory, 'stream.sqlite') }),
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/health' });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.json<unknown>()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
