import { describe, expect, it } from 'vitest';
import {
  LoginAttemptLimiter,
  RateLimitedError,
} from '../src/auth/rate-limit.js';

describe('LoginAttemptLimiter', () => {
  it('evicts the oldest key at capacity so high-cardinality traffic cannot deny new logins', () => {
    const limiter = new LoginAttemptLimiter({
      maxAttempts: 2,
      windowMilliseconds: 60_000,
      maxTrackedKeys: 2,
    });
    const target = '192.0.2.1:target';

    limiter.consume(target);
    limiter.consume(target);
    expect(() => limiter.consume(target)).toThrow(RateLimitedError);

    limiter.consume('198.51.100.1:attacker-0');
    expect(() => limiter.consume('198.51.100.1:new-user')).not.toThrow();
    expect(limiter.trackedKeyCount()).toBe(2);
    expect(() => limiter.consume(target)).not.toThrow();
  });
});
