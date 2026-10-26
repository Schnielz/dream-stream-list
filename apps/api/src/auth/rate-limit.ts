export interface LoginAttemptClock {
  now(): Date;
}

export interface LoginAttemptLimiterOptions {
  readonly maxAttempts: number;
  readonly windowMilliseconds: number;
  readonly maxTrackedKeys?: number;
  readonly clock?: LoginAttemptClock;
}

export class RateLimitedError extends Error {
  constructor() {
    super('Too many requests.');
    this.name = 'RateLimitedError';
  }
}

export class LoginAttemptLimiter {
  private readonly attempts = new Map<string, number[]>();
  private readonly clock: LoginAttemptClock;
  private readonly maxTrackedKeys: number;

  constructor(private readonly options: LoginAttemptLimiterOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
    this.maxTrackedKeys = options.maxTrackedKeys ?? 1_000;
  }

  consume(key: string): void {
    const now = this.clock.now().getTime();
    const cutoff = now - this.options.windowMilliseconds;
    this.removeExpiredAttempts(cutoff);
    const current = (this.attempts.get(key) ?? []).filter(
      (attempt) => attempt > cutoff,
    );
    if (current.length >= this.options.maxAttempts) {
      this.attempts.set(key, current);
      throw new RateLimitedError();
    }
    if (!this.attempts.has(key)) {
      this.evictOldestKeyAtCapacity();
    }
    current.push(now);
    this.attempts.set(key, current);
  }

  trackedKeyCount(): number {
    return this.attempts.size;
  }

  private evictOldestKeyAtCapacity(): void {
    if (this.attempts.size < this.maxTrackedKeys) {
      return;
    }
    const oldestKey = this.attempts.keys().next().value;
    if (oldestKey !== undefined) {
      this.attempts.delete(oldestKey);
    }
  }

  private removeExpiredAttempts(cutoff: number): void {
    for (const [key, attempts] of this.attempts) {
      const current = attempts.filter((attempt) => attempt > cutoff);
      if (current.length === 0) {
        this.attempts.delete(key);
      } else if (current.length !== attempts.length) {
        this.attempts.set(key, current);
      }
    }
  }
}
