import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { objectKey } from '../src/media/keys.js';
import { noiseImage } from './media-fixture.js';
import {
  expectImageError,
  imagesFixture,
  type ImagesFixture,
} from './images-fixture.js';

/**
 * ADR-31 §8: the cleaner in the API process with real SQLite, the real
 * `media` service and the S3 fake. Time moves through the session clock.
 */
const photo = () => noiseImage(64, 48, 'jpeg');
const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
const at = (base: number, offset: number) => new Date(base + offset);
const objectsOf = (f: ImagesFixture, streamId: string, imageId: string) =>
  [
    objectKey(streamId, imageId, 'full'),
    objectKey(streamId, imageId, 'thumb'),
  ].filter((key) => f.m.fake.objects.has(key));

describe('image cleaner', () => {
  it('removes staged images after 24 h (ID held, objects first, then the row) and frees the ID', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner31');
    const start = Date.now();
    f.setNow(at(start, 0));
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const keep = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    await f.createWithImages(owner, owner.defaultId, [keep]);
    f.setNow(at(start, 23 * HOUR));
    expect((await f.cleaner.runOnce()).stagedRemoved).toBe(0);
    f.setNow(at(start, 25 * HOUR));
    const report = await f.cleaner.runOnce();
    expect(report).toMatchObject({ stagedRemoved: 1, purged: 0, failures: 0 });
    expect(f.row(imageId)).toBeUndefined();
    expect(objectsOf(f, owner.defaultId, imageId)).toEqual([]);
    expect(f.row(keep)).toMatchObject({ state: 'attached' });
    expect(objectsOf(f, owner.defaultId, keep)).toHaveLength(2);
    // No tombstone for staged: the ID may be uploaded again and is served.
    expect(
      existsSync(
        join(f.m.cacheDirectory, owner.defaultId, `${imageId}.purged`),
      ),
    ).toBe(false);
    await f.upload(owner, owner.defaultId, await photo(), imageId);
    expect(
      (await f.get(owner, owner.defaultId, imageId, 'thumb')).statusCode,
    ).toBe(200);
    expect(f.reservations.size).toBe(0);
  });

  it('purges images of entries deleted more than 7 days ago and detached ones: tombstone, objects gone, row kept, quota freed', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner32');
    const start = Date.now();
    f.setNow(at(start, 0));
    const deleted = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const detached = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const kept = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const gone = await f.createWithImages(owner, owner.defaultId, [deleted]);
    const entry = await f.createWithImages(owner, owner.defaultId, [
      detached,
      kept,
    ]);
    const page = await owner.read(owner.defaultId);
    expect(
      (
        await owner.mutate(owner.defaultId, page.precondition, {
          kind: 'delete',
          entryId: gone,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await f.entryCommand(owner, owner.defaultId, 'detach', entry, detached))
        .statusCode,
    ).toBe(200);
    const quota = () =>
      f
        .raw()
        .prepare(
          "SELECT COALESCE(SUM(full_bytes + thumb_bytes), 0) AS used FROM entry_images WHERE uploader_user_id = ? AND state <> 'purged'",
        )
        .get(owner.accountId) as { used: number };
    const usedBefore = quota().used;
    f.setNow(at(start, 6 * DAY));
    expect((await f.cleaner.runOnce()).purged).toBe(0);
    f.setNow(at(start, 7 * DAY + HOUR));
    expect((await f.cleaner.runOnce()).purged).toBe(2);
    for (const imageId of [deleted, detached]) {
      expect(f.row(imageId)).toMatchObject({ state: 'purged', position: null });
      expect(f.row(imageId)!['purged_at']).toBe(
        at(start, 7 * DAY + HOUR).toISOString(),
      );
      expect(objectsOf(f, owner.defaultId, imageId)).toEqual([]);
      expect(
        existsSync(
          join(f.m.cacheDirectory, owner.defaultId, `${imageId}.purged`),
        ),
      ).toBe(true);
    }
    expect(
      f.mediaCalls.filter((c) => c.kind === 'remove' && c.purge),
    ).toHaveLength(2);
    expect(f.row(kept)).toMatchObject({ state: 'attached' });
    expect(quota().used).toBeLessThan(usedBefore);
    // Purged IDs are never handed out again.
    expectImageError(
      await f.put(owner, owner.defaultId, deleted, await photo()),
      409,
      'IMAGE_ID_CONFLICT',
    );
  });

  it('purges every image of a stream deleted more than 7 days ago', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner33');
    const start = Date.now();
    f.setNow(at(start, 0));
    const streamId = await owner.createStream('Weg');
    const imageId = (await f.upload(owner, streamId, await photo())).imageId;
    await f.createWithImages(owner, streamId, [imageId]);
    await owner.deleteStream(streamId);
    f.setNow(at(start, 8 * DAY));
    expect((await f.cleaner.runOnce()).purged).toBe(1);
    expect(f.row(imageId)).toMatchObject({ state: 'purged' });
  });

  it('leaves rows unchanged while the NAS is away and retries on the next run', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner34');
    const start = Date.now();
    f.setNow(at(start, 0));
    const staged = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const attached = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const entry = await f.createWithImages(owner, owner.defaultId, [attached]);
    expect(
      (await f.entryCommand(owner, owner.defaultId, 'detach', entry, attached))
        .statusCode,
    ).toBe(200);
    f.setNow(at(start, 8 * DAY));
    f.m.fake.setMode('offline');
    const failed = await f.cleaner.runOnce();
    expect(failed).toMatchObject({ stagedRemoved: 0, purged: 0 });
    expect(failed.failures).toBeGreaterThan(0);
    expect(f.row(staged)).toMatchObject({ state: 'staged' });
    expect(f.row(attached)).toMatchObject({ state: 'detached' });
    f.m.fake.setMode('ok');
    expect(await f.cleaner.runOnce()).toMatchObject({
      stagedRemoved: 1,
      purged: 1,
      failures: 0,
    });
  });

  it('deletes objects without row only after 48 h, never reserved or committed ones, and logs counts only', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner35');
    const start = Date.now();
    f.setNow(at(start, 0));
    const committed = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    await f.createWithImages(owner, owner.defaultId, [committed]);
    // Leftovers of a crash between PutObject and commit (ADR-31 §6 step 6).
    const orphan = randomUUID();
    const reserved = randomUUID();
    const young = randomUUID();
    const old = new Date(start - 3 * DAY);
    for (const imageId of [orphan, reserved])
      for (const variant of ['full', 'thumb'] as const)
        f.m.fake.objects.set(objectKey(owner.defaultId, imageId, variant), {
          body: Buffer.from('x'),
          lastModified: old,
        });
    f.m.fake.objects.set(objectKey(owner.defaultId, young, 'full'), {
      body: Buffer.from('x'),
      lastModified: new Date(start - HOUR),
    });
    expect(f.reservations.tryReserve(reserved)).toBe(true);
    for (const imageId of [committed])
      for (const variant of ['full', 'thumb'] as const)
        f.m.fake.objects.get(
          objectKey(owner.defaultId, imageId, variant),
        )!.lastModified = old;
    const report = await f.cleaner.runOnce();
    expect(report).toMatchObject({
      orphansRemoved: 1,
      objectsWithoutRow: 3,
      rowsWithoutObject: 0,
    });
    expect(objectsOf(f, owner.defaultId, orphan)).toEqual([]);
    expect(objectsOf(f, owner.defaultId, reserved)).toHaveLength(2);
    expect(
      f.m.fake.objects.has(objectKey(owner.defaultId, young, 'full')),
    ).toBe(true);
    expect(objectsOf(f, owner.defaultId, committed)).toHaveLength(2);
    // Orphans get no tombstone (their ID may become free again).
    expect(f.mediaCalls.filter((c) => c.kind === 'remove')).toEqual([
      {
        kind: 'remove',
        streamId: owner.defaultId,
        imageId: orphan,
        purge: false,
      },
    ]);
    expect(f.reservations.has(reserved)).toBe(true);
    f.reservations.release(reserved);
    expect(f.reservations.size).toBe(0);
    const logged = JSON.stringify(f.cleanerLogs);
    expect(logged).toContain('orphansRemoved');
    for (const id of [owner.defaultId, orphan, committed, reserved])
      expect(logged).not.toContain(id);
  });

  it('refuses to attach a staged image while the cleaner deletes it', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner37');
    const start = Date.now();
    f.setNow(at(start, 0));
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    f.setNow(at(start, 25 * HOUR));
    let releaseDelete!: () => void;
    const gate = new Promise<void>((resolve) => (releaseDelete = resolve));
    const original = f.media.remove.bind(f.media);
    f.media.remove = async (...args) => {
      await gate;
      return original(...args);
    };
    const run = f.cleaner.runOnce();
    await expect.poll(() => f.reservations.has(imageId)).toBe(true);
    const { epoch } = await f.scoped(owner, owner.defaultId);
    expectImageError(
      await f.mutateRaw(owner, owner.defaultId, {
        operationId: randomUUID(),
        precondition: { scope: 'epoch', epoch },
        command: {
          kind: 'createWithImages',
          type: 'item',
          content: { text: 'zu spät', checked: false },
          imageIds: [imageId],
        },
      }),
      409,
      'CONFLICT',
    );
    releaseDelete();
    expect((await run).stagedRemoved).toBe(1);
    expect(f.row(imageId)).toBeUndefined();
    expect((await owner.read(owner.defaultId)).entries).toEqual([]);
  });

  it('refuses an attach to an existing entry while the cleaner holds the ID', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner38');
    const start = Date.now();
    f.setNow(at(start, 0));
    const page = await owner.read(owner.defaultId);
    expect(
      (
        await owner.mutate(owner.defaultId, page.precondition, {
          kind: 'create',
          type: 'item',
          content: { text: 'Ziel', checked: false },
        })
      ).statusCode,
    ).toBe(200);
    const entryId = (await owner.read(owner.defaultId)).entries[0]!.entryId;
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    f.setNow(at(start, 25 * HOUR));
    let releaseDelete!: () => void;
    const gate = new Promise<void>((resolve) => (releaseDelete = resolve));
    const original = f.media.remove.bind(f.media);
    f.media.remove = async (...args) => {
      await gate;
      return original(...args);
    };
    const run = f.cleaner.runOnce();
    await expect.poll(() => f.reservations.has(imageId)).toBe(true);
    // The row is still `staged` here; only the reservation refuses it.
    expect(f.row(imageId)).toMatchObject({ state: 'staged' });
    expectImageError(
      await f.entryCommand(owner, owner.defaultId, 'attach', entryId, imageId),
      409,
      'CONFLICT',
    );
    releaseDelete();
    expect((await run).stagedRemoved).toBe(1);
    expect(f.row(imageId)).toBeUndefined();
    expect((await f.index(owner, owner.defaultId)).images).toEqual([]);
  });

  it('answers a repeated upload of a staged ID the cleaner holds with 409 instead of 200', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner39');
    const start = Date.now();
    f.setNow(at(start, 0));
    const body = await photo();
    const imageId = (await f.upload(owner, owner.defaultId, body)).imageId;
    f.setNow(at(start, 25 * HOUR));
    let releaseDelete!: () => void;
    const gate = new Promise<void>((resolve) => (releaseDelete = resolve));
    const original = f.media.remove.bind(f.media);
    f.media.remove = async (...args) => {
      await gate;
      return original(...args);
    };
    const run = f.cleaner.runOnce();
    await expect.poll(() => f.reservations.has(imageId)).toBe(true);
    expect(f.row(imageId)).toMatchObject({ state: 'staged' });
    const uploads = f.mediaCount('upload');
    expectImageError(
      await f.put(owner, owner.defaultId, imageId, body),
      409,
      'IMAGE_ID_CONFLICT',
    );
    expect(f.mediaCount('upload')).toBe(uploads);
    // The cleaner still owns the ID: the refused upload did not release it.
    expect(f.reservations.has(imageId)).toBe(true);
    releaseDelete();
    expect((await run).stagedRemoved).toBe(1);
    expect(f.row(imageId)).toBeUndefined();
    expect(f.reservations.size).toBe(0);
  });

  it('holds the ID during an orphan DELETE so a concurrent upload of the same ID gets 409', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner36');
    const orphan = randomUUID();
    const start = Date.now();
    f.m.fake.objects.set(objectKey(owner.defaultId, orphan, 'full'), {
      body: Buffer.from('x'),
      lastModified: new Date(start - 3 * DAY),
    });
    // Make the media DELETE wait so the window is observable.
    let releaseDelete!: () => void;
    const gate = new Promise<void>((resolve) => (releaseDelete = resolve));
    const original = f.media.remove.bind(f.media);
    f.media.remove = async (...args) => {
      await gate;
      return original(...args);
    };
    const run = f.cleaner.runOnce();
    await expect.poll(() => f.reservations.has(orphan)).toBe(true);
    expectImageError(
      await f.put(owner, owner.defaultId, orphan, await photo()),
      409,
      'IMAGE_ID_CONFLICT',
    );
    releaseDelete();
    expect((await run).orphansRemoved).toBe(1);
    expect(f.reservations.size).toBe(0);
    await f.upload(owner, owner.defaultId, await photo(), orphan);
  });
});
