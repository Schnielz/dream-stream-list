import {
  FOLDER_LIMITS,
  type Folder,
  type FolderAssignment,
  type FolderState,
} from '@dream-stream/contracts';
import { readSessionAccount, type SessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';
import { deletePinOfMember, deletePinsOfFolder } from './pinned-streams.js';

/**
 * ADR-36 (#283 part 2): personal, account-scoped stream folders. Every
 * transition runs in one `BEGIN IMMEDIATE` transaction that re-checks the
 * session, applies the write and re-reads the resulting state, so the
 * caller always gets a consistent `FolderState` back. There is no receipt:
 * idempotency is target-state equality (ADR-36 §2), checked before the
 * revision so a retry after an unclear outcome never needs a second round
 * trip with a fresh revision.
 */

/** Uniform 404 for an unknown or foreign stream/folder ID (ADR-36 §2). */
export class FolderNotFoundError extends Error {
  constructor() {
    super('Not found.');
    this.name = 'FolderNotFoundError';
  }
}

export type FolderMutationResult =
  | { readonly ok: true; readonly state: FolderState }
  | { readonly ok: false; readonly state: FolderState };

function requireSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): SessionAccount {
  const account = readSessionAccount(db, sessionHash, now);
  if (!account) throw new OnlineAccessError(401);
  return account;
}

function revisionOf(db: DatabaseConnection, userId: string): number {
  const row = db
    .prepare('SELECT revision FROM folder_state WHERE user_id = ?')
    .get(userId) as { revision: number } | undefined;
  return row?.revision ?? 0;
}

/** Creates the account's folder-state row on first write only. */
function ensureFolderStateRow(db: DatabaseConnection, userId: string): void {
  db.prepare(
    'INSERT INTO folder_state (user_id, revision) VALUES (?, 0) ON CONFLICT (user_id) DO NOTHING',
  ).run(userId);
}

function bumpRevision(db: DatabaseConnection, userId: string): void {
  db.prepare(
    'UPDATE folder_state SET revision = revision + 1 WHERE user_id = ?',
  ).run(userId);
}

function readFolders(db: DatabaseConnection, userId: string): Folder[] {
  return (
    db
      .prepare(
        'SELECT id, name, created_at FROM folders WHERE user_id = ? ORDER BY created_at, id',
      )
      .all(userId) as { id: string; name: string; created_at: string }[]
  ).map((row) => ({
    folderId: row.id,
    name: row.name,
    createdAt: row.created_at,
  }));
}

/**
 * ADR-36 §1: assignments are filtered to live own memberships of
 * non-deleted streams. Combined with transactional cleanup on membership
 * end and stream deletion, a stale row (should not exist) is never read.
 */
function readAssignments(
  db: DatabaseConnection,
  userId: string,
): FolderAssignment[] {
  return (
    db
      .prepare(
        `SELECT folder_assignments.stream_id, folder_assignments.folder_id
         FROM folder_assignments
         JOIN stream_members
           ON stream_members.stream_id = folder_assignments.stream_id
           AND stream_members.user_id = folder_assignments.user_id
         JOIN streams ON streams.id = folder_assignments.stream_id
         WHERE folder_assignments.user_id = ? AND streams.deleted_at IS NULL
         ORDER BY folder_assignments.stream_id`,
      )
      .all(userId) as { stream_id: string; folder_id: string }[]
  ).map((row) => ({ streamId: row.stream_id, folderId: row.folder_id }));
}

function readState(db: DatabaseConnection, userId: string): FolderState {
  return {
    revision: String(revisionOf(db, userId)),
    folders: readFolders(db, userId),
    assignments: readAssignments(db, userId),
  };
}

/** `GET /v1/folders`: `undefined` only when the session itself is invalid. */
export function readFolderStateForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): FolderState | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    return readState(db, account.userId);
  })();
}

/**
 * `PUT /v1/folders/:folderId`: create (new ID) or rename (existing ID).
 * Idempotent when the folder already has exactly this name (ADR-36 §2);
 * otherwise a stale revision or the 50-folder limit both answer with the
 * unchanged current state (`ok: false`) so the caller replies `409`.
 */
export function putFolderForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  folderId: string,
  name: string,
  revision: string,
): FolderMutationResult {
  return db
    .transaction(() => {
      const account = requireSession(db, sessionHash, now);
      ensureFolderStateRow(db, account.userId);
      const state = readState(db, account.userId);
      const existing = state.folders.find((f) => f.folderId === folderId);
      if (existing && existing.name === name) return { ok: true, state };
      if (state.revision !== revision) return { ok: false, state };
      if (!existing && state.folders.length >= FOLDER_LIMITS.maxFolders)
        return { ok: false, state };
      if (existing) {
        db.prepare(
          'UPDATE folders SET name = ? WHERE id = ? AND user_id = ?',
        ).run(name, folderId, account.userId);
      } else {
        db.prepare(
          'INSERT INTO folders (id, user_id, name, created_at) VALUES (?, ?, ?, ?)',
        ).run(folderId, account.userId, name, now);
      }
      bumpRevision(db, account.userId);
      return { ok: true, state: readState(db, account.userId) };
    })
    .immediate();
}

