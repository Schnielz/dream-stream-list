import { describe, expect, it } from 'vitest';
import { createHealthResponse } from '@dream-stream/contracts';

describe('contracts public export', () => {
  it('creates an isolated health response with no application data', () => {
    const first = createHealthResponse();
    expect(first).toEqual({ status: 'ok' });
    expect(createHealthResponse()).not.toBe(first);
  });
});
