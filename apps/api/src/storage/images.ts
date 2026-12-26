import { createHash, randomUUID } from 'node:crypto';
import {
  IMAGE_LIMITS,
  type ImageIndexResponse,
  type ImageMutationRequest,
  type OnlineResult,
} from '@dream-stream/contracts';
import {
  ImageIdInvariantError,
  ImageQuotaExceededError,
} from '../images/errors.js';
import {
  STREAM_SCOPE_SQL,
  streamScopeOf,
  streamScopeParameters,
  type AgentPrincipal,
} from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import {
  OnlineAccessError,
  OnlineConflict,
  assertValidContent,
  authorizeSession,
  dueColumns,
  dueRemindChangedAt,
  priceColumns,
  remindColumns,
} from './online.js';
import type { ScopedTokens } from './scoped.js';

/**
 * ADR-31 §3–§5, §8: image metadata in `entry_images` (schema 8). Every
 * rights check runs in the same transaction as the read or write it
 * guards; no hashing or network work happens under the write lock.
 */
export interface ImageRow {
  readonly id: string;
  readonly stream_id: string;
  readonly state: 'staged' | 'attached' | 'detached' | 'purged';
  readonly entry_id: string | null;
  readonly uploader_user_id: string;
  readonly position: number | null;
  readonly width: number;
  readonly height: number;
  readonly full_bytes: number;
  readonly thumb_bytes: number;
  readonly source_sha256: string;
  readonly created_at: string;
}

export type ImageAccessMode = 'read' | 'write';

function sessionUser(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string {
  const session = db
    .prepare(
      `SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
         AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
    )
    .get(sessionHash, now) as { user_id: string } | undefined;
  if (!session) throw new OnlineAccessError(401);
  return session.user_id;
}

/**
 * Session plus membership of a live stream; `write` needs owner/editor,
 * `read` any role (ADR-31 §5: `viewer` read-only). Throws 401/403.
 */
function authorizeImageAccess(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  mode: ImageAccessMode,
): string {
  const userId = sessionUser(db, sessionHash, now);
  const membership = db
    .prepare(
      `SELECT stream_members.role FROM stream_members JOIN streams ON streams.id = stream_members.stream_id
       WHERE stream_members.stream_id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
    )
    .get(streamId, userId) as { role: string } | undefined;
  if (!membership || (mode === 'write' && membership.role === 'viewer'))
    throw new OnlineAccessError(403);
  return userId;
}

export function authorizeImageUpload(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): string {
  return authorizeImageAccess(db, sessionHash, now, streamId, 'write');
}

export function findImage(
  db: DatabaseConnection,
  imageId: string,
): ImageRow | undefined {
  return db.prepare('SELECT * FROM entry_images WHERE id = ?').get(imageId) as
    ImageRow | undefined;
}

/**
 * `full_bytes + thumb_bytes` of every non-purged row of the uploader, plus
 * the bytes of image copies an item transfer of this account reserved but
 * has not recorded yet (#273, ADR-34 §4: copies count for the mover).
 */
export function imageQuotaUsed(db: DatabaseConnection, userId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE((SELECT SUM(full_bytes + thumb_bytes) FROM entry_images WHERE uploader_user_id = ? AND state <> 'purged'), 0)
        + COALESCE((SELECT SUM(reserved_bytes) FROM item_transfer_images WHERE user_id = ? AND state = 'reserved'), 0) AS used`,
    )
    .get(userId, userId) as { used: number };
  return row.used;
}

export interface StagedImageInput {
  readonly sessionHash: string;
  readonly now: string;
  readonly streamId: string;
  readonly imageId: string;
  readonly uploaderId: string;
  readonly width: number;
  readonly height: number;
  readonly fullBytes: number;
  readonly thumbBytes: number;
  readonly sourceSha256: string;
}

/**
 * ADR-31 §6 step 5: one `BEGIN IMMEDIATE` re-checks session, membership,
 * stream and quota, then inserts the `staged` row. The caller holds the ID
 * reservation, so a primary-key collision is an invariant violation.
 */
export function commitStagedImage(
  db: DatabaseConnection,
  input: StagedImageInput,
): void {
  db.transaction(() => {
    const userId = authorizeImageAccess(
      db,
      input.sessionHash,
      input.now,
      input.streamId,
      'write',
    );
    if (userId !== input.uploaderId) throw new OnlineAccessError(403);
    if (
      imageQuotaUsed(db, userId) + input.fullBytes + input.thumbBytes >
      IMAGE_LIMITS.quotaBytesPerAccount
    )
      throw new ImageQuotaExceededError();
    try {
      db.prepare(
        `INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at)
         VALUES (?, ?, 'staged', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.imageId,
        input.streamId,
        userId,
        input.width,
        input.height,
        input.fullBytes,
        input.thumbBytes,
        input.sourceSha256,
        input.now,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY'
      )
        throw new ImageIdInvariantError();
      throw error;
    }
  }).immediate();
}

