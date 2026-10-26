import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildApp } from '../src/app.js';
import {
  createRegistrationService,
  type RegistrationService,
} from '../src/auth/registration.js';
import { createPasswordHasher, verifyPassword } from '../src/auth/password.js';
import { openStorage, type Storage } from '../src/storage/index.js';

const registrationPassword = ' preserved password ';
const applicationOrigin = 'https://dream-stream.invalid';

function createRegistrationFixture(options?: {
  readonly registrationService?: RegistrationService;
  configureStorage?(storage: Storage): RegistrationService | undefined;
}): {
  readonly databasePath: string;
  readonly storage: Storage;
  readonly app: ReturnType<typeof buildApp>;
  dispose(): Promise<void>;
} {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-dsl013-'));
  const databasePath = join(directory, 'stream.sqlite');
  const storage = openStorage({ databasePath });
  const registrationService =
    options?.registrationService ?? options?.configureStorage?.(storage);
  const app = buildApp({
    storage,
    ...(registrationService && { registrationService }),
  });

  return {
    databasePath,
    storage,
    app,
    async dispose() {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function expectInvalidRequest(response: {
  statusCode: number;
  json(): unknown;
}): void {
  expect(response.statusCode).toBe(400);
  expect(response.json()).toEqual({
    error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
  });
}

describe('registration', () => {
  it('bounds concurrent password hashing before database work starts', async () => {
    let active = 0;
    let maxActive = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hasher = createPasswordHasher({
      maxConcurrent: 2,
      hash: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          await gate;
          return '$argon2id$test-only';
        } finally {
          active -= 1;
        }
      },
    });

    const hashes = Array.from({ length: 4 }, () => hasher.hash('input'));
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(maxActive).toBe(2);
    } finally {
      release();
    }
    await expect(Promise.all(hashes)).resolves.toHaveLength(4);
  });

  it('creates an account and its private standard-stream graph through the shared route contract', async () => {
    const fixture = createRegistrationFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: { origin: applicationOrigin },
        payload: { username: 'Alpha-01', password: registrationPassword },
      });

      expect(response.statusCode).toBe(201);
      const payload = response.json<{
        accountId: string;
        defaultStreamId: string;
        authenticationGeneration: string;
      }>();
      expect(Object.keys(payload).sort()).toEqual([
        'accountId',
        'authenticationGeneration',
        'defaultStreamId',
      ]);
      expect(payload.accountId.length).toBeGreaterThan(0);
      expect(payload.defaultStreamId.length).toBeGreaterThan(0);
      expect(payload.authenticationGeneration).toBe('1');
      expect(response.body).not.toContain(registrationPassword);
      expect(fixture.storage.countRows('users')).toBe(1);
      expect(fixture.storage.countRows('streams')).toBe(1);
      expect(fixture.storage.countRows('stream_members')).toBe(1);

      const accountId = payload.accountId;
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT password_hash FROM users WHERE id = ?')
          .get(accountId) as { password_hash: string };
        expect(row.password_hash).not.toBe(registrationPassword);
        expect(row.password_hash).toMatch(/^\$argon2id\$/u);
        await expect(
          verifyPassword(row.password_hash, registrationPassword),
        ).resolves.toBe(true);
      } finally {
        database.close();
      }
    } finally {
      await fixture.dispose();
    }
  });

  it('accepts the shared contract boundaries without a password complexity policy', async () => {
    const fixture = createRegistrationFixture();
    try {
      const responses = await Promise.all([
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload: { username: 'abc', password: ' ' },
        }),
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload: { username: 'a'.repeat(32), password: 'p'.repeat(128) },
        }),
      ]);

      expect(responses.map((response) => response.statusCode)).toEqual([
        201, 201,
      ]);
      expect(fixture.storage.countRows('users')).toBe(2);
    } finally {
      await fixture.dispose();
    }
  });

  it('preserves valid password whitespace and rejects only contract-invalid requests without mutation', async () => {
    const fixture = createRegistrationFixture();
    try {
      for (const payload of [
        { username: 'ab', password: registrationPassword },
        { username: 'a'.repeat(33), password: registrationPassword },
        { username: 'invalid name', password: registrationPassword },
        { username: 'ValidName', password: '' },
        { username: 'ValidName', password: 'p'.repeat(129) },
        { username: 'ValidName', password: registrationPassword, extra: true },
      ]) {
        const response = await fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload,
        });
        expectInvalidRequest(response);
      }

      expect(fixture.storage.countRows('users')).toBe(0);
      expect(fixture.storage.countRows('streams')).toBe(0);
      expect(fixture.storage.countRows('stream_members')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('returns INVALID_REQUEST for malformed JSON without persisting data', async () => {
    const fixture = createRegistrationFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: {
          'content-type': 'application/json',
          origin: applicationOrigin,
        },
        payload: '{"username":',
      });

      expectInvalidRequest(response);
      expect(fixture.storage.countRows('users')).toBe(0);
      expect(fixture.storage.countRows('streams')).toBe(0);
      expect(fixture.storage.countRows('stream_members')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('returns INVALID_REQUEST for an unsupported content type without persisting data', async () => {
    const fixture = createRegistrationFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: {
          'content-type': 'application/xml',
          origin: applicationOrigin,
        },
        payload: '<registration />',
      });

      expectInvalidRequest(response);
      expect(fixture.storage.countRows('users')).toBe(0);
      expect(fixture.storage.countRows('streams')).toBe(0);
      expect(fixture.storage.countRows('stream_members')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('serializes same normalized usernames so exactly one account graph is committed', async () => {
    const fixture = createRegistrationFixture();
    try {
      const responses = await Promise.all([
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload: { username: 'CaseRace', password: registrationPassword },
        }),
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload: { username: 'caserace', password: registrationPassword },
        }),
      ]);

      expect(responses.map((response) => response.statusCode).sort()).toEqual([
        201, 409,
      ]);
      expect(
        responses.find((response) => response.statusCode === 409)?.json(),
      ).toEqual({
        error: { code: 'CONFLICT', message: 'Username is already registered.' },
      });
      expect(fixture.storage.countRows('users')).toBe(1);
      expect(fixture.storage.countRows('streams')).toBe(1);
      expect(fixture.storage.countRows('stream_members')).toBe(1);
    } finally {
      await fixture.dispose();
    }
  });

  it('rolls an account bootstrap transaction back when the standard stream insert fails', async () => {
    const fixture = createRegistrationFixture({
      configureStorage(storage) {
        storage.createUserWithStandardStream({
          userId: 'existing-user',
          username: 'Existing',
          usernameNormalized: 'existing',
          passwordHash: '$argon2id$test-only',
          streamId: 'colliding-stream',
          createdAt: '2026-10-25T00:00:00.000Z',
        });
        return createRegistrationService(storage, {
          passwordHasher: createPasswordHasher({
            hash: () => Promise.resolve('$argon2id$test-only'),
          }),
          ids: {
            createUserId: () => 'transaction-user',
            createStreamId: () => 'colliding-stream',
          },
          clock: { now: () => new Date('2026-10-25T00:00:00.000Z') },
        });
      },
    });
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: { origin: applicationOrigin },
        payload: { username: 'Candidate', password: registrationPassword },
      });

      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain(registrationPassword);
      expect(fixture.storage.countRows('users')).toBe(1);
      expect(fixture.storage.countRows('streams')).toBe(1);
      expect(fixture.storage.countRows('stream_members')).toBe(1);
    } finally {
      await fixture.dispose();
    }
  });

  it('does not turn unexpected registration failures into client errors', async () => {
    const fixture = createRegistrationFixture({
      registrationService: {
        register: () =>
          Promise.reject(new Error('unexpected registration failure')),
      },
    });
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: { origin: applicationOrigin },
        payload: { username: 'Unexpected', password: registrationPassword },
      });

      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain('unexpected registration failure');
      expect(response.json()).toEqual({
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
      });
      expect(fixture.storage.countRows('users')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });
});
