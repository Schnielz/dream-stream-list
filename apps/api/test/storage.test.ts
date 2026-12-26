import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import {
  DEFAULT_MIGRATIONS,
  StorageSchemaError,
  openStorage,
  type Migration,
} from '../src/storage/index.js';

/** Artificial test migrations follow the real ones, whatever their count. */
const NEXT_VERSION = DEFAULT_MIGRATIONS.length + 1;

function createTemporaryDatabasePath(): {
  directory: string;
  databasePath: string;
} {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-dsl012-'));
  return { directory, databasePath: join(directory, 'stream.sqlite') };
}

function removeTemporaryDatabase(directory: string): void {
  rmSync(directory, { recursive: true, force: true });
}

function changeEntriesTypeCheckLiteralsToUppercase(
  database: Database.Database,
): void {
  const row = database
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'entries'",
    )
    .get() as { sql: string } | undefined;
  expect(row).toBeDefined();
  const expectedSql = row?.sql;
  expect(expectedSql).toBeTypeOf('string');
  const tamperedSql = expectedSql?.replace(
    "entry_type IN ('item', 'heading')",
    "entry_type IN ('ITEM', 'HEADING')",
  );
  expect(tamperedSql).not.toBe(expectedSql);

  database.exec(`
    DROP TRIGGER entries_immutable_identity;
    ALTER TABLE entries RENAME TO original_entries;
    ${tamperedSql};
    INSERT INTO entries (
      id,
      stream_id,
      entry_type,
      created_at,
      creator_user_id,
      is_deleted,
      text_content,
      is_completed,
      changed_revision,
      deleted_at
    )
    SELECT
      id,
      stream_id,
      entry_type,
      created_at,
      creator_user_id,
      is_deleted,
      text_content,
      is_completed,
      changed_revision,
      deleted_at
    FROM original_entries;
    DROP TABLE original_entries;
    CREATE INDEX entries_by_stream_changed_revision
      ON entries (stream_id, changed_revision);
    CREATE TRIGGER entries_immutable_identity
    BEFORE UPDATE OF stream_id, entry_type, created_at ON entries
    FOR EACH ROW
    WHEN NEW.stream_id <> OLD.stream_id
      OR NEW.entry_type <> OLD.entry_type
      OR NEW.created_at <> OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'entries immutable identity fields');
    END;
  `);

  expect(() =>
    database
      .prepare(
        `INSERT INTO entries (
          id,
          stream_id,
          entry_type,
          created_at,
          creator_user_id,
          is_deleted,
          text_content,
          is_completed,
          changed_revision,
          deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'entry-case-check-fixture',
        'stream-case-check-fixture',
        'item',
        '2026-10-25T00:00:00.000Z',
        'user-case-check-fixture',
        0,
        'fixture',
        0,
        0,
        null,
      ),
  ).toThrow(/CHECK constraint failed/i);
}

describe('SQLite storage migrations', () => {
  it('enables foreign keys and WAL in a real disk database and reopens idempotently', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const storage = openStorage({ databasePath });
      try {
        expect(storage.schemaVersion).toBe(15);
        expect(storage.journalMode).toBe('wal');
        expect(storage.foreignKeysEnabled).toBe(true);
      } finally {
        storage.close();
      }

      const reopened = openStorage({ databasePath });
      try {
        expect(reopened.schemaVersion).toBe(15);
      } finally {
        reopened.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('preserves populated schema-one data when migrating to schema two and reopening', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const tables = [
      'users',
      'streams',
      'stream_members',
      'sessions',
      'entries',
      'sync_writers',
    ] as const;
    const snapshot = (database: Database.Database) =>
      tables.map((table) =>
        database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
      );
    try {
      const legacy = new Database(databasePath);
      let before: unknown[];
      try {
        DEFAULT_MIGRATIONS[0]!.apply(legacy);
        legacy.exec(`
          BEGIN;
          UPDATE schema_meta SET schema_version = 1;
          INSERT INTO users VALUES ('u', 'Legacy', 'legacy', 'fixture-hash', 3, 's', '2026-01-01');
          INSERT INTO streams VALUES ('s', 'u', 7, 4, '["h","i"]', '2026-01-01');
          INSERT INTO stream_members VALUES ('s', 'u', 'owner', '2026-01-01');
          INSERT INTO sessions VALUES ('session', 'u', 'fixture-token-hash', 3, '2999-01-01', '2026-01-02', NULL, '2026-01-01');
          INSERT INTO entries VALUES ('h', 's', 'heading', '2026-01-01', 'u', 0, 'Heading', NULL, 5, NULL);
          INSERT INTO entries VALUES ('i', 's', 'item', '2026-01-01', 'u', 0, 'Checked item', 1, 6, NULL);
          INSERT INTO entries VALUES ('d', 's', 'item', '2026-01-01', 'u', 1, 'Deleted item', 0, 7, '2026-01-02');
          INSERT INTO sync_writers VALUES ('u', 's', 'writer', '2', 'fixture-digest', '{}', 7);
          COMMIT;
        `);
        before = snapshot(legacy);
      } finally {
        legacy.close();
      }
      let previousToken: string | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const storage = openStorage({ databasePath });
        expect(storage.schemaVersion).toBe(15);
        storage.close();
        const database = new Database(databasePath);
        try {
          const after = snapshot(database);
          const stream = (
            after[1] as {
              precondition?: string;
              name?: string;
              deleted_at?: string | null;
            }[]
          )[0]!;
          expect(stream.precondition).toEqual(expect.any(String));
          expect(stream.precondition).not.toBe('');
          expect(stream.precondition).not.toBe(previousToken);
          previousToken = stream.precondition;
          expect(stream.name).toBe('Standardstream');
          delete stream.name;
          expect(stream.deleted_at).toBeNull();
          delete stream.deleted_at;
          delete stream.precondition;
          // Schema 4 audit columns (ADR-28) start empty for existing entries.
          for (const entry of after[4] as Record<string, unknown>[]) {
            expect(entry['created_by_token_id']).toBeNull();
            expect(entry['changed_by_token_id']).toBeNull();
            delete entry['created_by_token_id'];
            delete entry['changed_by_token_id'];
            // Schema 5 price columns (#202) start empty as well.
            expect(entry['price_amount_minor']).toBeNull();
            expect(entry['price_currency']).toBeNull();
            delete entry['price_amount_minor'];
            delete entry['price_currency'];
            // Schema 7 due columns (#125) start empty as well.
            expect(entry['due_date']).toBeNull();
            expect(entry['due_at']).toBeNull();
            expect(entry['due_tz']).toBeNull();
            delete entry['due_date'];
            delete entry['due_at'];
            delete entry['due_tz'];
            // #262 schema 9: new reminder columns start NULL as well.
            for (const column of [
              'remind_value',
              'remind_unit',
              'remind_tz',
              'due_remind_changed_at',
            ]) {
              expect(entry[column]).toBeNull();
              delete entry[column];
            }
          }
          for (const user of after[0] as Record<string, unknown>[])
            delete user['language'];
          expect(after).toEqual(before);
          expect(
            database.prepare('SELECT * FROM online_results').all(),
          ).toEqual([]);
          expect(database.pragma('foreign_key_check')).toEqual([]);
        } finally {
          database.close();
        }
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rolls every migration back when one migration fails', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const failingMigration: Migration = {
      version: NEXT_VERSION,
      name: 'deliberately-failing-test-migration',
      apply(database) {
        database.exec('CREATE TABLE should_not_persist (id TEXT PRIMARY KEY)');
        throw new Error('deliberate migration failure');
      },
    };

    try {
      expect(() =>
        openStorage({
          databasePath,
          migrations: [...DEFAULT_MIGRATIONS, failingMigration],
        }),
      ).toThrow('deliberate migration failure');

      const rawDatabase = new Database(databasePath);
      try {
        expect(
          rawDatabase
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
            )
            .all(),
        ).toEqual([]);
      } finally {
        rawDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it.each(['foreign', 'contaminated'])(
    'rejects a %s database containing sqliteXforeign without modifying it',
    (kind) => {
      const { directory, databasePath } = createTemporaryDatabasePath();
      try {
        if (kind === 'contaminated') {
          openStorage({ databasePath }).close();
        }
        const database = new Database(databasePath);
        try {
          expect(
            database.pragma('journal_mode = DELETE', { simple: true }),
          ).toBe('delete');
          database.exec('CREATE TABLE sqliteXforeign (value TEXT)');
          database.exec("INSERT INTO sqliteXforeign VALUES ('preserve')");
        } finally {
          database.close();
        }

        expect(() => openStorage({ databasePath })).toThrow(
          kind === 'foreign'
            ? /without Dream Stream schema metadata/i
            : /foreign|incompatible/i,
        );

        const reopened = new Database(databasePath);
        try {
          expect(reopened.pragma('journal_mode', { simple: true })).toBe(
            'delete',
          );
          expect(
            reopened.prepare('SELECT value FROM sqliteXforeign').all(),
          ).toEqual([{ value: 'preserve' }]);
        } finally {
          reopened.close();
        }
      } finally {
        removeTemporaryDatabase(directory);
      }
    },
  );

  it('rejects a foreign nonempty database before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const foreignDatabase = new Database(databasePath);
      try {
        foreignDatabase.exec(
          'CREATE TABLE foreign_table (id TEXT PRIMARY KEY)',
        );
        expect(foreignDatabase.pragma('journal_mode', { simple: true })).toBe(
          'delete',
        );
      } finally {
        foreignDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(
        /without Dream Stream schema metadata/i,
      );

      const reopenedForeignDatabase = new Database(databasePath);
      try {
        expect(
          reopenedForeignDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedForeignDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a foreign view-only database before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const foreignDatabase = new Database(databasePath);
      try {
        foreignDatabase.exec('CREATE VIEW foreign_view AS SELECT 1');
        expect(foreignDatabase.pragma('journal_mode', { simple: true })).toBe(
          'delete',
        );
      } finally {
        foreignDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);
      expect(() => openStorage({ databasePath })).toThrow(
        /without Dream Stream schema metadata/i,
      );

      const reopenedForeignDatabase = new Database(databasePath);
      try {
        expect(
          reopenedForeignDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedForeignDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a foreign schema_meta table before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const foreignDatabase = new Database(databasePath);
      try {
        foreignDatabase.exec('CREATE TABLE schema_meta (foreign_note TEXT)');
        expect(foreignDatabase.pragma('journal_mode', { simple: true })).toBe(
          'delete',
        );
      } finally {
        foreignDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);
      expect(() => openStorage({ databasePath })).toThrow(
        /foreign|incompatible/i,
      );

      const reopenedForeignDatabase = new Database(databasePath);
      try {
        expect(
          reopenedForeignDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedForeignDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a partial Dream Stream metadata collision before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const foreignDatabase = new Database(databasePath);
      try {
        foreignDatabase.exec(`
          CREATE TABLE schema_meta (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version >= 0),
            protocol_version TEXT NOT NULL,
            sync_epoch TEXT NOT NULL
          );
          INSERT INTO schema_meta (id, schema_version, protocol_version, sync_epoch)
          VALUES (1, 1, '0.2', 'initial-epoch');
        `);
        expect(foreignDatabase.pragma('journal_mode', { simple: true })).toBe(
          'delete',
        );
      } finally {
        foreignDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);
      expect(() => openStorage({ databasePath })).toThrow(
        /foreign|incompatible/i,
      );

      const reopenedForeignDatabase = new Database(databasePath);
      try {
        expect(
          reopenedForeignDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedForeignDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a valid Dream Stream database with foreign schema objects before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(`
          CREATE TABLE foreign_service_state (id TEXT PRIMARY KEY);
          CREATE VIEW foreign_service_view AS
            SELECT id FROM foreign_service_state;
          CREATE TRIGGER foreign_service_trigger
          AFTER INSERT ON foreign_service_state
          BEGIN
            SELECT NEW.id;
          END;
        `);
        expect(
          contaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        contaminatedDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);
      expect(() => openStorage({ databasePath })).toThrow(
        /foreign|incompatible/i,
      );

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects an unexpected Dream Stream table column before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(
          'ALTER TABLE users ADD COLUMN foreign_service_note TEXT',
        );
      } finally {
        contaminatedDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects an altered Dream Stream trigger definition before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(`
          DROP TRIGGER entries_immutable_identity;
          CREATE TRIGGER entries_immutable_identity
          BEFORE UPDATE OF stream_id ON entries
          FOR EACH ROW
          WHEN NEW.stream_id <> OLD.stream_id
          BEGIN
            SELECT RAISE(ABORT, 'foreign trigger definition');
          END;
        `);
      } finally {
        contaminatedDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a version-one entries CHECK with uppercase type literals before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const tamperedDatabase = new Database(databasePath);
      try {
        expect(
          tamperedDatabase.pragma('journal_mode = DELETE', { simple: true }),
        ).toBe('delete');
        changeEntriesTypeCheckLiteralsToUppercase(tamperedDatabase);
      } finally {
        tamperedDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);

      const reopenedTamperedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedTamperedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedTamperedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a schema_meta composite primary key before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    try {
      const foreignDatabase = new Database(databasePath);
      try {
        DEFAULT_MIGRATIONS[0]?.apply(foreignDatabase);
        foreignDatabase.exec(`
          ALTER TABLE schema_meta RENAME TO original_schema_meta;
          CREATE TABLE schema_meta (
            id INTEGER NOT NULL CHECK (id = 1),
            schema_version INTEGER NOT NULL CHECK (schema_version >= 0),
            protocol_version TEXT NOT NULL,
            sync_epoch TEXT NOT NULL,
            foreign_key TEXT NOT NULL,
            PRIMARY KEY (id, foreign_key)
          );
          INSERT INTO schema_meta (
            id,
            schema_version,
            protocol_version,
            sync_epoch,
            foreign_key
          )
          SELECT id, schema_version, protocol_version, sync_epoch, 'foreign'
          FROM original_schema_meta;
          DROP TABLE original_schema_meta;
        `);
        expect(foreignDatabase.pragma('journal_mode', { simple: true })).toBe(
          'delete',
        );
      } finally {
        foreignDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(StorageSchemaError);
      expect(() => openStorage({ databasePath })).toThrow(
        /foreign|incompatible/i,
      );

      const reopenedForeignDatabase = new Database(databasePath);
      try {
        expect(
          reopenedForeignDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedForeignDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('creates a user, independent standard stream, and owner membership atomically', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    try {
      const created = storage.createUserWithStandardStream({
        userId: 'user-001',
        username: 'alpha',
        usernameNormalized: 'alpha',
        passwordHash: 'argon2id-hash-fixture',
        streamId: 'stream-001',
        createdAt: '2026-10-25T00:00:00.000Z',
      });

      expect(created).toEqual({ userId: 'user-001', streamId: 'stream-001' });
      expect(storage.countRows('users')).toBe(1);
      expect(storage.countRows('streams')).toBe(1);
      expect(storage.countRows('stream_members')).toBe(1);

      expect(() =>
        storage.createUserWithStandardStream({
          userId: 'user-002',
          username: 'beta',
          usernameNormalized: 'beta',
          passwordHash: 'argon2id-hash-fixture',
          streamId: 'stream-001',
          createdAt: '2026-10-25T00:02:00.000Z',
        }),
      ).toThrow();
      expect(storage.countRows('users')).toBe(1);
      expect(storage.countRows('streams')).toBe(1);
      expect(storage.countRows('stream_members')).toBe(1);
    } finally {
      storage.close();
      removeTemporaryDatabase(directory);
    }
  });

  it('allows a user to own a second stream without a one-to-one constraint conflict', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    try {
      storage.createUserWithStandardStream({
        userId: 'user-001',
        username: 'alpha',
        usernameNormalized: 'alpha',
        passwordHash: 'argon2id-hash-fixture',
        streamId: 'stream-001',
        createdAt: '2026-10-25T00:00:00.000Z',
      });

      storage.createOwnedStream({
        streamId: 'stream-002',
        ownerUserId: 'user-001',
        createdAt: '2026-10-25T00:01:00.000Z',
      });

      expect(storage.countRows('streams')).toBe(2);
      expect(storage.countRows('stream_members')).toBe(2);
    } finally {
      storage.close();
      removeTemporaryDatabase(directory);
    }
  });

  it('enforces the schema constraints, indices, and immutable entry identity fields', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const rawDatabase = new Database(databasePath);
      try {
        rawDatabase.pragma('foreign_keys = ON');
        rawDatabase
          .prepare(
            `INSERT INTO users (id, username, username_normalized, password_hash, auth_generation, standard_stream_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'user-001',
            'alpha',
            'alpha',
            'argon2id-hash-fixture',
            1,
            null,
            '2026-10-25T00:00:00.000Z',
          );
        rawDatabase
          .prepare(
            `INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'stream-001',
            'user-001',
            0,
            0,
            '[]',
            '2026-10-25T00:00:00.000Z',
          );
        rawDatabase
          .prepare(
            `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, text_content, is_completed, changed_revision)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'entry-001',
            'stream-001',
            'item',
            '2026-10-25T00:00:00.000Z',
            'user-001',
            0,
            'fixture',
            0,
            0,
          );

        expect(() =>
          rawDatabase
            .prepare('UPDATE entries SET stream_id = ? WHERE id = ?')
            .run('stream-002', 'entry-001'),
        ).toThrow(/immutable/i);
        expect(() =>
          rawDatabase
            .prepare('UPDATE entries SET entry_type = ? WHERE id = ?')
            .run('heading', 'entry-001'),
        ).toThrow(/immutable/i);
        expect(() =>
          rawDatabase
            .prepare('UPDATE entries SET created_at = ? WHERE id = ?')
            .run('2026-10-25T01:00:00.000Z', 'entry-001'),
        ).toThrow(/immutable/i);
        expect(() =>
          rawDatabase
            .prepare(
              'INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
            )
            .run(
              'stream-001',
              'unknown-user',
              'owner',
              '2026-10-25T00:00:00.000Z',
            ),
        ).toThrow(/FOREIGN KEY/i);
        rawDatabase
          .prepare(
            'INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
          )
          .run('stream-001', 'user-001', 'owner', '2026-10-25T00:00:00.000Z');
        expect(() =>
          rawDatabase
            .prepare(
              'INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
            )
            .run('stream-001', 'user-001', 'owner', '2026-10-25T00:00:00.000Z'),
        ).toThrow(/UNIQUE/i);

        const sessionColumns = rawDatabase
          .prepare('PRAGMA table_info(sessions)')
          .all() as Array<{ name: string }>;
        expect(sessionColumns.map(({ name }) => name)).toEqual(
          expect.arrayContaining(['session_token_hash']),
        );
        expect(sessionColumns.map(({ name }) => name)).not.toContain(
          'session_token',
        );

        const indexNames = rawDatabase
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name",
          )
          .all() as Array<{ name: string }>;
        expect(indexNames.map(({ name }) => name)).toEqual(
          expect.arrayContaining([
            'entries_by_stream_changed_revision',
            'stream_members_by_user_stream',
            'sync_writers_by_stream_user',
          ]),
        );
      } finally {
        rawDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('fails readiness when stored schema metadata is newer than this storage implementation', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const rawDatabase = new Database(databasePath);
      try {
        rawDatabase
          .prepare('UPDATE schema_meta SET schema_version = ?')
          .run(99);
      } finally {
        rawDatabase.close();
      }

      expect(() => openStorage({ databasePath })).toThrow(
        /newer than this implementation/i,
      );
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('opens and reopens a valid future-version database', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const laterMigration: Migration = {
      version: NEXT_VERSION,
      name: 'known-later-schema-for-version-sequencing-test',
      apply(database) {
        database.exec(`
          CREATE TABLE version_two_state (
            id TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
        `);
      },
    };
    const migrations = [...DEFAULT_MIGRATIONS, laterMigration];

    try {
      const migrated = openStorage({ databasePath, migrations });
      try {
        expect(migrated.schemaVersion).toBe(NEXT_VERSION);
      } finally {
        migrated.close();
      }

      const reopened = openStorage({ databasePath, migrations });
      try {
        expect(reopened.schemaVersion).toBe(NEXT_VERSION);
      } finally {
        reopened.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a future-version entries CHECK with uppercase type literals before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const versionSixMigration: Migration = {
      version: NEXT_VERSION,
      name: 'version-two-state-for-check-literal-preflight-test',
      apply(database) {
        database.exec(`
          CREATE TABLE version_two_state (
            id TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
        `);
      },
    };
    const migrations = [...DEFAULT_MIGRATIONS, versionSixMigration];
    const storage = openStorage({ databasePath, migrations });
    storage.close();

    try {
      const tamperedDatabase = new Database(databasePath);
      try {
        expect(
          tamperedDatabase.pragma('journal_mode = DELETE', { simple: true }),
        ).toBe('delete');
        changeEntriesTypeCheckLiteralsToUppercase(tamperedDatabase);
      } finally {
        tamperedDatabase.close();
      }

      expect(() => openStorage({ databasePath, migrations })).toThrow(
        StorageSchemaError,
      );

      const reopenedTamperedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedTamperedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedTamperedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects a future-version database with foreign schema objects before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const versionSixMigration: Migration = {
      version: NEXT_VERSION,
      name: 'version-two-state-for-exact-preflight-test',
      apply(database) {
        database.exec(`
          CREATE TABLE version_two_state (
            id TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
        `);
      },
    };
    const migrations = [...DEFAULT_MIGRATIONS, versionSixMigration];
    const storage = openStorage({ databasePath, migrations });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(
          'CREATE TABLE foreign_service_state (id TEXT PRIMARY KEY)',
        );
      } finally {
        contaminatedDatabase.close();
      }

      expect(() => openStorage({ databasePath, migrations })).toThrow(
        StorageSchemaError,
      );

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('rejects an altered future-version known table before changing its journal mode', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const versionSixMigration: Migration = {
      version: NEXT_VERSION,
      name: 'version-two-state-for-known-table-test',
      apply(database) {
        database.exec(`
          CREATE TABLE version_two_state (
            id TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
        `);
      },
    };
    const migrations = [...DEFAULT_MIGRATIONS, versionSixMigration];
    const storage = openStorage({ databasePath, migrations });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(
          'ALTER TABLE version_two_state ADD COLUMN foreign_service_note TEXT',
        );
      } finally {
        contaminatedDatabase.close();
      }

      expect(() => openStorage({ databasePath, migrations })).toThrow(
        StorageSchemaError,
      );

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('validates a stored version-one schema before applying a future migration', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const futureMigration: Migration = {
      version: NEXT_VERSION,
      name: 'future-migration-after-version-one-preflight-test',
      apply(database) {
        database.exec(
          'CREATE TABLE future_migration_marker (id TEXT PRIMARY KEY)',
        );
      },
    };
    const storage = openStorage({
      databasePath,
      migrations: DEFAULT_MIGRATIONS.slice(0, 1),
    });
    storage.close();

    try {
      const contaminatedDatabase = new Database(databasePath);
      try {
        expect(
          contaminatedDatabase.pragma('journal_mode = DELETE', {
            simple: true,
          }),
        ).toBe('delete');
        contaminatedDatabase.exec(
          'CREATE TABLE foreign_service_state (id TEXT PRIMARY KEY)',
        );
      } finally {
        contaminatedDatabase.close();
      }

      expect(() =>
        openStorage({
          databasePath,
          migrations: [...DEFAULT_MIGRATIONS, futureMigration],
        }),
      ).toThrow(StorageSchemaError);

      const reopenedContaminatedDatabase = new Database(databasePath);
      try {
        expect(
          reopenedContaminatedDatabase.pragma('journal_mode', { simple: true }),
        ).toBe('delete');
        expect(
          reopenedContaminatedDatabase
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'future_migration_marker'",
            )
            .get(),
        ).toBeUndefined();
      } finally {
        reopenedContaminatedDatabase.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });

  it('retains tombstones and writer replay metadata after reopening', () => {
    const { directory, databasePath } = createTemporaryDatabasePath();
    const storage = openStorage({ databasePath });
    storage.close();

    try {
      const rawDatabase = new Database(databasePath);
      try {
        rawDatabase.pragma('foreign_keys = ON');
        rawDatabase.exec(`
          INSERT INTO users (id, username, username_normalized, password_hash, auth_generation, standard_stream_id, created_at)
          VALUES ('user-001', 'alpha', 'alpha', 'argon2id-hash-fixture', 1, NULL, '2026-10-25T00:00:00.000Z');
          INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at)
          VALUES ('stream-001', 'user-001', 0, 0, '[]', '2026-10-25T00:00:00.000Z');
          INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, text_content, is_completed, changed_revision, deleted_at)
          VALUES ('entry-tombstone-001', 'stream-001', 'heading', '2026-10-25T00:00:00.000Z', 'user-001', 1, NULL, NULL, 4, '2026-10-25T00:01:00.000Z');
          INSERT INTO sync_writers (user_id, stream_id, writer_origin, last_envelope_number, last_payload_digest, last_receipt_json, last_revision)
          VALUES ('user-001', 'stream-001', 'writer-001', '42', 'digest-fixture', '{"revision":4}', 4);
        `);
      } finally {
        rawDatabase.close();
      }

      const reopened = openStorage({ databasePath });
      try {
        expect(reopened.countRows('entries')).toBe(1);
        expect(reopened.countRows('sync_writers')).toBe(1);
      } finally {
        reopened.close();
      }
    } finally {
      removeTemporaryDatabase(directory);
    }
  });
});
