import { randomUUID } from 'node:crypto';
import {
  DELETED_ENTRIES_LIMIT,
  type DeletedEntriesResponse,
  type RestoreEntryRequest,
} from '@dream-stream/contracts';
import type { DatabaseConnection } from './index.js';
import { authorizeSession, OnlineConflict } from './online.js';
import { NotFoundError } from './reminders.js';

/**
 * ADR-42 (#189): how long a deletion can be taken back. The image cleaner
 * purges with the same constant, so a restorable entry is always complete.
 */
export const DELETED_RETENTION_MILLISECONDS = 7 * 24 * 60 * 60 * 1_000;

/** Deletions strictly after this instant are restorable. */
const cutoffOf = (now: string) =>
  new Date(Date.parse(now) - DELETED_RETENTION_MILLISECONDS).toISOString();

/**
 * ADR-42 §1: a move (ADR-34) tombstones its source like a deletion; only the
 * transfer journal tells them apart.
 */
const MOVED = `EXISTS (
  SELECT 1 FROM item_transfers
  WHERE item_transfers.source_stream_id = entries.stream_id
    AND item_transfers.state = 'applied'
    AND item_transfers.finished_at = entries.deleted_at
    AND json_extract(item_transfers.plan_json, '$.includeSource') = 0
    AND EXISTS (
      SELECT 1 FROM json_each(item_transfers.plan_json, '$.entryIds')
      WHERE json_each.value = entries.id))`;

export function readDeletedEntriesForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): DeletedEntriesResponse {
  return db.transaction(() => {
    authorizeSession(db, sessionHash, now, streamId);
    const rows = db
      .prepare(
        `SELECT id, entry_type, text_content, deleted_at, changed_by_token_id,
           (SELECT COUNT(*) FROM entry_images
            WHERE entry_images.entry_id = entries.id
              AND entry_images.state = 'attached') AS image_count
         FROM entries
         WHERE stream_id = ? AND is_deleted = 1 AND deleted_at > ?
           AND text_content IS NOT NULL AND NOT ${MOVED}
         ORDER BY deleted_at DESC, rowid
         LIMIT ?`,
      )
      .all(streamId, cutoffOf(now), DELETED_ENTRIES_LIMIT + 1) as {
      id: string;
      entry_type: 'item' | 'heading';
      text_content: string;
      deleted_at: string;
      changed_by_token_id: string | null;
      image_count: number;
    }[];
    return {
      entries: rows.slice(0, DELETED_ENTRIES_LIMIT).map((row) => ({
        entryId: row.id,
        type: row.entry_type,
        text: row.text_content,
        deletedAt: row.deleted_at,
        byAgent: row.changed_by_token_id !== null,
        imageCount: row.image_count,
      })),
      truncated: rows.length > DELETED_ENTRIES_LIMIT,
    };
  })();
}

/**
 * ADR-42 §4: behind the nearest live predecessor of the order before the
 * deletion, else before the nearest live successor, else at the end.
 */
export function restoredOrder(
  order: readonly string[],
  snapshotOrder: readonly string[] | undefined,
  entryId: string,
): string[] {
  const restored = [...order];
  const at = snapshotOrder?.indexOf(entryId) ?? -1;
  let position = order.length;
  if (snapshotOrder && at >= 0) {
    const live = (id: string) => order.includes(id);
    const before = snapshotOrder.slice(0, at).reverse().find(live);
    const after = snapshotOrder.slice(at + 1).find(live);
    if (before !== undefined) position = order.indexOf(before) + 1;
    else if (after !== undefined) position = order.indexOf(after);
  }
  restored.splice(position, 0, entryId);
  return restored;
}

/** The order stored with the deletion's undo snapshot (ADR-42 §4). */
function orderBeforeDeletion(
  db: DatabaseConnection,
  streamId: string,
  entryId: string,
  deletedAt: string,
): string[] | undefined {
  const snapshots = db
    .prepare(
      `SELECT undo_json FROM online_results
       WHERE stream_id = ? AND created_at = ? AND undo_json IS NOT NULL`,
    )
    .pluck()
    .all(streamId, deletedAt) as string[];
  return snapshots
    .map(
      (json) =>
        JSON.parse(json) as {
          entryId?: string;
          entryIds?: string[];
          order: string[];
        },
    )
    .find(
      (snapshot) =>
        snapshot.entryId === entryId || snapshot.entryIds?.includes(entryId),
    )?.order;
}

/**
 * ADR-42 §3: one `BEGIN IMMEDIATE` transaction. A live entry answers success
 * without a write, so a lost response can be repeated safely.
 */
export function restoreDeletedEntryForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  { entryId, deletedAt }: RestoreEntryRequest,
): void {
  db.transaction(() => {
    const { order } = authorizeSession(db, sessionHash, now, streamId);
    const entry = db
      .prepare(
        `SELECT is_deleted, deleted_at, text_content, ${MOVED} AS moved
         FROM entries WHERE id = ? AND stream_id = ?`,
      )
      .get(entryId, streamId) as
      | {
          is_deleted: number;
          deleted_at: string | null;
          text_content: string | null;
          moved: number;
        }
      | undefined;
    if (!entry) throw new NotFoundError();
    if (!entry.is_deleted) return;
    if (
      entry.deleted_at !== deletedAt ||
      deletedAt <= cutoffOf(now) ||
      entry.text_content === null ||
      entry.moved
    )
      throw new OnlineConflict('Restore unavailable');
    db.prepare(
      `UPDATE entries SET is_deleted = 0, deleted_at = NULL,
         changed_by_token_id = NULL,
         changed_revision = (SELECT revision + 1 FROM streams WHERE id = ?)
       WHERE id = ? AND stream_id = ?`,
    ).run(streamId, entryId, streamId);
    db.prepare(
      `UPDATE streams SET precondition = ?, revision = revision + 1,
         order_revision = order_revision + 1, active_order_json = ?
       WHERE id = ?`,
    ).run(
      randomUUID(),
      JSON.stringify(
        restoredOrder(
          order,
          orderBeforeDeletion(db, streamId, entryId, deletedAt),
          entryId,
        ),
      ),
      streamId,
    );
  }).immediate();
}
