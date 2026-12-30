/**
 * Verified database copy next to the database before a schema migration
 * (#413). Synchronous on purpose: `openStorage` must not migrate without it.
 * The API is the single writer and calls this before it listens.
 */
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { formatSafeErrorForConsole } from '../safe-error.js';

const KEPT_COPIES = 3;
const PARTIAL_PREFIX = '.pre-migration-partial.';
const PARTIAL_SUFFIX = '.tmp';

export class PreMigrationCopyError extends Error {
  constructor(
    readonly code:
      'PRE_MIGRATION_COPY_FAILED' | 'PRE_MIGRATION_COPY_UNVERIFIED',
    options?: ErrorOptions,
  ) {
    super('Refusing to migrate without a verified database copy', options);
    this.name = 'PreMigrationCopyError';
  }
}

export interface PreMigrationCopy {
  /** Retention; call only after a successful migration. Never throws. */
  prune(): void;
}

export function createPreMigrationCopy(
  database: Database.Database,
  oldVersion: number,
): PreMigrationCopy | undefined {
  if (database.memory) return undefined;
  const directory = dirname(database.name);
  const fileName = basename(database.name);
  try {
    // A killed start may have left one; a restart loop must not pile them up.
    removePartialCopies(directory, fileName);
    const copy = writeCopy(database, directory, fileName, oldVersion);
    return { prune: () => pruneCopies(directory, fileName, copy) };
  } catch (error: unknown) {
    if (error instanceof PreMigrationCopyError) throw error;
    throw new PreMigrationCopyError('PRE_MIGRATION_COPY_FAILED', {
      cause: error,
    });
  }
}

/** Returns the name of the verified copy of the current content. */
function writeCopy(
  database: Database.Database,
  directory: string,
  fileName: string,
  oldVersion: number,
): string {
  const partial = join(
    directory,
    `${PARTIAL_PREFIX}${fileName}.${randomUUID()}${PARTIAL_SUFFIX}`,
  );
  const descriptor = openSync(partial, 'wx', 0o600);
  try {
    try {
      fchmodSync(descriptor, 0o600);
      database.prepare('VACUUM INTO ?').run(partial);
      verifyCopy(partial, oldVersion);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }

    // `VACUUM INTO` of unchanged content is byte-identical, so a restart loop
    // with a failing migration keeps one copy instead of one per start. Any
    // difference only costs an additional copy.
    const existing = listCopies(directory, fileName).find(
      (copy) =>
        copy.version === oldVersion &&
        sameContent(partial, join(directory, copy.name)),
    );
    if (existing) {
      unlinkSync(partial);
      return existing.name;
    }

    const timestamp = new Date().toISOString().replace(/[-:.]/gu, '');
    const name = `${fileName}.pre-migration-v${oldVersion}-${timestamp}.sqlite`;
    const target = join(directory, name);
    // `rename` would overwrite.
    if (lstatSync(target, { throwIfNoEntry: false }))
      throw new PreMigrationCopyError('PRE_MIGRATION_COPY_FAILED');
    renameSync(partial, target);
    syncDirectory(directory);
    return name;
  } catch (error: unknown) {
    try {
      removePartialCopies(directory, fileName);
    } catch (cleanupError: unknown) {
      logCleanupFailure(cleanupError);
    }
    throw error;
  }
}

function verifyCopy(path: string, expectedVersion: number): void {
  const copy = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const integrity = copy.prepare('PRAGMA integrity_check').pluck().all();
    const foreignKeyViolations = copy.prepare('PRAGMA foreign_key_check').all();
    const version = copy
      .prepare('SELECT schema_version FROM schema_meta WHERE id = 1')
      .pluck()
      .get();
    if (
      integrity.length !== 1 ||
      integrity[0] !== 'ok' ||
      foreignKeyViolations.length !== 0 ||
      version !== expectedVersion
    )
      throw new PreMigrationCopyError('PRE_MIGRATION_COPY_UNVERIFIED');
  } finally {
    copy.close();
  }
}

function pruneCopies(
  directory: string,
  fileName: string,
  current: string,
): void {
  try {
    removePartialCopies(directory, fileName);
    // The copy of this migration stays even if the clock went backwards.
    const older = listCopies(directory, fileName)
      .filter((copy) => copy.name !== current)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    for (const { name } of older.slice(KEPT_COPIES - 1))
      unlinkSync(join(directory, name));
    syncDirectory(directory);
  } catch (error: unknown) {
    logCleanupFailure(error);
  }
}

/** Finished copies of exactly this database; regular files only. */
function listCopies(directory: string, fileName: string) {
  const pattern = new RegExp(
    `^${escapeRegExp(fileName)}\\.pre-migration-v(\\d+)-(\\d{8}T\\d{9}Z)\\.sqlite$`,
    'u',
  );
  return readdirSync(directory).flatMap((name) => {
    const match = pattern.exec(name);
    if (!match || !isRegularFile(join(directory, name))) return [];
    return [{ name, version: Number(match[1]), timestamp: match[2]! }];
  });
}

function removePartialCopies(directory: string, fileName: string): void {
  const pattern = new RegExp(
    `^${escapeRegExp(PARTIAL_PREFIX + fileName)}\\.[0-9a-f-]{36}${escapeRegExp(PARTIAL_SUFFIX)}(-journal|-wal|-shm)?$`,
    'u',
  );
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (pattern.test(name) && isRegularFile(path)) unlinkSync(path);
  }
}

function isRegularFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function sameContent(leftPath: string, rightPath: string): boolean {
  if (lstatSync(leftPath).size !== lstatSync(rightPath).size) return false;
  const left = openSync(leftPath, 'r');
  try {
    const right = openSync(rightPath, 'r');
    try {
      const leftChunk = Buffer.alloc(64 * 1024);
      const rightChunk = Buffer.alloc(leftChunk.length);
      for (;;) {
        const length = readSync(left, leftChunk);
        if (length === 0) return true;
        readSync(right, rightChunk, 0, length, null);
        if (
          !leftChunk.subarray(0, length).equals(rightChunk.subarray(0, length))
        )
          return false;
      }
    } finally {
      closeSync(right);
    }
  } finally {
    closeSync(left);
  }
}

function syncDirectory(directory: string): void {
  const descriptor = openSync(directory, 'r');
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function logCleanupFailure(error: unknown): void {
  console.error(
    formatSafeErrorForConsole('Pre-migration copy cleanup failed.', error),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