export type ImageReadResult =
  { readonly kind: 'ok' } | { readonly kind: 'not_found' };

/**
 * One read: session, membership (any role) and the row's visibility –
 * `attached` at a live entry for every member, `staged` only for its
 * uploader; everything else is a uniform `not_found` (ADR-31 §5).
 */
export function readImageForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  imageId: string,
): ImageReadResult {
  return db.transaction(() => {
    const userId = authorizeImageAccess(db, sessionHash, now, streamId, 'read');
    const visible = db
      .prepare(
        `SELECT 1 FROM entry_images LEFT JOIN entries ON entries.id = entry_images.entry_id
         WHERE entry_images.id = ? AND entry_images.stream_id = ?
           AND ((entry_images.state = 'attached' AND entries.is_deleted = 0 AND entries.stream_id = entry_images.stream_id)
             OR (entry_images.state = 'staged' AND entry_images.uploader_user_id = ?)
             OR EXISTS (SELECT 1 FROM stream_icons JOIN streams ON streams.id = stream_icons.stream_id
                  WHERE stream_icons.image_id = entry_images.id AND stream_icons.stream_id = entry_images.stream_id
                    AND streams.deleted_at IS NULL))`,
      )
      .get(imageId, streamId, userId);
    return visible
      ? ({ kind: 'ok' } as const)
      : ({ kind: 'not_found' } as const);
  })();
}

export function readImageIndexForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): ImageIndexResponse {
  return db.transaction(() => {
    authorizeImageAccess(db, sessionHash, now, streamId, 'read');
    const stream = db
      .prepare(
        'SELECT CAST(revision AS TEXT) AS revision FROM streams WHERE id = ?',
      )
      .get(streamId) as { revision: string };
    return { revision: stream.revision, images: liveImageIndex(db, streamId) };
  })();
}

export type AgentImageResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'not_found' };

/**
 * The stream as `agent.entries` allows it: not deleted, a current membership
 * of the token's account and part of the token's selection (ADR-28 §3).
 * Returns the stream revision. Call inside the read transaction.
 */
function agentStreamRevision(
  db: DatabaseConnection,
  principal: AgentPrincipal,
  streamId: string,
): string | undefined {
  const stream = db
    .prepare(
      `SELECT CAST(streams.revision AS TEXT) AS revision
       FROM streams INNER JOIN stream_members ON stream_members.stream_id = streams.id
       WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL
         AND ${STREAM_SCOPE_SQL}`,
    )
    .get(
      streamId,
      principal.userId,
      ...streamScopeParameters(streamScopeOf(principal)),
    ) as { revision: string } | undefined;
  return stream?.revision;
}

/** `attached` at a live entry of the stream; no staged, no icon images. */
const LIVE_ATTACHED_IMAGES_SQL = `FROM entry_images JOIN entries ON entries.id = entry_images.entry_id
  WHERE entry_images.stream_id = ? AND entry_images.state = 'attached'
    AND entries.is_deleted = 0 AND entries.stream_id = entry_images.stream_id`;

function liveImageIndex(
  db: DatabaseConnection,
  streamId: string,
): ImageIndexResponse['images'] {
  return db
    .prepare(
      `SELECT entry_images.entry_id AS entryId, entry_images.id AS imageId, entry_images.position,
         entry_images.width, entry_images.height
       ${LIVE_ATTACHED_IMAGES_SQL}
       ORDER BY entries.created_at, entries.id, entry_images.position`,
    )
    .all(streamId) as ImageIndexResponse['images'];
}

