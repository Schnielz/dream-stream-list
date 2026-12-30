import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type * as NodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeSafeError } from '../src/safe-error.js';
import {
  DEFAULT_MIGRATIONS,
  openStorage,
  type Migration,
} from '../src/storage/index.js';

const faults = vi.hoisted(() => ({ unlink: false }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return {
    ...actual,
    unlinkSync: (path: NodeFs.PathLike) => {
      if (faults.unlink)
        throw Object.assign(new Error('injected'), { code: 'EACCES' });
      actual.unlinkSync(path);
    },
  };
});

const OLD = 9;
const LATEST = DEFAULT_MIGRATIONS.length;
const OLD_MIGRATIONS = DEFAULT_MIGRATIONS.slice(0, OLD);
const failingMigrations: readonly Migration[] = [
  ...DEFAULT_MIGRATIONS,
  {
    version: LATEST + 1,
    name: 'failing-test-migration',
    apply() {
      throw new Error('migration failed on purpose');
    },
  },
];

const cleanups: (() => void)[] = [];
afterEach(() => {
  faults.unlink = false;
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsl-pre-migration-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function insertUser(database: Database.Database, id: string): void {
  database
    .prepare(
      `INSERT INTO users (id, username, username_normalized, password_hash, created_at)
       VALUES (?, ?, ?, 'fixture-hash', '2026-01-01T00:00:00.000Z')`,
    )
    .run(id, id, id);
}

function oldDatabase(
  migrations: readonly Migration[] = OLD_MIGRATIONS,
  fileName = 'stream.sqlite',
) {
  const directory = temporaryDirectory();
  const path = join(directory, fileName);
  openStorage({ databasePath: path, migrations }).close();
  write(path, (database) => insertUser(database, 'first'));
  return { directory, path };
}

function write(path: string, change: (database: Database.Database) => void) {
  const database = new Database(path);
  try {
    change(database);
  } finally {
    database.close();
  }
}

function inspect(path: string) {
  const database = new Database(path, { readonly: true });
  try {
    return {
      version: database
        .prepare('SELECT schema_version FROM schema_meta')
        .pluck()
        .get(),
      users: database.prepare('SELECT id FROM users ORDER BY id').pluck().all(),
    };
  } finally {
    database.close();
  }
}

const copyName = (version: number, stamp: string, base = 'stream.sqlite') =>
  `${base}.pre-migration-v${version}-${stamp}.sqlite`;
const COPY = /^stream\.sqlite\.pre-migration-v\d+-\d{8}T\d{9}Z\.sqlite$/u;
const copies = (directory: string) =>
  readdirSync(directory)
    .filter((name) => COPY.test(name))
    .sort();
/** Everything except the database itself and its SQLite side files. */
const others = (directory: string) =>
  readdirSync(directory)
    .filter((name) => !/^stream\.sqlite(-wal|-shm)?$/u.test(name))
    .sort();
const partialName = (suffix = '') =>
  `.pre-migration-partial.stream.sqlite.00000000-0000-4000-8000-000000000000.tmp${suffix}`;
const seedCopies = (directory: string, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const name = copyName(3, `2020010${index + 1}T000000000Z`);
    writeFileSync(join(directory, name), `seed ${index}`);
    return name;
  });

function startError(path: string, migrations?: readonly Migration[]): unknown {
  try {
    openStorage({
      databasePath: path,
      ...(migrations ? { migrations } : {}),
    }).close();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('start did not fail');
}

describe('database copy before a migration (#413)', () => {
  it('copies committed rows still in the WAL at the old version, mode 0600', () => {
    const { directory, path } = oldDatabase();
    const writer = new Database(path);
    cleanups.push(() => writer.close());
    writer.pragma('wal_autocheckpoint = 0');
    insertUser(writer, 'only-in-wal');
    expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
    const mainFileOnly = join(temporaryDirectory(), 'main-only.sqlite');
    copyFileSync(path, mainFileOnly);
    expect(inspect(mainFileOnly).users).not.toContain('only-in-wal');

    const previousUmask = process.umask(0o000);
    try {
      openStorage({ databasePath: path }).close();
    } finally {
      process.umask(previousUmask);
    }

    const [name, ...rest] = others(directory);
    expect(rest).toEqual([]);
    expect(name).toMatch(COPY);
    expect(name).toContain(`.pre-migration-v${OLD}-`);
    const copy = join(directory, name!);
    expect(lstatSync(copy).mode & 0o777).toBe(0o600);
    expect(inspect(copy)).toEqual({
      version: OLD,
      users: ['first', 'only-in-wal'],
    });
    expect(inspect(path).version).toBe(LATEST);
  });

  it('creates no copy for a new, a current or an in-memory database', () => {
    const directory = temporaryDirectory();
    const path = join(directory, 'stream.sqlite');
    openStorage({ databasePath: path }).close();
    openStorage({ databasePath: path }).close();
    expect(others(directory)).toEqual([]);

    // `openStorage` already refuses in-memory databases (no WAL).
    const before = readdirSync(process.cwd()).sort();
    for (const databasePath of [':memory:', ''])
      expect(() => openStorage({ databasePath })).toThrow(/WAL/u);
    expect(readdirSync(process.cwd()).sort()).toEqual(before);
  });

  it('does not migrate when the copy cannot be written', () => {
    // The temporary copy name exceeds the file name limit of 255 bytes.
    const { directory, path } = oldDatabase(
      OLD_MIGRATIONS,
      `${'d'.repeat(220)}.sqlite`,
    );
    // Without SQLite's own side files of the database.
    const files = () =>
      readdirSync(directory).filter((name) => !/-(wal|shm)$/u.test(name));
    const before = files();

    const error = startError(path);

    expect(describeSafeError(error)).toMatchObject({
      name: 'PreMigrationCopyError',
      code: 'PRE_MIGRATION_COPY_FAILED',
      cause: { code: 'ENAMETOOLONG' },
    });
    expect(inspect(path)).toEqual({ version: OLD, users: ['first'] });
    expect(files()).toEqual(before);
  });

  it('does not migrate when the copy fails its verification', () => {
    const { directory, path } = oldDatabase();
    write(path, (database) => {
      database.pragma('foreign_keys = OFF');
      database
        .prepare(
          `INSERT INTO stream_members (stream_id, user_id, role, created_at)
           VALUES ('missing', 'first', 'owner', '2026-01-01')`,
        )
        .run();
    });

    const error = startError(path);

    expect(describeSafeError(error)).toMatchObject({
      name: 'PreMigrationCopyError',
      code: 'PRE_MIGRATION_COPY_UNVERIFIED',
    });
    expect(inspect(path)).toEqual({ version: OLD, users: ['first'] });
    expect(others(directory)).toEqual([]);
  });

  it('keeps the new copy and all older ones when the migration fails', () => {
    const { directory, path } = oldDatabase(DEFAULT_MIGRATIONS);
    const seeded = seedCopies(directory, 5);

    expect(() =>
      openStorage({ databasePath: path, migrations: failingMigrations }),
    ).toThrow('migration failed on purpose');

    const kept = copies(directory);
    expect(kept).toEqual(expect.arrayContaining(seeded));
    expect(kept).toHaveLength(6);
    const created = kept.find((name) => !seeded.includes(name))!;
    expect(inspect(join(directory, created))).toEqual({
      version: LATEST,
      users: ['first'],
    });
    expect(inspect(path)).toEqual({ version: LATEST, users: ['first'] });
  });

  it('reuses the copy while restarts fail on an unchanged database', async () => {
    const { directory, path } = oldDatabase(DEFAULT_MIGRATIONS);
    const restart = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      startError(path, failingMigrations);
    };
    await restart();
    const first = copies(directory);
    expect(first).toHaveLength(1);
    for (let attempt = 0; attempt < 5; attempt++) await restart();
    expect(others(directory)).toEqual(first);

    write(path, (database) => insertUser(database, 'second'));
    await restart();
    await restart();
    const after = copies(directory);
    expect(after).toHaveLength(2);
    expect(inspect(join(directory, after[1]!)).users).toEqual([
      'first',
      'second',
    ]);
  });

  it('removes unfinished copies left by a killed start', () => {
    const { directory, path } = oldDatabase(DEFAULT_MIGRATIONS);
    const foreign = partialName().replace('stream.sqlite', 'other.sqlite');
    for (const name of [partialName(), partialName('-journal'), foreign])
      writeFileSync(join(directory, name), 'unfinished');

    startError(path, failingMigrations);

    expect(others(directory)).toEqual([foreign, ...copies(directory)].sort());
  });

  it('keeps the three newest copies and touches no other file', () => {
    const { directory, path } = oldDatabase();
    const seeded = seedCopies(directory, 4);
    const untouched = [
      copyName(3, '20190101T000000000Z', 'other.sqlite'),
      copyName(3, '20190101T000000000Z', 'old-stream.sqlite'),
      `${copyName(3, '20190101T000000000Z')}.gz`,
      copyName(3, '20190101'),
      'stream.sqlite.backup',
    ];
    for (const name of untouched)
      writeFileSync(join(directory, name), 'keep me');
    const folder = copyName(3, '20190102T000000000Z');
    mkdirSync(join(directory, folder));
    const link = copyName(3, '20190103T000000000Z');
    symlinkSync('stream.sqlite.backup', join(directory, link));

    openStorage({ databasePath: path }).close();

    const created = readdirSync(directory).find((name) =>
      name.includes(`.pre-migration-v${OLD}-`),
    )!;
    expect(others(directory)).toEqual(
      [...untouched, folder, link, ...seeded.slice(2), created].sort(),
    );
    for (const name of untouched)
      expect(readFileSync(join(directory, name), 'utf8')).toBe('keep me');
    expect(lstatSync(join(directory, link)).isSymbolicLink()).toBe(true);
  });

  it('starts although the cleanup fails, and logs it without paths', () => {
    const { directory, path } = oldDatabase();
    seedCopies(directory, 4);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    faults.unlink = true;

    const storage = openStorage({ databasePath: path });

    expect(storage.schemaVersion).toBe(LATEST);
    storage.close();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]![0]).toContain('Pre-migration copy cleanup');
    expect(log.mock.calls[0]![0]).toContain('EACCES');
    expect(log.mock.calls[0]![0]).not.toContain(directory);
  });

  it('can be opened by the old version (way back)', () => {
    const { directory, path } = oldDatabase();
    openStorage({ databasePath: path }).close();
    const restored = join(temporaryDirectory(), 'stream.sqlite');
    copyFileSync(join(directory, copies(directory)[0]!), restored);
    chmodSync(restored, 0o600);

    const storage = openStorage({
      databasePath: restored,
      migrations: OLD_MIGRATIONS,
    });

    expect(storage.schemaVersion).toBe(OLD);
    expect(storage.countRows('users')).toBe(1);
    expect(storage.journalMode).toBe('wal');
    storage.close();
    expect(existsSync(restored)).toBe(true);
  });
});
