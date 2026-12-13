import type { StreamIcon } from '@dream-stream/contracts';
import { readSessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';

/**
 * ADR-38 (#282 PR 1): one shared icon (emoji + colour) per stream, written
 * by the owner only, visible to every live member. No revision: `PUT` sets
 * the target state and `DELETE` of a missing icon both answer `204`, so a
 * retry after an unclear outcome is always safe (ADR-38 §3).
 */

/** Uniform 404 for a non-member, unknown or soft-deleted stream (ADR-38 §3). */
export class StreamIconNotFoundError extends Error {
  constructor() {
    super('Not found.');
    this.name = 'StreamIconNotFoundError';
  }
}

function requireSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string {
  const account = readSessionAccount(db, sessionHash, now);
  if (!account) throw new OnlineAccessError(401);
  return account.userId;
}

/**
 * Owner-only write access (#282 leaf 1 stop condition): `404` unless the
 * caller has a live membership of any role, `403` when a member but not
 * the owner. Checked inside the caller's write transaction.
 */
function requireOwnerWriteAccess(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): string {
  const userId = requireSession(db, sessionHash, now);
  const membership = db
    .prepare(
      `SELECT stream_members.role FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
       WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
    )
    .get(streamId, userId) as { role: string } | undefined;
  if (!membership) throw new StreamIconNotFoundError();
  if (membership.role !== 'owner') throw new OnlineAccessError(403);
  return userId;
}

function readIcons(db: DatabaseConnection, userId: string): StreamIcon[] {
  return (
    db
      .prepare(
        `SELECT stream_icons.stream_id, stream_icons.emoji, stream_icons.color
         FROM stream_icons
         JOIN stream_members
           ON stream_members.stream_id = stream_icons.stream_id
           AND stream_members.user_id = ?
         JOIN streams ON streams.id = stream_icons.stream_id
         WHERE streams.deleted_at IS NULL
         ORDER BY stream_icons.stream_id`,
      )
      .all(userId) as {
      stream_id: string;
      emoji: string | null;
      color: StreamIcon['color'];
    }[]
  ).map((row) => ({
    streamId: row.stream_id,
    emoji: row.emoji,
    color: row.color,
  }));
}

/** `GET /v1/stream-icons`: `undefined` only when the session itself is invalid. */
export function readStreamIconsForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): StreamIcon[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    return readIcons(db, account.userId);
  })();
}

/**
 * `PUT /v1/stream-icons/:streamId`: sets or changes the icon, idempotent
 * when called with the same value twice. Owner-only (ADR-38 §3).
 */
export function putStreamIconForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  emoji: string | null,
  color: StreamIcon['color'],
): StreamIcon {
  return db
    .transaction(() => {
      const userId = requireOwnerWriteAccess(db, sessionHash, now, streamId);
      db.prepare(
        `INSERT INTO stream_icons (stream_id, emoji, color, updated_at, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (stream_id) DO UPDATE SET
           emoji = excluded.emoji,
           color = excluded.color,
           updated_at = excluded.updated_at,
           updated_by_user_id = excluded.updated_by_user_id`,
      ).run(streamId, emoji, color, now, userId);
      return { streamId, emoji, color };
    })
    .immediate();
}

/**
 * `DELETE /v1/stream-icons/:streamId`: removes the icon, idempotent when
 * already gone. Owner-only (ADR-38 §3).
 */
export function deleteStreamIconForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): void {
  db.transaction(() => {
    requireOwnerWriteAccess(db, sessionHash, now, streamId);
    db.prepare('DELETE FROM stream_icons WHERE stream_id = ?').run(streamId);
  }).immediate();
}
