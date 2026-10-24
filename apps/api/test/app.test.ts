import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('bootstrap health', () => {
  it('serves the public contract through real Fastify injection', async () => {
    const app = buildApp();
    try {
      const response = await app.inject({ method: 'GET', url: '/health' });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.json<unknown>()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });
});
