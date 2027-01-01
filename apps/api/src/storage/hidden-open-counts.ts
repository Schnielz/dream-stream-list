import { readSessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';

/**
 * ADR-46 (#432): per account and stream "hide the open count". A row means
 * hidden; there is no revision (last write wins). Rows are removed only when
 * the stream is deleted or a membership ends, never by archiving or folder
 * moves.
 */

/** Uniform 404 for a foreign, unknown or deleted stream (ADR-46 §2). */
export class HiddenOpenCountNotFoundError extends Error {
  constructor() {
    super('Not found.');
    this.name = 'HiddenOpenCountNotFoundError';
  }
}

/** Filtered to live own memberships of non-deleted streams. */
function readHiddenIds(db: DatabaseConnection, userId: string): string[] {
  return db
    .prepare(
      `SELECT hidden_open_counts.stream_id
       FROM hidden_open_counts
       JOIN stream_members
         ON stream_members.stream_id = hidden_open_counts.stream_id
         AND stream_members.user_id = hidden_open_counts.user_id
       JOIN streams ON streams.id = hidden_open_counts.stream_id
       WHERE hidden_open_counts.user_id = ? AND streams.deleted_at IS NULL
       ORDER BY hidden_open_counts.stream_id`,
    )
    .pluck()
    .all(userId) as string[];
}

/** `GET /v1/hidden-open-counts`: `undefined` only for an invalid session. */
export function readHiddenOpenCountsForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    return account && readHiddenIds(db, account.userId);
  })();
}

/**
 * `PUT /v1/hidden-open-counts/:streamId`: sets the target state for any role
 * and answers with the complete list.
 */
export function putHiddenOpenCountForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  hidden: boolean,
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
      if (!membership) throw new HiddenOpenCountNotFoundError();
      if (!hidden) deleteHiddenOpenCountOfMember(db, streamId, account.userId);
      else
        db.prepare(
          `INSERT INTO hidden_open_counts (user_id, stream_id, hidden_at)
           VALUES (?, ?, ?) ON CONFLICT (user_id, stream_id) DO NOTHING`,
        ).run(account.userId, streamId, now);
      return readHiddenIds(db, account.userId);
    })
    .immediate();
}

/** Show again, or a membership ending, in the caller's transaction. */
export function deleteHiddenOpenCountOfMember(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  db.prepare(
    'DELETE FROM hidden_open_counts WHERE stream_id = ? AND user_id = ?',
  ).run(streamId, userId);
}

/** Every account's row of a stream being soft-deleted, same transaction. */
export function deleteHiddenOpenCountsOfStream(
  db: DatabaseConnection,
  streamId: string,
): void {
  db.prepare('DELETE FROM hidden_open_counts WHERE stream_id = ?').run(
    streamId,
  );
}
