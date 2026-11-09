import { createHash, randomBytes } from 'node:crypto';
import type { AuthResponse, LoginRequest } from '@dream-stream/contracts';
import { normalizeUsername } from './registration.js';
import { verifyPassword } from './password.js';
import { Storage } from '../storage/index.js';

export const SESSION_COOKIE_NAME = 'dream_stream_session';
export const SESSION_TTL_MILLISECONDS = 90 * 24 * 60 * 60 * 1_000;
export const SESSION_TTL_SECONDS = SESSION_TTL_MILLISECONDS / 1_000;
export const UNKNOWN_ACCOUNT_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,p=1,t=2$d9/h+r7hj83A0IAqqtCNsg$EE9sjXZ2oWldummganffqAPWh2CgB+GHUWN+PIAx1Mw';

export interface LoginService {
  login(input: LoginRequest): Promise<LoginResult>;
}

export interface LogoutService {
  logout(sessionToken: string | undefined, now: Date): void;
}

export interface LoginResult {
  readonly response: AuthResponse;
  readonly sessionToken: string;
}

export interface SessionClock {
  now(): Date;
}

export interface SessionTokenGenerator {
  create(): string;
}

export interface PasswordVerifier {
  verify(passwordHash: string, password: string): Promise<boolean>;
}

export interface CreateLoginServiceOptions {
  readonly clock?: SessionClock;
  readonly tokenGenerator?: SessionTokenGenerator;
  readonly passwordVerifier?: PasswordVerifier;
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Invalid username or password.');
    this.name = 'InvalidCredentialsError';
  }
}

export function createLoginService(
  storage: Storage,
  options: CreateLoginServiceOptions = {},
): LoginService {
  const clock = options.clock ?? systemClock;
  const tokenGenerator = options.tokenGenerator ?? secureTokenGenerator;
  const passwordVerifier = options.passwordVerifier ?? defaultPasswordVerifier;

  return {
    async login(input) {
      const user = storage.readLoginUserByNormalizedUsername(
        normalizeUsername(input.username),
      );
      const passwordMatches = await passwordVerifier.verify(
        user?.passwordHash ?? UNKNOWN_ACCOUNT_PASSWORD_HASH,
        input.password,
      );
      if (user === undefined || !passwordMatches) {
        throw new InvalidCredentialsError();
      }

      const now = clock.now();
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MILLISECONDS);
      const sessionToken = tokenGenerator.create();
      storage.createSession({
        sessionId: `session-${randomBytes(16).toString('base64url')}`,
        userId: user.userId,
        sessionTokenHash: hashSessionToken(sessionToken),
        authenticationGeneration: user.authenticationGeneration,
        lastSeenAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        createdAt: now.toISOString(),
      });

      return {
        sessionToken,
        response: {
          accountId: user.userId,
          defaultStreamId: user.defaultStreamId,
          authenticationGeneration: String(user.authenticationGeneration),
          sessionExpiresAt: expiresAt.toISOString(),
          username: user.username,
        },
      };
    },
  };
}

export function createLogoutService(storage: Storage): LogoutService {
  return {
    logout(sessionToken, now) {
      if (sessionToken !== undefined) {
        storage.revokeSessionByTokenHash(
          hashSessionToken(sessionToken),
          now.toISOString(),
        );
      }
    },
  };
}

export function hashSessionToken(sessionToken: string): string {
  return createHash('sha256').update(sessionToken).digest('base64url');
}

const systemClock: SessionClock = { now: () => new Date() };
const defaultPasswordVerifier: PasswordVerifier = { verify: verifyPassword };
const secureTokenGenerator: SessionTokenGenerator = {
  create: () => randomBytes(32).toString('base64url'),
};
