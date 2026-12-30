import {
  STREAM_PREVIEW_LIMITS,
  type StreamPreview,
} from '@dream-stream/contracts';
import { readSessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';

/**
 * ADR-45 §1: one statement for all streams of the account (no query per
 * stream). The only parameter is the account. `newest` is the live item with
 * the latest `created_at`; the entry ID breaks ties. Both entry lookups use
 * the `stream_id` prefix of `entries_by_stream_changed_revision`.
 */
export const STREAM_PREVIEWS_SQL = `
  SELECT streams.id AS stream_id,
    (SELECT count(*) FROM entries AS open
     WHERE open.stream_id = streams.id AND open.is_deleted = 0
       AND open.entry_type = 'item' AND open.is_completed = 0) AS open_count,
    last.text_content AS text,
    last.creator_user_id = stream_members.user_id AS self,
    users.username
  FROM stream_members
  JOIN streams ON streams.id = stream_members.stream_id
  LEFT JOIN entries AS last ON last.id = (
    SELECT newest.id FROM entries AS newest
    WHERE newest.stream_id = streams.id AND newest.is_deleted = 0
      AND newest.entry_type = 'item'
    ORDER BY newest.created_at DESC, newest.id DESC LIMIT 1)
  LEFT JOIN users ON users.id = last.creator_user_id
  WHERE stream_members.user_id = ? AND streams.deleted_at IS NULL
  ORDER BY streams.id`;

interface PreviewRow {
  stream_id: string;
  open_count: number;
  text: string | null;
  self: number | null;
  username: string | null;
}

/** Whole code points only; the first slice bounds the work on long texts. */
const cut = (text: string): string =>
  Array.from(text.slice(0, STREAM_PREVIEW_LIMITS.textCodePoints * 2))
    .slice(0, STREAM_PREVIEW_LIMITS.textCodePoints)
    .join('');

/**
 * `GET /v1/stream-previews`: `undefined` only for an invalid session. `self`
 * follows `include=creators` (#232): an own agent token writes as its
 * account, and a creator who left keeps their username.
 */
export function readStreamPreviewsForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): StreamPreview[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    const rows = db
      .prepare(STREAM_PREVIEWS_SQL)
      .all(account.userId) as PreviewRow[];
    return rows.map((row) => ({
      streamId: row.stream_id,
      openCount: row.open_count,
      last:
        row.text === null
          ? null
          : { text: cut(row.text), by: row.self === 1 ? null : row.username },
    }));
  })();
}