/** ADR-31 §5 Phase 4 (#382). Call inside the token's read transaction. */
export function readImageForAgent(
  db: DatabaseConnection,
  principal: AgentPrincipal,
  streamId: string,
  imageId: string,
): AgentImageResult<null> {
  if (agentStreamRevision(db, principal, streamId) === undefined)
    return { kind: 'forbidden' };
  const visible = db
    .prepare(`SELECT 1 ${LIVE_ATTACHED_IMAGES_SQL} AND entry_images.id = ?`)
    .get(streamId, imageId);
  return visible ? { kind: 'ok', value: null } : { kind: 'not_found' };
}

export function readImageIndexForAgent(
  db: DatabaseConnection,
  principal: AgentPrincipal,
  streamId: string,
): AgentImageResult<ImageIndexResponse> {
  const revision = agentStreamRevision(db, principal, streamId);
  if (revision === undefined) return { kind: 'forbidden' };
  return {
    kind: 'ok',
    value: { revision, images: liveImageIndex(db, streamId) },
  };
}

/** Route marker keeps image receipts apart from the other routes. */
export function imageRequestDigest(input: ImageMutationRequest): string {
  return createHash('sha256')
    .update(`images:1\n${JSON.stringify(input)}`)
    .digest('hex');
}

/**
 * `POST …/image-mutations` (ADR-31 §4): MAC check and digest before the
 * lock; then one `BEGIN IMMEDIATE` with access (owner/editor) → receipt
 * replay → precondition (integers only) → domain → receipt. Every refusal
 * of the domain is a uniform `OnlineConflict` (409) without change.
 * `isReserved` is the in-memory reservation check: an ID the cleaner is
 * deleting right now can no longer be attached.
 */
