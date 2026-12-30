import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { openStorage } from '../src/storage/index.js';

function createStorageFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-session-'));
  const databasePath = join(directory, 'stream.sqlite');
  const storage = openStorage({ databasePath });
  storage.createUserWithStandardStream({
    userId: 'user-session',
    username: 'SessionUser',
    usernameNormalized: 'sessionuser',
    passwordHash: '$argon2id$test-only',
    streamId: 'stream-session',
    createdAt: '2026-10-26T00:00:00.000Z',
  });
  return {
    databasePath,
    storage,
    dispose() {
      storage.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

describe('session storage', () => {
  it('accepts only active current-generation sessions and rolls their expiry forward', () => {
    const fixture = createStorageFixture();
    try {
      fixture.storage.createSession({
        sessionId: 'session-1',
        userId: 'user-session',
        sessionTokenHash: 'token-hash-1',
        authenticationGeneration: 1,
        lastSeenAt: '2026-10-26T00:00:00.000Z',
        expiresAt: '2027-01-24T00:00:00.000Z',
        createdAt: '2026-10-26T00:00:00.000Z',
      });

      expect(
        fixture.storage.authenticateAndExtendSession({
          sessionTokenHash: 'token-hash-1',
          now: '2026-11-01T00:00:00.000Z',
          expiresAt: '2027-01-30T00:00:00.000Z',
        }),
      ).toEqual({
        userId: 'user-session',
        authenticationGeneration: 1,
        extended: true,
        expiresAt: '2027-01-30T00:00:00.000Z',
      });
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT last_seen_at, expires_at FROM sessions WHERE id = ?')
          .get('session-1') as { last_seen_at: string; expires_at: string };
        expect(row).toEqual({
          last_seen_at: '2026-11-01T00:00:00.000Z',
          expires_at: '2027-01-30T00:00:00.000Z',
        });
      } finally {
        database.close();
      }
    } finally {
      fixture.dispose();
    }
  });

  it('leaves a session seen less than 24 hours ago unchanged', () => {
    const fixture = createStorageFixture();
    try {
      fixture.storage.createSession({
        sessionId: 'session-1',
        userId: 'user-session',
        sessionTokenHash: 'token-hash-1',
        authenticationGeneration: 1,
        lastSeenAt: '2026-10-26T00:00:00.000Z',
        expiresAt: '2027-01-24T00:00:00.000Z',
        createdAt: '2026-10-26T00:00:00.000Z',
      });
      const extend = (now: string) =>
        fixture.storage.authenticateAndExtendSession({
          sessionTokenHash: 'token-hash-1',
          now,
          expiresAt: '2027-01-25T00:00:00.000Z',
        });

      expect(extend('2026-10-26T23:59:59.999Z')).toMatchObject({
        extended: false,
        expiresAt: '2027-01-24T00:00:00.000Z',
      });
      expect(extend('2026-10-27T00:00:00.000Z')).toMatchObject({
        extended: true,
        expiresAt: '2027-01-25T00:00:00.000Z',
      });
    } finally {
      fixture.dispose();
    }
  });

  it('rejects expired, revoked, and obsolete-generation session tokens without extending them', () => {
    const fixture = createStorageFixture();
    try {
      fixture.storage.createSession({
        sessionId: 'expired-session',
        userId: 'user-session',
        sessionTokenHash: 'expired-token-hash',
        authenticationGeneration: 1,
        lastSeenAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-10-25T23:59:59.999Z',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      fixture.storage.createSession({
        sessionId: 'revoked-session',
        userId: 'user-session',
        sessionTokenHash: 'revoked-token-hash',
        authenticationGeneration: 1,
        lastSeenAt: '2026-10-26T00:00:00.000Z',
        expiresAt: '2027-01-24T00:00:00.000Z',
        createdAt: '2026-10-26T00:00:00.000Z',
      });
      fixture.storage.createSession({
        sessionId: 'obsolete-session',
        userId: 'user-session',
        sessionTokenHash: 'obsolete-token-hash',
        authenticationGeneration: 1,
        lastSeenAt: '2026-10-26T00:00:00.000Z',
        expiresAt: '2027-01-24T00:00:00.000Z',
        createdAt: '2026-10-26T00:00:00.000Z',
      });
      fixture.storage.revokeSessionByTokenHash(
        'revoked-token-hash',
        '2026-10-26T01:00:00.000Z',
      );
      const database = new Database(fixture.databasePath);
      try {
        database
          .prepare('UPDATE users SET auth_generation = 2 WHERE id = ?')
          .run('user-session');
      } finally {
        database.close();
      }

      for (const sessionTokenHash of [
        'expired-token-hash',
        'revoked-token-hash',
        'obsolete-token-hash',
      ]) {
        expect(
          fixture.storage.authenticateAndExtendSession({
            sessionTokenHash,
            now: '2026-10-26T00:00:00.000Z',
            expiresAt: '2027-01-24T00:00:00.000Z',
          }),
        ).toBeUndefined();
      }
    } finally {
      fixture.dispose();
    }
  });

  it('rejects foreign stream and entry IDs at the storage authorization boundary', () => {
    const fixture = createStorageFixture();
    try {
      fixture.storage.createUserWithStandardStream({
        userId: 'other-user',
        username: 'OtherUser',
        usernameNormalized: 'otheruser',
        passwordHash: '$argon2id$other-test-only',
        streamId: 'other-stream',
        createdAt: '2026-10-26T00:00:00.000Z',
      });
      const database = new Database(fixture.databasePath);
      try {
        database
          .prepare(
            `INSERT INTO entries (
              id, stream_id, entry_type, created_at, creator_user_id,
              is_deleted, text_content, is_completed, changed_revision, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'other-entry',
            'other-stream',
            'item',
            '2026-10-26T00:00:00.000Z',
            'other-user',
            0,
            'private item',
            0,
            0,
            null,
          );
      } finally {
        database.close();
      }

      expect(
        fixture.storage.userCanAccessStream('user-session', 'other-stream'),
      ).toBe(false);
      expect(
        fixture.storage.userCanAccessEntry('user-session', 'other-entry'),
      ).toBe(false);
      expect(
        fixture.storage.userCanAccessStream('other-user', 'other-stream'),
      ).toBe(true);
      expect(
        fixture.storage.userCanAccessEntry('other-user', 'other-entry'),
      ).toBe(true);
    } finally {
      fixture.dispose();
    }
  });
});
