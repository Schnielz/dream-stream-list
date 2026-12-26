import { readSessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';

/**
 * ADR-40 (#284): the account's personal stream archive. A row means
 * "archived"; there is no revision, the last write of the target state wins.
 * The write re-checks session and membership in one `BEGIN IMMEDIATE`
 * transaction.
 */

/** Uniform 404 for a foreign, unknown or deleted stream (ADR-40 §2). */
export class ArchivedStreamNotFoundError extends Error {
  constructor() {
    super('Not found.');
    this.name = 'ArchivedStreamNotFoundError';
  }
}

/** ADR-40 §2: the app falls back to the standard stream at start. */
export class StandardStreamNotArchivableError extends Error {
  constructor() {
    super('The standard stream cannot be archived.');
    this.name = 'StandardStreamNotArchivableError';
  }
}

/** Filtered to live own memberships of non-deleted streams (ADR-40 §1). */
function readArchivedIds(db: DatabaseConnection, userId: string): string[] {
  return db
    .prepare(
      `SELECT archived_streams.stream_id
       FROM archived_streams
       JOIN stream_members
         ON stream_members.stream_id = archived_streams.stream_id
         AND stream_members.user_id = archived_streams.user_id
       JOIN streams ON streams.id = archived_streams.stream_id
       WHERE archived_streams.user_id = ? AND streams.deleted_at IS NULL
       ORDER BY archived_streams.stream_id`,
    )
    .pluck()
    .all(userId) as string[];
}

/** `GET /v1/archived-streams`: `undefined` only for an invalid session. */
export function readArchivedStreamsForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    return account && readArchivedIds(db, account.userId);
  })();
}

/**
 * `PUT /v1/archived-streams/:streamId`: sets the target state for any role
 * and answers with the complete list. Archiving again keeps `archived_at`.
 */
export function putArchivedStreamForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  archived: boolean,
): string[] {
  return db
    .transaction(() => {
      const account = readSessionAccount(db, sessionHash, now);
      if (!account) throw new OnlineAccessError(401);
      const membership = db
        .prepare(
          `SELECT users.standard_stream_id AS standard_stream_id
           FROM stream_members
           JOIN streams ON streams.id = stream_members.stream_id
           JOIN users ON users.id = stream_members.user_id
           WHERE stream_members.stream_id = ? AND stream_members.user_id = ?
             AND streams.deleted_at IS NULL`,
        )
        .get(streamId, account.userId) as
        { standard_stream_id: string | null } | undefined;
      if (!membership) throw new ArchivedStreamNotFoundError();
      if (!archived) deleteArchiveOfMember(db, streamId, account.userId);
      else if (membership.standard_stream_id === streamId)
        throw new StandardStreamNotArchivableError();
      else
        db.prepare(
          `INSERT INTO archived_streams (user_id, stream_id, archived_at)
           VALUES (?, ?, ?) ON CONFLICT (user_id, stream_id) DO NOTHING`,
        ).run(account.userId, streamId, now);
      return readArchivedIds(db, account.userId);
    })
    .immediate();
}

/** Restore, or a membership ending, in the caller's transaction. */
export function deleteArchiveOfMember(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  db.prepare(
    'DELETE FROM archived_streams WHERE stream_id = ? AND user_id = ?',
  ).run(streamId, userId);
}

/** Every account's row of a stream being soft-deleted, same transaction. */
export function deleteArchiveOfStream(
  db: DatabaseConnection,
  streamId: string,
): void {
  db.prepare('DELETE FROM archived_streams WHERE stream_id = ?').run(streamId);
}

/** ADR-40 §3: reminders are muted for an account that archived the stream. */
export function isArchivedFor(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
): boolean {
  return (
    db
      .prepare(
        'SELECT 1 FROM archived_streams WHERE user_id = ? AND stream_id = ?',
      )
      .get(userId, streamId) !== undefined
  );
}