export function mutateImages(
  db: DatabaseConnection,
  tokens: ScopedTokens,
  sessionHash: string,
  now: string,
  streamId: string,
  input: ImageMutationRequest,
  isReserved: (imageId: string) => boolean = () => false,
): OnlineResult {
  const { command, precondition } = input;
  if (command.kind === 'createWithImages')
    assertValidContent({ ...command, kind: 'create' });
  const digest = imageRequestDigest(input);
  const expectedEpoch =
    precondition.scope === 'epoch' ? precondition.epoch === tokens.epoch : null;
  const expectedRevision =
    precondition.scope === 'entries' && command.kind !== 'createWithImages'
      ? tokens.entryRevision(
          streamId,
          command.entryId,
          precondition.entries[command.entryId] ?? '',
        )
      : null;
  return db
    .transaction(() => {
      const { userId, order, actor } = authorizeSession(
        db,
        sessionHash,
        now,
        streamId,
      );
      const stored = db
        .prepare(
          'SELECT request_digest, result_json FROM online_results WHERE user_id = ? AND stream_id = ? AND actor_key = ? AND operation_id = ?',
        )
        .get(userId, streamId, actor.key, input.operationId) as
        { request_digest: string | null; result_json: string } | undefined;
      if (stored) {
        if (stored.request_digest !== null && stored.request_digest !== digest)
          throw new OnlineConflict('Operation ID reused');
        return JSON.parse(stored.result_json) as OnlineResult;
      }
      if (command.kind === 'createWithImages') {
        if (expectedEpoch !== true) throw new OnlineConflict('Stale epoch');
      } else {
        const entry = db
          .prepare(
            'SELECT changed_revision FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0',
          )
          .get(command.entryId, streamId) as
          { changed_revision: number } | undefined;
        if (
          expectedRevision === null ||
          entry?.changed_revision !== expectedRevision
        )
          throw new OnlineConflict('Stale entry');
      }
      // #273: copies of an item transfer are staged rows of the mover, but
      // only the transfer commit may attach them (ADR-34 §4).
      const takeStaged = db.prepare(
        `UPDATE entry_images SET state = 'attached', entry_id = ?, position = ?, attached_at = ?
         WHERE id = ? AND stream_id = ? AND uploader_user_id = ? AND state = 'staged'
           AND NOT EXISTS (SELECT 1 FROM item_transfer_images WHERE item_transfer_images.image_id = entry_images.id)
           AND NOT EXISTS (SELECT 1 FROM stream_icons WHERE stream_icons.image_id = entry_images.id)`,
      );
      const nextRevision = `(SELECT revision + 1 FROM streams WHERE id = ?)`;
      let orderChanged = false;
      if (command.kind === 'createWithImages') {
        const entryId = randomUUID();
        db.prepare(
          `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, price_amount_minor, price_currency, due_date, due_at, due_tz, remind_value, remind_unit, remind_tz, due_remind_changed_at, changed_revision, created_by_token_id, changed_by_token_id)
           VALUES (?, ?, 'item', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${nextRevision}, NULL, NULL)`,
        ).run(
          entryId,
          streamId,
          now,
          userId,
          command.content.text,
          Number(command.content.checked),
          ...priceColumns({ ...command, kind: 'create' }),
          ...dueColumns({ ...command, kind: 'create' }),
          // #262 (ADR-33 §1/§4): the shared reminder and its „scharf ab“
          // stamp are part of the item content like price and due.
          ...remindColumns({ ...command, kind: 'create' }),
          dueRemindChangedAt(db, streamId, { ...command, kind: 'create' }, now),
          streamId,
        );
        command.imageIds.forEach((imageId, position) => {
          if (
            isReserved(imageId) ||
            takeStaged.run(entryId, position, now, imageId, streamId, userId)
              .changes !== 1
          )
            throw new OnlineConflict('Image unavailable');
        });
        order.push(entryId);
        orderChanged = true;
      } else {
        const entry = db
          .prepare(
            'SELECT entry_type FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0',
          )
          .get(command.entryId, streamId) as { entry_type: string } | undefined;
        if (entry?.entry_type !== 'item')
          throw new OnlineConflict('Entry unavailable');
        if (command.kind === 'attach') {
          const used = (
            db
              .prepare(
                "SELECT position FROM entry_images WHERE entry_id = ? AND state = 'attached'",
              )
              .all(command.entryId) as { position: number }[]
          ).map((row) => row.position);
          const free = [...Array(IMAGE_LIMITS.maxImagesPerEntry).keys()].find(
            (position) => !used.includes(position),
          );
          if (free === undefined) throw new OnlineConflict('Too many images');
          if (
            isReserved(command.imageId) ||
            takeStaged.run(
              command.entryId,
              free,
              now,
              command.imageId,
              streamId,
              userId,
            ).changes !== 1
          )
            throw new OnlineConflict('Image unavailable');
        } else {
          const detached = db
            .prepare(
              `UPDATE entry_images SET state = 'detached', position = NULL, detached_at = ?
               WHERE id = ? AND stream_id = ? AND entry_id = ? AND state = 'attached'`,
            )
            .run(now, command.imageId, streamId, command.entryId);
          if (detached.changes !== 1)
            throw new OnlineConflict('Image unavailable');
        }
        db.prepare(
          `UPDATE entries SET changed_revision = ${nextRevision}, changed_by_token_id = NULL WHERE id = ? AND stream_id = ?`,
        ).run(streamId, command.entryId, streamId);
      }
      const next = randomUUID();
      db.prepare(
        'UPDATE streams SET precondition = ?, revision = revision + 1, order_revision = order_revision + ?, active_order_json = ? WHERE id = ?',
      ).run(next, orderChanged ? 1 : 0, JSON.stringify(order), streamId);
      const result: OnlineResult = {
        operationId: input.operationId,
        outcome: 'applied',
        precondition: next,
        undo: null,
      };
      db.prepare(
        'INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
      ).run(
        userId,
        streamId,
        actor.key,
        actor.tokenId,
        input.operationId,
        digest,
        JSON.stringify(result),
        `images:${command.kind}`,
        now,
      );
      return result;
    })
    .immediate();
}

// ---- Cleaner (ADR-31 §8): short statements, never network under a lock.

export interface ImageAddress {
  readonly id: string;
  readonly stream_id: string;
}