/**
 * `DELETE /v1/folders/:folderId`: removes the folder and its assignments;
 * contained streams are not touched. Idempotent when already gone.
 */
export function deleteFolderForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  folderId: string,
  revision: string,
): FolderMutationResult {
  return db
    .transaction(() => {
      const account = requireSession(db, sessionHash, now);
      ensureFolderStateRow(db, account.userId);
      const state = readState(db, account.userId);
      const existing = state.folders.find((f) => f.folderId === folderId);
      if (!existing) return { ok: true, state };
      if (state.revision !== revision) return { ok: false, state };
      // ADR-44 §1: the contained streams change level, so their pins end.
      deletePinsOfFolder(db, folderId, account.userId);
      db.prepare(
        'DELETE FROM folder_assignments WHERE folder_id = ? AND user_id = ?',
      ).run(folderId, account.userId);
      db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(
        folderId,
        account.userId,
      );
      bumpRevision(db, account.userId);
      return { ok: true, state: readState(db, account.userId) };
    })
    .immediate();
}

/**
 * `PUT /v1/folder-assignments/:streamId`: assign, move or clear
 * (`folderId: null`). The stream must have a live own membership (any
 * role, including `viewer`); the target folder, if given, must belong to
 * the account. Either miss answers `404` before any revision check.
 */
export function putFolderAssignmentForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  folderId: string | null,
  revision: string,
): FolderMutationResult {
  return db
    .transaction(() => {
      const account = requireSession(db, sessionHash, now);
      const membership = db
        .prepare(
          `SELECT 1 FROM stream_members
         JOIN streams ON streams.id = stream_members.stream_id
         WHERE stream_members.stream_id = ? AND stream_members.user_id = ?
           AND streams.deleted_at IS NULL`,
        )
        .get(streamId, account.userId);
      if (!membership) throw new FolderNotFoundError();
      if (folderId !== null) {
        const folder = db
          .prepare('SELECT 1 FROM folders WHERE id = ? AND user_id = ?')
          .get(folderId, account.userId);
        if (!folder) throw new FolderNotFoundError();
      }
      ensureFolderStateRow(db, account.userId);
      const current = db
        .prepare(
          'SELECT folder_id FROM folder_assignments WHERE user_id = ? AND stream_id = ?',
        )
        .get(account.userId, streamId) as { folder_id: string } | undefined;
      const currentFolderId = current?.folder_id ?? null;
      if (currentFolderId === folderId)
        return { ok: true, state: readState(db, account.userId) };
      const revisionNow = String(revisionOf(db, account.userId));
      if (revisionNow !== revision)
        return { ok: false, state: readState(db, account.userId) };
      if (folderId === null) {
        db.prepare(
          'DELETE FROM folder_assignments WHERE user_id = ? AND stream_id = ?',
        ).run(account.userId, streamId);
      } else {
        db.prepare(
          `INSERT INTO folder_assignments (user_id, stream_id, folder_id) VALUES (?, ?, ?)
         ON CONFLICT (user_id, stream_id) DO UPDATE SET folder_id = excluded.folder_id`,
        ).run(account.userId, streamId, folderId);
      }
      // ADR-44 §1: only reached when the level really changes.
      deletePinOfMember(db, streamId, account.userId);
      bumpRevision(db, account.userId);
      return { ok: true, state: readState(db, account.userId) };
    })
    .immediate();
}

/**
 * ADR-36 §1: ends every folder assignment of one membership in the
 * caller's transaction (membership end, or the account leaving/removed).
 * Rejoining never restores it (the row is gone, not merely filtered).
 */
export function deleteFolderAssignmentsOfMember(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  db.prepare(
    'DELETE FROM folder_assignments WHERE stream_id = ? AND user_id = ?',
  ).run(streamId, userId);
}

/**
 * ADR-36 §1: ends every account's assignment of a stream that is being
 * soft-deleted, in the same transaction as the delete itself.
 */
export function deleteFolderAssignmentsOfStream(
  db: DatabaseConnection,
  streamId: string,
): void {
  db.prepare('DELETE FROM folder_assignments WHERE stream_id = ?').run(
    streamId,
  );
}
