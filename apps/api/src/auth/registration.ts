import { randomUUID } from 'node:crypto';
import type {
  RegisterRequest,
  RegisterResponse,
} from '@dream-stream/contracts';
import { Storage, UsernameAlreadyRegisteredError } from '../storage/index.js';
import { createPasswordHasher, type PasswordHasher } from './password.js';

export class RegistrationConflictError extends Error {
  constructor() {
    super('Username is already registered.');
    this.name = 'RegistrationConflictError';
  }
}

export interface RegistrationService {
  register(input: RegisterRequest): Promise<RegisterResponse>;
}

export interface RegistrationIdGenerator {
  createUserId(): string;
  createStreamId(): string;
}

export interface RegistrationClock {
  now(): Date;
}

export interface CreateRegistrationServiceOptions {
  readonly passwordHasher?: PasswordHasher;
  readonly ids?: RegistrationIdGenerator;
  readonly clock?: RegistrationClock;
}

export function createRegistrationService(
  storage: Storage,
  options: CreateRegistrationServiceOptions = {},
): RegistrationService {
  const passwordHasher = options.passwordHasher ?? createPasswordHasher();
  const ids = options.ids ?? defaultIds;
  const clock = options.clock ?? systemClock;

  return {
    async register(input) {
      const passwordHash = await passwordHasher.hash(input.password);
      try {
        const created = storage.createUserWithStandardStream({
          userId: ids.createUserId(),
          username: input.username,
          usernameNormalized: normalizeUsername(input.username),
          passwordHash,
          streamId: ids.createStreamId(),
          createdAt: clock.now().toISOString(),
        });
        return {
          accountId: created.userId,
          defaultStreamId: created.streamId,
          authenticationGeneration: '1',
        };
      } catch (error: unknown) {
        if (error instanceof UsernameAlreadyRegisteredError) {
          throw new RegistrationConflictError();
        }
        throw error;
      }
    },
  };
}

export function normalizeUsername(username: string): string {
  return username.toLowerCase();
}

const defaultIds: RegistrationIdGenerator = {
  createUserId: () => `user-${randomUUID()}`,
  createStreamId: () => `stream-${randomUUID()}`,
};

const systemClock: RegistrationClock = { now: () => new Date() };