/**
 * ADR-38 §7 (#282 PR 2): skip rows a non-deleted stream's `stream_icons`
 * currently uses as its icon image — they survive the 24-h `staged`
 * expiry until replaced/removed or the stream is soft-deleted.
 */
const NOT_REFERENCED_AS_ICON = `NOT EXISTS (
  SELECT 1 FROM stream_icons JOIN streams ON streams.id = stream_icons.stream_id
  WHERE stream_icons.image_id = entry_images.id AND streams.deleted_at IS NULL)`;

export function listExpiredStagedImages(
  db: DatabaseConnection,
  createdBefore: string,
): ImageAddress[] {
  return db
    .prepare(
      `SELECT id, stream_id FROM entry_images WHERE state = 'staged' AND created_at < ? AND ${NOT_REFERENCED_AS_ICON} ORDER BY created_at LIMIT 500`,
    )
    .all(createdBefore) as ImageAddress[];
}

/** Only a still expired `staged` row; returns whether it was deleted. */
export function deleteExpiredStagedImage(
  db: DatabaseConnection,
  imageId: string,
  createdBefore: string,
): boolean {
  return db.transaction(() => {
    // ADR-38 §7: the icon of a soft-deleted stream still points at the row
    // (`ON DELETE RESTRICT`); release that reference first, otherwise the
    // delete fails on the foreign key in every cleaner run.
    db.prepare(
      `UPDATE stream_icons SET image_id = NULL
       WHERE image_id = ? AND stream_id IN (SELECT id FROM streams WHERE deleted_at IS NOT NULL)`,
    ).run(imageId);
    return (
      db
        .prepare(
          `DELETE FROM entry_images WHERE id = ? AND state = 'staged' AND created_at < ? AND ${NOT_REFERENCED_AS_ICON}`,
        )
        .run(imageId, createdBefore).changes === 1
    );
  })();
}

const PURGE_CONDITION = `(
  (entry_images.state = 'attached' AND (
     EXISTS (SELECT 1 FROM entries WHERE entries.id = entry_images.entry_id AND entries.is_deleted = 1 AND entries.deleted_at < @cutoff)
     OR EXISTS (SELECT 1 FROM streams WHERE streams.id = entry_images.stream_id AND streams.deleted_at IS NOT NULL AND streams.deleted_at < @cutoff)))
  OR (entry_images.state = 'detached' AND entry_images.detached_at < @cutoff))`;

export function listPurgeCandidates(
  db: DatabaseConnection,
  cutoff: string,
): ImageAddress[] {
  return db
    .prepare(
      `SELECT id, stream_id FROM entry_images WHERE ${PURGE_CONDITION} ORDER BY id LIMIT 500`,
    )
    .all({ cutoff }) as ImageAddress[];
}

/** After the objects are gone: tombstone row, quota freed. */
export function markImagePurged(
  db: DatabaseConnection,
  imageId: string,
  cutoff: string,
  now: string,
): boolean {
  return (
    db
      .prepare(
        `UPDATE entry_images SET state = 'purged', position = NULL, purged_at = @now
         WHERE id = @imageId AND ${PURGE_CONDITION}`,
      )
      .run({ imageId, cutoff, now }).changes === 1
  );
}

export function imageRowExists(
  db: DatabaseConnection,
  imageId: string,
  streamId: string,
): boolean {
  // #273: a reserved or copied transfer image is no orphan (ADR-34 §4),
  // also across restarts; `discarded` ones are.
  return !!db
    .prepare(
      `SELECT 1 FROM entry_images WHERE id = @imageId AND stream_id = @streamId
       UNION ALL SELECT 1 FROM item_transfer_images WHERE image_id = @imageId
         AND target_stream_id = @streamId AND state IN ('reserved', 'copied')`,
    )
    .get({ imageId, streamId });
}

/** Rows whose objects must exist (consistency count, ADR-31 §8). */
export function listImagesExpectingObjects(
  db: DatabaseConnection,
): ImageAddress[] {
  return db
    .prepare(
      "SELECT id, stream_id FROM entry_images WHERE state IN ('staged', 'attached', 'detached')",
    )
    .all() as ImageAddress[];
}
