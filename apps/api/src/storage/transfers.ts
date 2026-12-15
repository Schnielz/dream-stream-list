import {
  IMAGE_LIMITS,
  type ItemTransferPrepareRequest,
  type OnlineResult,
} from '@dream-stream/contracts';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError, authorizeSession } from './online.js';
import { imageQuotaUsed } from './images.js';

/**
 * #273 (ADR-34): the item transfer journal (schema 10) and the one atomic
 * commit. Every function is one short `BEGIN IMMEDIATE` transaction with
 * reads, integer/string comparisons and writes only: digests, MACs, UUIDs
 * and `media` work happen in the caller before or between them.
 *
 * Identity: `(user_id, source_stream_id, '', operation_id)` – exactly the key
 * of the receipt in `online_results`. The final receipt is a minimal
 * `OnlineResult` (`undo: null`, `command_kind = 'transfer'`), so the generic
 * resolve answers it unchanged. Whatever seals the key (generic resolve,
 * transfer resolve/abort, expiry, writer restart, a definitive failure)
 * cancels an open plan in the same transaction; a later commit never applies.
 */
export const TRANSFER_COMMAND_KIND = 'transfer';
const APP_ACTOR_KEY = '';

export interface TransferKey {
  readonly userId: string;
  readonly sourceStreamId: string;
  readonly operationId: string;
}

/** Only IDs, revisions and the mover's own reminder values; never texts. */
export interface TransferPlan {
  readonly v: 1;
  /** Selected items in source order. */
  readonly entryIds: readonly string[];
  readonly includeSource: boolean;
  readonly sourceOrderRevision: number;
  readonly entryRevisions: Readonly<Record<string, number>>;
  readonly targets: readonly {
    readonly streamId: string;
    readonly precondition: string;
    /** New item IDs, index-aligned with `entryIds`. */
    readonly entryIds: readonly string[];
  }[];
  /** The mover's own personal reminder per entry (`null`: none). */
  readonly ownReminders: Readonly<
    Record<string, { value: number; unit: string; zone: string } | null>
  >;
}

/** Objects of a discarded copy: removed best effort, else orphan sweep. */
export interface ImageAddress {
  readonly streamId: string;
  readonly imageId: string;
}

export interface PlannedCopy {
  readonly imageId: string;
  readonly targetStreamId: string;
  readonly sourceImageId: string;
}

/** What the client claimed to have read, MAC-checked before the lock. */
export interface ExpectedSource {
  /** `null`: the token is not ours (other epoch/stream, tampered). */
  readonly orderRevision: number | null;
  readonly entryRevisions: ReadonlyMap<string, number | null>;
}

export interface BeginTransferInput {
  readonly sessionHash: string;
  readonly now: string;
  readonly sourceStreamId: string;
  readonly request: ItemTransferPrepareRequest;
  readonly digest: string;
  readonly epoch: string;
  readonly prepareToken: string;
  readonly expiresAt: string;
  readonly expected: ExpectedSource;
  /** Pre-generated IDs, never generated under the lock. */
  readonly newEntryIds: readonly string[];
  readonly newImageIds: readonly string[];
}

export type BeginTransferOutcome =
  | { readonly kind: 'final'; readonly outcome: 'applied' | 'cancelled' }
  | {
      readonly kind: 'prepared';
      readonly prepareToken: string;
      readonly expiresAt: string;
      readonly imageCopies: number;
    }
  | {
      readonly kind: 'copy';
      readonly key: TransferKey;
      readonly prepareToken: string;
      readonly expiresAt: string;
      readonly copies: readonly PlannedCopy[];
    }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'quota' };

export type CommitTransferOutcome =
  | { readonly kind: 'applied'; readonly targetStreamIds: readonly string[] }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'conflict'; readonly discarded: readonly ImageAddress[] }
  | { readonly kind: 'forbidden'; readonly discarded: readonly ImageAddress[] }
  | { readonly kind: 'quota'; readonly discarded: readonly ImageAddress[] };

interface JournalRow {
  readonly request_digest: string;
  readonly state: 'preparing' | 'prepared' | 'applied' | 'cancelled';
  readonly writer_epoch: string;
  readonly prepare_token: string;
  readonly plan_json: string;
  readonly expires_at: string;
}

