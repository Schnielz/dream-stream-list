import { expect, it } from 'vitest';
import type { StreamsListResponse } from '@dream-stream/contracts';
import { sharingFixture } from './sharing-fixture.js';

/**
 * #283 part 1: `GET /v1/streams` (and thus the overview order) exposes
 * `lastActivityAt` = max(stream's own `createdAt`, the newest non-deleted
 * entry's `createdAt` of any member). Direct SQL sets exact timestamps so
 * the fallback paths (empty stream, deleted newest entry, another
 * member's entry) are unambiguous, independent of real wall-clock timing.
 */

function insertEntry(
  db: ReturnType<ReturnType<typeof sharingFixture>['raw']>,
  args: {
    id: string;
    streamId: string;
    createdAt: string;
    creatorUserId: string;
    type?: 'item' | 'heading';
    isDeleted?: boolean;
  },
): void {
  db.prepare(
    `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, is_deleted, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    args.id,
    args.streamId,
    args.type ?? 'item',
    args.createdAt,
    args.creatorUserId,
    'fixture',
    args.type === 'heading' ? null : 0,
    args.isDeleted ? 1 : 0,
    args.isDeleted ? args.createdAt : null,
  );
}

it('falls back lastActivityAt to createdAt for a stream with no live entries', async () => {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const streamId = await anna.createStream('Leer');
  const stream = (await anna.streams()).find((s) => s.streamId === streamId)!;
  expect(stream.lastActivityAt).toBe(stream.createdAt);
});

it('uses the newest non-deleted entry of any member, including a shared editor', async () => {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const ben = await f.member('ben');
  const streamId = await f.share(anna, ben);
  const db = f.raw();
  insertEntry(db, {
    id: 'entry-anna',
    streamId,
    createdAt: '2030-01-01T00:00:00.000Z',
    creatorUserId: anna.accountId,
  });
  insertEntry(db, {
    id: 'entry-ben',
    streamId,
    createdAt: '2030-06-01T00:00:00.000Z',
    creatorUserId: ben.accountId,
  });
  for (const who of [anna, ben]) {
    const stream = (await who.streams()).find((s) => s.streamId === streamId)!;
    expect(stream.lastActivityAt).toBe('2030-06-01T00:00:00.000Z');
  }
});

it('falls back to the next newest live entry once the newest is deleted, and restore brings it back', async () => {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const streamId = await anna.createStream('Fallback');
  const db = f.raw();
  insertEntry(db, {
    id: 'older',
    streamId,
    createdAt: '2031-01-01T00:00:00.000Z',
    creatorUserId: anna.accountId,
  });
  insertEntry(db, {
    id: 'newer',
    streamId,
    createdAt: '2031-02-01T00:00:00.000Z',
    creatorUserId: anna.accountId,
  });
  expect(
    (await anna.streams()).find((s) => s.streamId === streamId)!.lastActivityAt,
  ).toBe('2031-02-01T00:00:00.000Z');
  // Soft-delete the newest entry directly (same shape `online.ts` writes).
  db.prepare(
    `UPDATE entries SET is_deleted = 1, deleted_at = ? WHERE id = ?`,
  ).run('2031-03-01T00:00:00.000Z', 'newer');
  expect(
    (await anna.streams()).find((s) => s.streamId === streamId)!.lastActivityAt,
  ).toBe('2031-01-01T00:00:00.000Z');
  // Restore (undo) keeps the original created_at untouched.
  db.prepare(
    `UPDATE entries SET is_deleted = 0, deleted_at = NULL WHERE id = ?`,
  ).run('newer');
  expect(
    (await anna.streams()).find((s) => s.streamId === streamId)!.lastActivityAt,
  ).toBe('2031-02-01T00:00:00.000Z');
});

it('a heading counts as activity exactly like an item', async () => {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const streamId = await anna.createStream('Überschrift');
  const db = f.raw();
  insertEntry(db, {
    id: 'heading-only',
    streamId,
    createdAt: '2032-04-01T00:00:00.000Z',
    creatorUserId: anna.accountId,
    type: 'heading',
  });
  expect(
    (await anna.streams()).find((s) => s.streamId === streamId)!.lastActivityAt,
  ).toBe('2032-04-01T00:00:00.000Z');
});

it('editing/checking leaves lastActivityAt alone (createdAt never changes)', async () => {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const streamId = await anna.createStream('Bearbeiten');
  const state = await anna.readRaw(streamId).then((r) =>
    r.json<{
      precondition: string;
    }>(),
  );
  const created = await anna.mutate(streamId, state.precondition, {
    kind: 'create',
    type: 'item',
    content: { text: 'Milch', checked: false },
  });
  expect(created.statusCode).toBe(200);
  const afterCreate = (
    (await anna.streams()) satisfies StreamsListResponse['streams']
  ).find((s) => s.streamId === streamId)!.lastActivityAt;
  const page = await anna.readRaw(streamId).then((r) =>
    r.json<{
      precondition: string;
      order: string[];
    }>(),
  );
  const edited = await anna.mutate(streamId, page.precondition, {
    kind: 'edit',
    entryId: page.order[0]!,
    type: 'item',
    content: { text: 'Hafermilch', checked: true },
  });
  expect(edited.statusCode).toBe(200);
  const afterEdit = (await anna.streams()).find(
    (s) => s.streamId === streamId,
  )!.lastActivityAt;
  expect(afterEdit).toBe(afterCreate);
});
