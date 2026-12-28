import { readSessionAccount } from './agent-tokens.js';
import { isArchivedFor } from './archived-streams.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';
import { PINNED_STREAM_LIMITS } from '@dream-stream/contracts';

/**
 * ADR-44 (#391): the account's personal stream pins. A row means "pinned";
 * there is no revision. A pin's level is the stream's current folder
 * assignment and is not stored, so every write that changes that level (or
 * archives, deletes or leaves the stream) removes the row in its own
 * transaction.
 */

/** Uniform 404 for a foreign, unknown or deleted stream (ADR-44 §2). */
export class PinnedStreamNotFoundError extends Error {
  constructor() {
    super('Not found.');
    this.name = 'PinnedStreamNotFoundError';
  }
}

export class PinLimitError extends Error {
  constructor() {
    super(
      `At most ${PINNED_STREAM_LIMITS.maxPerLevel} streams can be pinned per level.`,
    );
    this.name = 'PinLimitError';
  }
}

export class ArchivedStreamNotPinnableError extends Error {
  constructor() {
    super('An archived stream cannot be pinned.');
    this.name = 'ArchivedStreamNotPinnableError';
  }
}

/** Filtered to live own memberships of non-deleted streams. */
function readPinnedIds(db: DatabaseConnection, userId: string): string[] {
  return db
    .prepare(
      `SELECT pinned_streams.stream_id
       FROM pinned_streams
       JOIN stream_members
         ON stream_members.stream_id = pinned_streams.stream_id
         AND stream_members.user_id = pinned_streams.user_id
       JOIN streams ON streams.id = pinned_streams.stream_id
       WHERE pinned_streams.user_id = ? AND streams.deleted_at IS NULL
       ORDER BY pinned_streams.stream_id`,
    )
    .pluck()
    .all(userId) as string[];
}

/** Pins of the account on the level the stream is on right now. */
function countPinsOnLevelOf(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
): number {
  return db
    .prepare(
      `SELECT count(*)
       FROM pinned_streams
       LEFT JOIN folder_assignments
         ON folder_assignments.user_id = pinned_streams.user_id
         AND folder_assignments.stream_id = pinned_streams.stream_id
       WHERE pinned_streams.user_id = @userId
         AND folder_assignments.folder_id IS (
           SELECT folder_id FROM folder_assignments
           WHERE user_id = @userId AND stream_id = @streamId)`,
    )
    .pluck()
    .get({ userId, streamId }) as number;
}

/** `GET /v1/pinned-streams`: `undefined` only for an invalid session. */
export function readPinnedStreamsForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    return account && readPinnedIds(db, account.userId);
  })();
}

/**
 * `PUT /v1/pinned-streams/:streamId`: sets the target state for any role and
 * answers with the complete list. The limit is checked in the same write
 * transaction as the insert.
 */
export function putPinnedStreamForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  pinned: boolean,
): string[] {
  return db
    .transaction(() => {
      const account = readSessionAccount(db, sessionHash, now);
      if (!account) throw new OnlineAccessError(401);
      const membership = db
        .prepare(
          `SELECT 1 FROM stream_members
           JOIN streams ON streams.id = stream_members.stream_id
           WHERE stream_members.stream_id = ? AND stream_members.user_id = ?
             AND streams.deleted_at IS NULL`,
        )
        .get(streamId, account.userId);
      if (!membership) throw new PinnedStreamNotFoundError();
      if (!pinned) deletePinOfMember(db, streamId, account.userId);
      else {
        if (isArchivedFor(db, account.userId, streamId))
          throw new ArchivedStreamNotPinnableError();
        const existing = db
          .prepare(
            'SELECT 1 FROM pinned_streams WHERE user_id = ? AND stream_id = ?',
          )
          .get(account.userId, streamId);
        if (!existing) {
          if (
            countPinsOnLevelOf(db, account.userId, streamId) >=
            PINNED_STREAM_LIMITS.maxPerLevel
          )
            throw new PinLimitError();
          db.prepare(
            'INSERT INTO pinned_streams (user_id, stream_id, pinned_at) VALUES (?, ?, ?)',
          ).run(account.userId, streamId, now);
        }
      }
      return readPinnedIds(db, account.userId);
    })
    .immediate();
}

/** Level change, archive or membership end, in the caller's transaction. */
export function deletePinOfMember(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  db.prepare(
    'DELETE FROM pinned_streams WHERE stream_id = ? AND user_id = ?',
  ).run(streamId, userId);
}

/** Folder delete: before its assignments are removed, same transaction. */
export function deletePinsOfFolder(
  db: DatabaseConnection,
  folderId: string,
  userId: string,
): void {
  db.prepare(
    `DELETE FROM pinned_streams
     WHERE user_id = @userId AND stream_id IN (
       SELECT stream_id FROM folder_assignments
       WHERE user_id = @userId AND folder_id = @folderId)`,
  ).run({ userId, folderId });
}

/** Every account's pin of a stream being soft-deleted, same transaction. */
export function deletePinsOfStream(
  db: DatabaseConnection,
  streamId: string,
): void {
  db.prepare('DELETE FROM pinned_streams WHERE stream_id = ?').run(streamId);
}