interface ReceiptRow {
  readonly request_digest: string | null;
  readonly command_kind: string | null;
}

interface SourceEntryRow {
  readonly id: string;
  readonly entry_type: string;
  readonly changed_revision: number;
  readonly text_content: string;
  readonly is_completed: number;
  readonly price_amount_minor: number | null;
  readonly price_currency: string | null;
  readonly due_date: string | null;
  readonly due_at: string | null;
  readonly due_tz: string | null;
  readonly remind_value: number | null;
  readonly remind_unit: string | null;
  readonly remind_tz: string | null;
}

interface StreamRow {
  readonly precondition: string;
  readonly revision: number;
  readonly order_revision: number;
  readonly active_order_json: string;
}

const keyArgs = (key: TransferKey) =>
  [key.userId, key.sourceStreamId, APP_ACTOR_KEY, key.operationId] as const;
const KEY_SQL =
  'user_id = ? AND source_stream_id = ? AND actor_key = ? AND operation_id = ?';

function readJournal(
  db: DatabaseConnection,
  key: TransferKey,
): JournalRow | undefined {
  return db
    .prepare(
      `SELECT request_digest, state, writer_epoch, prepare_token, plan_json, expires_at FROM item_transfers WHERE ${KEY_SQL}`,
    )
    .get(...keyArgs(key)) as JournalRow | undefined;
}

function readReceipt(
  db: DatabaseConnection,
  key: TransferKey,
): ReceiptRow | undefined {
  return db
    .prepare(
      'SELECT request_digest, command_kind FROM online_results WHERE user_id = ? AND stream_id = ? AND actor_key = ? AND operation_id = ?',
    )
    .get(...keyArgs(key)) as ReceiptRow | undefined;
}

/** A transfer receipt of exactly this envelope means: applied. */
function receiptOutcome(
  receipt: ReceiptRow,
  digest: string | null,
): 'applied' | 'cancelled' | 'conflict' {
  if (receipt.command_kind === TRANSFER_COMMAND_KIND)
    return digest === null || receipt.request_digest === digest
      ? 'applied'
      : 'conflict';
  // Sealed by a resolve (digest NULL) or used by another command.
  return receipt.request_digest === null ? 'cancelled' : 'conflict';
}

