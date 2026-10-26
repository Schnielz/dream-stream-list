import argon2 from 'argon2';

export const ARGON2ID_PARAMETERS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

export const DEFAULT_MAX_CONCURRENT_PASSWORD_HASHES = 2;

export interface PasswordHasher {
  hash(password: string): Promise<string>;
}

export interface CreatePasswordHasherOptions {
  readonly maxConcurrent?: number;
  readonly hash?: (password: string) => Promise<string>;
}

export function createPasswordHasher(
  options: CreatePasswordHasherOptions = {},
): PasswordHasher {
  const maxConcurrent =
    options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_PASSWORD_HASHES;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new RangeError('maxConcurrent must be a positive integer');
  }

  const limiter = new AsyncLimiter(maxConcurrent);
  const hash = options.hash ?? hashPassword;
  return { hash: (password) => limiter.run(() => hash(password)) };
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2ID_PARAMETERS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  return argon2.verify(passwordHash, password);
}

class AsyncLimiter {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(operation: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await operation();
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  private release(): void {
    const waiter = this.waiters.shift();
    if (waiter !== undefined) {
      waiter();
      return;
    }
    this.active -= 1;
  }
}