/** Live stream and owner/editor membership; else uniform `null`. */
function writableStream(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
): StreamRow | null {
  const row = db
    .prepare(
      `SELECT streams.precondition, streams.revision, streams.order_revision, streams.active_order_json, stream_members.role
       FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
       WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
    )
    .get(streamId, userId) as (StreamRow & { role: string }) | undefined;
  return row && (row.role === 'owner' || row.role === 'editor') ? row : null;
}

function currentReminders(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
  entryIds: readonly string[],
): Record<string, { value: number; unit: string; zone: string } | null> {
  const read = db.prepare(
    'SELECT before_value, before_unit, zone FROM personal_reminders WHERE user_id = ? AND entry_id = ? AND stream_id = ?',
  );
  const reminders: Record<
    string,
    { value: number; unit: string; zone: string } | null
  > = {};
  for (const entryId of entryIds) {
    const row = read.get(userId, entryId, streamId) as
      { before_value: number; before_unit: string; zone: string } | undefined;
    reminders[entryId] = row
      ? { value: row.before_value, unit: row.before_unit, zone: row.zone }
      : null;
  }
  return reminders;
}

function sameReminder(
  a: { value: number; unit: string; zone: string } | null | undefined,
  b: { value: number; unit: string; zone: string } | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return a.value === b.value && a.unit === b.unit && a.zone === b.zone;
}

/**
 * Seals the key inside the caller's transaction: an open plan becomes
 * `cancelled`, its staged copies leave `entry_images` (quota freed) and every
 * not yet published copy is `discarded`; a cancelled receipt is written
 * unless one exists. Returns the objects that may exist for removal.
 */
export function sealTransfer(
  db: DatabaseConnection,
  key: TransferKey,
  now: string,
): ImageAddress[] {
  const closed = db
    .prepare(
      `UPDATE item_transfers SET state = 'cancelled', finished_at = ? WHERE ${KEY_SQL} AND state IN ('preparing', 'prepared')`,
    )
    .run(now, ...keyArgs(key));
  const stream = db
    .prepare('SELECT precondition FROM streams WHERE id = ?')
    .get(key.sourceStreamId) as { precondition: string } | undefined;
  if (stream) {
    const result: OnlineResult = {
      operationId: key.operationId,
      outcome: 'cancelled',
      precondition: stream.precondition,
      undo: null,
    };
    db.prepare(
      `INSERT OR IGNORE INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
       VALUES (?, ?, ?, NULL, ?, NULL, ?, NULL, 'resolve', ?)`,
    ).run(
      key.userId,
      key.sourceStreamId,
      APP_ACTOR_KEY,
      key.operationId,
      JSON.stringify(result),
      now,
    );
  }
  if (closed.changes === 0) return [];
  const open = db
    .prepare(
      `SELECT image_id, target_stream_id, state FROM item_transfer_images WHERE ${KEY_SQL} AND state IN ('reserved', 'copied')`,
    )
    .all(...keyArgs(key)) as {
    image_id: string;
    target_stream_id: string;
    state: string;
  }[];
  const dropStaged = db.prepare(
    `DELETE FROM entry_images WHERE id = ? AND stream_id = ? AND state = 'staged'
     AND NOT EXISTS (SELECT 1 FROM stream_icons JOIN streams ON streams.id = stream_icons.stream_id
       WHERE stream_icons.image_id = entry_images.id AND streams.deleted_at IS NULL)`,
  );
  for (const image of open)
    if (image.state === 'copied')
      dropStaged.run(image.image_id, image.target_stream_id);
  db.prepare(
    `UPDATE item_transfer_images SET state = 'discarded' WHERE ${KEY_SQL} AND state IN ('reserved', 'copied')`,
  ).run(...keyArgs(key));
  return open.map((image) => ({
    streamId: image.target_stream_id,
    imageId: image.image_id,
  }));
}

/**
 * `prepare`, first transaction: access, receipt/journal replay, all
 * preconditions, the frozen plan with reserved IDs and the quota check.
 * A stale or refused request stores nothing (the ID stays unused).
 */
export function beginTransfer(
  db: DatabaseConnection,
  input: BeginTransferInput,
): BeginTransferOutcome {
  return db
    .transaction((): BeginTransferOutcome => {
      const { userId, order } = authorizeSession(
        db,
        input.sessionHash,
        input.now,
        input.sourceStreamId,
      );
      const key: TransferKey = {
        userId,
        sourceStreamId: input.sourceStreamId,
        operationId: input.request.operationId,
      };
      const journal = readJournal(db, key);
      if (journal && journal.request_digest !== input.digest)
        return { kind: 'conflict' };
      const receipt = readReceipt(db, key);
      if (receipt) {
        const outcome = receiptOutcome(receipt, input.digest);
        if (outcome === 'conflict') return { kind: 'conflict' };
        if (outcome === 'cancelled') sealTransfer(db, key, input.now);
        return { kind: 'final', outcome };
      }
      if (journal) {
        if (journal.state === 'applied' || journal.state === 'cancelled')
          return { kind: 'final', outcome: journal.state };
        // Still copying: the first request owns it; never a second run.
        if (journal.state === 'preparing') return { kind: 'conflict' };
        const copies = db
          .prepare(
            `SELECT COUNT(*) AS count FROM item_transfer_images WHERE ${KEY_SQL}`,
          )
          .get(...keyArgs(key)) as { count: number };
        return {
          kind: 'prepared',
          prepareToken: journal.prepare_token,
          expiresAt: journal.expires_at,
          imageCopies: copies.count,
        };
      }
      const targets = input.request.targets.map((target) => {
        const stream = writableStream(db, userId, target.streamId);
        if (!stream) throw new OnlineAccessError(403);
        return { ...target, stream };
      });
      const source = db
        .prepare('SELECT order_revision FROM streams WHERE id = ?')
        .get(input.sourceStreamId) as { order_revision: number };
      if (input.expected.orderRevision !== source.order_revision)
        return { kind: 'conflict' };
      const readEntry = db.prepare(
        'SELECT entry_type, changed_revision FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0',
      );
      const entryRevisions: Record<string, number> = {};
      for (const [entryId, revision] of input.expected.entryRevisions) {
        const row = readEntry.get(entryId, input.sourceStreamId) as
          { entry_type: string; changed_revision: number } | undefined;
        if (
          revision === null ||
          row?.entry_type !== 'item' ||
          row.changed_revision !== revision
        )
          return { kind: 'conflict' };
        entryRevisions[entryId] = revision;
      }
      for (const target of targets)
        if (target.stream.precondition !== target.precondition)
          return { kind: 'conflict' };
      // Source order, never request/click order.
      const selected = new Set(input.request.entryIds);
      const entryIds = order.filter((id) => selected.has(id));
      if (entryIds.length !== selected.size) return { kind: 'conflict' };
      let nextEntry = 0;
      const plan: TransferPlan = {
        v: 1,
        entryIds,
        includeSource: input.request.includeSource,
        sourceOrderRevision: source.order_revision,
        entryRevisions,
        targets: targets.map((target) => ({
          streamId: target.streamId,
          precondition: target.precondition,
          entryIds: entryIds.map(() => {
            const id = input.newEntryIds[nextEntry++];
            if (id === undefined) throw new Error('Entry ID pool exhausted');
            return id;
          }),
        })),
        ownReminders: currentReminders(
          db,
          userId,
          input.sourceStreamId,
          entryIds,
        ),
      };
      const readImages = db.prepare(
        `SELECT id, position, full_bytes, thumb_bytes FROM entry_images
         WHERE entry_id = ? AND stream_id = ? AND state = 'attached' ORDER BY position`,
      );
      const sourceImages = entryIds.flatMap((entryId, index) =>
        (
          readImages.all(entryId, input.sourceStreamId) as {
            id: string;
            position: number;
            full_bytes: number;
            thumb_bytes: number;
          }[]
        ).map((image) => ({ ...image, index })),
      );
      let nextImage = 0;
      const copies = plan.targets.flatMap((target) =>
        sourceImages.map((image) => {
          const imageId = input.newImageIds[nextImage++];
          if (imageId === undefined) throw new Error('Image ID pool exhausted');
          return {
            imageId,
            targetStreamId: target.streamId,
            targetEntryId: target.entryIds[image.index]!,
            sourceImageId: image.id,
            position: image.position,
            bytes: image.full_bytes + image.thumb_bytes,
          };
        }),
      );
      const needed = copies.reduce((sum, copy) => sum + copy.bytes, 0);
      if (
        needed > 0 &&
        imageQuotaUsed(db, userId) + needed > IMAGE_LIMITS.quotaBytesPerAccount
      )
        return { kind: 'quota' };
      db.prepare(
        `INSERT INTO item_transfers (user_id, source_stream_id, actor_key, operation_id, request_digest, state, writer_epoch, prepare_token, plan_json, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        ...keyArgs(key),
        input.digest,
        copies.length ? 'preparing' : 'prepared',
        input.epoch,
        input.prepareToken,
        JSON.stringify(plan),
        input.now,
        input.expiresAt,
      );
      const reserve = db.prepare(
        `INSERT INTO item_transfer_images (image_id, user_id, source_stream_id, actor_key, operation_id, target_stream_id, target_entry_id, source_image_id, position, reserved_bytes, state, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?)`,
      );
      for (const copy of copies)
        reserve.run(
          copy.imageId,
          ...keyArgs(key),
          copy.targetStreamId,
          copy.targetEntryId,
          copy.sourceImageId,
          copy.position,
          copy.bytes,
          input.now,
        );
      if (!copies.length)
        return {
          kind: 'prepared',
          prepareToken: input.prepareToken,
          expiresAt: input.expiresAt,
          imageCopies: 0,
        };
      return {
        kind: 'copy',
        key,
        prepareToken: input.prepareToken,
        expiresAt: input.expiresAt,
        copies: copies.map(({ imageId, targetStreamId, sourceImageId }) => ({
          imageId,
          targetStreamId,
          sourceImageId,
        })),
      };
    })
    .immediate();
}

export type RecordCopyOutcome = 'ok' | 'stale' | 'quota';

/**
 * A finished `media` copy: becomes a `staged` row of the mover only while
 * the plan is still `preparing` in this writer epoch; otherwise the copy is
 * `discarded` and publishes nothing (late completion after abort/resolve).
 */
export function recordTransferCopy(
  db: DatabaseConnection,
  key: TransferKey,
  epoch: string,
  imageId: string,
  sizes: { readonly fullBytes: number; readonly thumbBytes: number },
  now: string,
): RecordCopyOutcome {
  return db
    .transaction((): RecordCopyOutcome => {
      const journal = readJournal(db, key);
      const image = db
        .prepare(
          `SELECT target_stream_id, source_image_id, reserved_bytes, state FROM item_transfer_images WHERE image_id = ? AND ${KEY_SQL}`,
        )
        .get(imageId, ...keyArgs(key)) as
        | {
            target_stream_id: string;
            source_image_id: string;
            reserved_bytes: number;
            state: string;
          }
        | undefined;
      if (!image) return 'stale';
      if (
        journal?.state !== 'preparing' ||
        journal.writer_epoch !== epoch ||
        image.state !== 'reserved'
      ) {
        if (image.state === 'reserved')
          db.prepare(
            "UPDATE item_transfer_images SET state = 'discarded' WHERE image_id = ?",
          ).run(imageId);
        return 'stale';
      }
      const bytes = sizes.fullBytes + sizes.thumbBytes;
      if (
        imageQuotaUsed(db, key.userId) - image.reserved_bytes + bytes >
        IMAGE_LIMITS.quotaBytesPerAccount
      )
        return 'quota';
      const source = db
        .prepare(
          'SELECT width, height, source_sha256 FROM entry_images WHERE id = ?',
        )
        .get(image.source_image_id) as {
        width: number;
        height: number;
        source_sha256: string;
      };
      db.prepare(
        `INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at)
         VALUES (?, ?, 'staged', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        imageId,
        image.target_stream_id,
        key.userId,
        source.width,
        source.height,
        sizes.fullBytes,
        sizes.thumbBytes,
        source.source_sha256,
        now,
      );
      db.prepare(
        "UPDATE item_transfer_images SET state = 'copied' WHERE image_id = ?",
      ).run(imageId);
      return 'ok';
    })
    .immediate();
}

/** All copies recorded: the plan becomes `prepared` (still nothing visible). */
export function finishTransferPreparation(
  db: DatabaseConnection,
  key: TransferKey,
  epoch: string,
): boolean {
  return db
    .transaction(() => {
      const journal = readJournal(db, key);
      if (journal?.state !== 'preparing' || journal.writer_epoch !== epoch)
        return false;
      const pending = db
        .prepare(
          `SELECT COUNT(*) AS count FROM item_transfer_images WHERE ${KEY_SQL} AND state <> 'copied'`,
        )
        .get(...keyArgs(key)) as { count: number };
      if (pending.count !== 0) return false;
      db.prepare(
        `UPDATE item_transfers SET state = 'prepared' WHERE ${KEY_SQL} AND state = 'preparing'`,
      ).run(...keyArgs(key));
      return true;
    })
    .immediate();
}

/** Seals a plan after a definitive failure (media, quota) of `prepare`. */
export function cancelTransfer(
  db: DatabaseConnection,
  key: TransferKey,
  now: string,
): ImageAddress[] {
  return db.transaction(() => sealTransfer(db, key, now)).immediate();
}

/**
 * Number of targets of a stored plan, read without a write lock to size the
 * token pool before `commitTransfer` (plans never change once stored; the
 * commit re-checks account and token under the lock).
 */
export function readTransferTargetCount(
  db: DatabaseConnection,
  sourceStreamId: string,
  operationId: string,
  prepareToken: string,
): number {
  const row = db
    .prepare(
      'SELECT plan_json FROM item_transfers WHERE source_stream_id = ? AND operation_id = ? AND prepare_token = ?',
    )
    .get(sourceStreamId, operationId, prepareToken) as
    { plan_json: string } | undefined;
  if (!row) return 0;
  return (JSON.parse(row.plan_json) as TransferPlan).targets.length;
}

export interface CommitTransferInput {
  readonly sessionHash: string;
  readonly now: string;
  readonly sourceStreamId: string;
  readonly operationId: string;
  readonly prepareToken: string;
  readonly epoch: string;
  /** Fresh opaque stream tokens: source first, then one per target. */
  readonly preconditions: readonly string[];
}

/**
 * `commit`: one `BEGIN IMMEDIATE` re-checks session, source and every
 * target (owner/editor), the plan (token, epoch, expiry), all source
 * preconditions, the mover's own reminders, the staged copies and the
 * quota, then writes all targets, the source and the receipt. Any
 * definitive refusal after the plan was found seals it in the same
 * transaction (a fresh confirmation needs a new operation ID).
 */
export function commitTransfer(
  db: DatabaseConnection,
  input: CommitTransferInput,
): CommitTransferOutcome {
  return db
    .transaction((): CommitTransferOutcome => {
      const { userId, order } = authorizeSession(
        db,
        input.sessionHash,
        input.now,
        input.sourceStreamId,
      );
      const key: TransferKey = {
        userId,
        sourceStreamId: input.sourceStreamId,
        operationId: input.operationId,
      };
      const journal = readJournal(db, key);
      const receipt = readReceipt(db, key);
      if (receipt) {
        const outcome = receiptOutcome(
          receipt,
          journal?.request_digest ?? null,
        );
        if (outcome === 'applied' && journal?.state === 'applied')
          return {
            kind: 'applied',
            targetStreamIds: (
              JSON.parse(journal.plan_json) as TransferPlan
            ).targets.map((target) => target.streamId),
          };
        const discarded = sealTransfer(db, key, input.now);
        return outcome === 'cancelled'
          ? { kind: 'cancelled' }
          : { kind: 'conflict', discarded };
      }
      if (!journal || journal.prepare_token !== input.prepareToken)
        return { kind: 'conflict', discarded: [] };
      if (journal.state === 'cancelled') return { kind: 'cancelled' };
      if (journal.state !== 'prepared')
        return { kind: 'conflict', discarded: [] };
      const plan = JSON.parse(journal.plan_json) as TransferPlan;
      const refuse = (kind: 'conflict' | 'forbidden' | 'quota') => ({
        kind,
        discarded: sealTransfer(db, key, input.now),
      });
      if (
        journal.writer_epoch !== input.epoch ||
        journal.expires_at <= input.now
      )
        return refuse('conflict');
      const targets = plan.targets.map((target) => ({
        ...target,
        stream: writableStream(db, userId, target.streamId),
      }));
      if (targets.some((target) => !target.stream)) return refuse('forbidden');
      const source = db
        .prepare('SELECT revision, order_revision FROM streams WHERE id = ?')
        .get(input.sourceStreamId) as {
        revision: number;
        order_revision: number;
      };
      if (source.order_revision !== plan.sourceOrderRevision)
        return refuse('conflict');
      const readEntry = db.prepare(
        `SELECT id, entry_type, changed_revision, text_content, is_completed, price_amount_minor, price_currency,
           due_date, due_at, due_tz, remind_value, remind_unit, remind_tz
         FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0`,
      );
      const originals: SourceEntryRow[] = [];
      for (const entryId of plan.entryIds) {
        const row = readEntry.get(entryId, input.sourceStreamId) as
          SourceEntryRow | undefined;
        if (
          row?.entry_type !== 'item' ||
          row.changed_revision !== plan.entryRevisions[entryId]
        )
          return refuse('conflict');
        originals.push(row);
      }
      for (const target of targets)
        if (target.stream!.precondition !== target.precondition)
          return refuse('conflict');
      const reminders = currentReminders(
        db,
        userId,
        input.sourceStreamId,
        plan.entryIds,
      );
      if (
        plan.entryIds.some(
          (id) => !sameReminder(reminders[id], plan.ownReminders[id]),
        )
      )
        return refuse('conflict');
      const copies = db
        .prepare(
          `SELECT item_transfer_images.image_id, item_transfer_images.target_stream_id, item_transfer_images.target_entry_id,
             item_transfer_images.position, item_transfer_images.state,
             entry_images.state AS row_state, entry_images.uploader_user_id, entry_images.stream_id AS row_stream
           FROM item_transfer_images LEFT JOIN entry_images ON entry_images.id = item_transfer_images.image_id
           WHERE item_transfer_images.user_id = ? AND item_transfer_images.source_stream_id = ?
             AND item_transfer_images.actor_key = ? AND item_transfer_images.operation_id = ?`,
        )
        .all(...keyArgs(key)) as {
        image_id: string;
        target_stream_id: string;
        target_entry_id: string;
        position: number;
        state: string;
        row_state: string | null;
        uploader_user_id: string | null;
        row_stream: string | null;
      }[];
      if (
        copies.some(
          (copy) =>
            copy.state !== 'copied' ||
            copy.row_state !== 'staged' ||
            copy.uploader_user_id !== userId ||
            copy.row_stream !== copy.target_stream_id,
        )
      )
        return refuse('conflict');
      if (imageQuotaUsed(db, userId) > IMAGE_LIMITS.quotaBytesPerAccount)
        return refuse('quota');
      if (input.preconditions.length < targets.length + 1)
        throw new Error('Precondition pool too small');

      // ---- Apply: every check passed; nothing below may refuse.
      const insertItem = db.prepare(
        `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed,
           price_amount_minor, price_currency, due_date, due_at, due_tz, remind_value, remind_unit, remind_tz,
           due_remind_changed_at, changed_revision, created_by_token_id, changed_by_token_id)
         VALUES (?, ?, 'item', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      );
      const insertReminder = db.prepare(
        `INSERT INTO personal_reminders (user_id, entry_id, stream_id, before_value, before_unit, zone, armed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const attach = db.prepare(
        `UPDATE entry_images SET state = 'attached', entry_id = ?, position = ?, attached_at = ?
         WHERE id = ? AND stream_id = ? AND uploader_user_id = ? AND state = 'staged'
           AND NOT EXISTS (SELECT 1 FROM stream_icons WHERE stream_icons.image_id = entry_images.id)`,
      );
      const writeStream = db.prepare(
        `UPDATE streams SET precondition = ?, revision = ?, order_revision = order_revision + 1, active_order_json = ? WHERE id = ?`,
      );
      targets.forEach((target, targetIndex) => {
        const revision = target.stream!.revision + 1;
        originals.forEach((original, index) => {
          const entryId = target.entryIds[index]!;
          const hasDue = original.due_date !== null || original.due_at !== null;
          // ADR-34 §5 (4A/3A): the mover is the author, the commit time the
          // creation and arming time; no past occasion is ever re-sent.
          insertItem.run(
            entryId,
            target.streamId,
            input.now,
            userId,
            original.text_content,
            original.is_completed,
            original.price_amount_minor,
            original.price_currency,
            original.due_date,
            original.due_at,
            original.due_tz,
            original.remind_value,
            original.remind_unit,
            original.remind_tz,
            hasDue ? input.now : null,
            revision,
          );
          const own = plan.ownReminders[original.id];
          if (own)
            insertReminder.run(
              userId,
              entryId,
              target.streamId,
              own.value,
              own.unit,
              own.zone,
              input.now,
            );
        });
        for (const copy of copies.filter(
          (candidate) => candidate.target_stream_id === target.streamId,
        ))
          if (
            attach.run(
              copy.target_entry_id,
              copy.position,
              input.now,
              copy.image_id,
              target.streamId,
              userId,
            ).changes !== 1
          )
            throw new Error('Staged copy vanished under the lock');
        const targetOrder = [
          ...(JSON.parse(target.stream!.active_order_json) as string[]),
          ...target.entryIds,
        ];
        writeStream.run(
          input.preconditions[targetIndex + 1],
          revision,
          JSON.stringify(targetOrder),
          target.streamId,
        );
      });
      db.prepare(
        `UPDATE item_transfer_images SET state = 'published' WHERE ${KEY_SQL} AND state = 'copied'`,
      ).run(...keyArgs(key));

      const moved = new Set(plan.entryIds);
      const remaining = order.filter((id) => !moved.has(id));
      const sourceRevision = source.revision + 1;
      if (!plan.includeSource) {
        const tombstone = db.prepare(
          `UPDATE entries SET is_deleted = 1, deleted_at = ?, changed_revision = ?, changed_by_token_id = NULL
           WHERE id = ? AND stream_id = ? AND is_deleted = 0`,
        );
        for (const entryId of plan.entryIds)
          if (
            tombstone.run(
              input.now,
              sourceRevision,
              entryId,
              input.sourceStreamId,
            ).changes !== 1
          )
            throw new Error('Source entry vanished under the lock');
      }
      writeStream.run(
        input.preconditions[0],
        sourceRevision,
        JSON.stringify(
          plan.includeSource ? [...remaining, ...plan.entryIds] : remaining,
        ),
        input.sourceStreamId,
      );
      const result: OnlineResult = {
        operationId: input.operationId,
        outcome: 'applied',
        precondition: input.preconditions[0]!,
        undo: null,
      };
      db.prepare(
        `INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?)`,
      ).run(
        userId,
        input.sourceStreamId,
        APP_ACTOR_KEY,
        input.operationId,
        journal.request_digest,
        JSON.stringify(result),
        TRANSFER_COMMAND_KIND,
        input.now,
      );
      db.prepare(
        `UPDATE item_transfers SET state = 'applied', finished_at = ? WHERE ${KEY_SQL}`,
      ).run(input.now, ...keyArgs(key));
      return {
        kind: 'applied',
        targetStreamIds: targets.map((target) => target.streamId),
      };
    })
    .immediate();
}

/**
 * `resolve` and `abort`: the final state, or a seal of the still open or
 * unknown operation under the writer lock. Needs write access to the source
 * like ADR-18; never replays or starts copies.
 */
export function resolveTransfer(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  sourceStreamId: string,
  operationId: string,
): { outcome: 'applied' | 'cancelled'; discarded: ImageAddress[] } {
  return db
    .transaction(() => {
      const { userId } = authorizeSession(db, sessionHash, now, sourceStreamId);
      const key: TransferKey = { userId, sourceStreamId, operationId };
      const receipt = readReceipt(db, key);
      if (receipt?.command_kind === TRANSFER_COMMAND_KIND)
        return { outcome: 'applied' as const, discarded: [] };
      return {
        outcome: 'cancelled' as const,
        discarded: sealTransfer(db, key, now),
      };
    })
    .immediate();
}

/**
 * Writer start (ADR-34 §4): a plan of an earlier process is never
 * continued. Runs inside the constructor's transaction.
 */
export function sealOpenTransfers(db: DatabaseConnection, now: string): number {
  const open = db
    .prepare(
      "SELECT user_id, source_stream_id, operation_id FROM item_transfers WHERE state IN ('preparing', 'prepared')",
    )
    .all() as {
    user_id: string;
    source_stream_id: string;
    operation_id: string;
  }[];
  for (const row of open)
    sealTransfer(
      db,
      {
        userId: row.user_id,
        sourceStreamId: row.source_stream_id,
        operationId: row.operation_id,
      },
      now,
    );
  return open.length;
}

/** Cleaner (hourly): expired plans are sealed, never deleted. */
export function sealExpiredTransfers(
  db: DatabaseConnection,
  now: string,
): ImageAddress[] {
  return db
    .transaction(() => {
      const expired = db
        .prepare(
          "SELECT user_id, source_stream_id, operation_id FROM item_transfers WHERE state IN ('preparing', 'prepared') AND expires_at <= ? LIMIT 500",
        )
        .all(now) as {
        user_id: string;
        source_stream_id: string;
        operation_id: string;
      }[];
      return expired.flatMap((row) =>
        sealTransfer(
          db,
          {
            userId: row.user_id,
            sourceStreamId: row.source_stream_id,
            operationId: row.operation_id,
          },
          now,
        ),
      );
    })
    .immediate();
}

/** Upload ID check: an ID any transfer reserved is never handed out again. */
export function isTransferImageId(
  db: DatabaseConnection,
  imageId: string,
): boolean {
  return !!db
    .prepare('SELECT 1 FROM item_transfer_images WHERE image_id = ?')
    .get(imageId);
}

/** Writable streams of the session (source must be writable), with tokens. */
export function listTransferTargets(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  sourceStreamId: string,
) {
  return db.transaction(() => {
    const { userId } = authorizeSession(db, sessionHash, now, sourceStreamId);
    const rows = db
      .prepare(
        `SELECT streams.id, streams.name, streams.precondition, stream_members.role,
           (SELECT COUNT(*) FROM stream_members AS others WHERE others.stream_id = streams.id) AS members
         FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
         WHERE stream_members.user_id = ? AND streams.deleted_at IS NULL
           AND stream_members.role IN ('owner', 'editor')
         ORDER BY streams.created_at, streams.id`,
      )
      .all(userId) as {
      id: string;
      name: string;
      precondition: string;
      role: 'owner' | 'editor';
      members: number;
    }[];
    return {
      sourceStreamId,
      targets: rows.map((row) => ({
        streamId: row.id,
        name: row.name,
        role: row.role,
        shared: row.members > 1,
        precondition: row.precondition,
      })),
    };
  })();
}
