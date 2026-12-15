import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import { imagesFixture, type ImagesFixture } from './images-fixture.js';
import { noiseImage } from './media-fixture.js';
import type { Member } from './sharing-fixture.js';

/**
 * ADR-38 §7 (#282 PR 2): own uploaded images as stream icons, reusing the
 * ADR-31 upload/cleaner pipeline. Real temporary SQLite + real `media`
 * (sharp) + a real Fastify app via `Fastify.inject`.
 */
const photo = () => noiseImage(64, 48, 'jpeg');
const HOUR = 60 * 60 * 1_000;
const at = (base: number, offset: number) => new Date(base + offset);

function iconPut(
  f: ImagesFixture,
  who: Pick<Member, 'headers'>,
  streamId: string,
  body: { emoji: string | null; color: string; imageId?: string | null },
) {
  return f.app.inject({
    method: 'PUT',
    url: `/v1/stream-icons/${streamId}`,
    headers: who.headers,
    payload: body,
  });
}

function iconList(f: ImagesFixture, who: Pick<Member, 'cookie'>) {
  return f.app.inject({
    method: 'GET',
    url: '/v1/stream-icons',
    headers: { cookie: who.cookie },
  });
}

function iconDelete(
  f: ImagesFixture,
  who: Pick<Member, 'headers'>,
  streamId: string,
) {
  return f.app.inject({
    method: 'DELETE',
    url: `/v1/stream-icons/${streamId}`,
    headers: who.headers,
    payload: {},
  });
}

describe('ADR-38 §7 stream icon images', () => {
  it('owner sets own staged image as the icon; GET shows imageId and the image thumb is readable', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282');
    const streamId = owner.defaultId;
    const { imageId } = await f.upload(owner, streamId, await photo());

    const put = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId,
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<StreamIcon>()).toEqual({
      streamId,
      emoji: null,
      color: 'blue',
      imageId,
    });

    const list = await iconList(f, owner);
    expect(list.json<{ icons: StreamIcon[] }>()).toEqual({
      icons: [{ streamId, emoji: null, color: 'blue', imageId }],
    });

    const thumb = await f.get(owner, streamId, imageId, 'thumb');
    expect(thumb.statusCode, thumb.body).toBe(200);
  });

  it('rejects an editor-uploaded staged image (the owner did not upload it)', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282b');
    const editor = await f.member('editor282b');
    const streamId = owner.defaultId;
    await editor.accept((await owner.invite(streamId)).token);
    const { imageId } = await f.upload(editor, streamId, await photo());

    const put = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId,
    });
    expect(put.statusCode, put.body).toBe(400);
    expect(put.json()).toMatchObject({
      error: { code: 'STREAM_ICON_INVALID' },
    });
  });

  it('rejects a staged image of another stream', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282c');
    const streamId = owner.defaultId;
    const otherStreamId = await owner.createStream('Anderer Stream');
    const { imageId } = await f.upload(owner, otherStreamId, await photo());

    const put = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId,
    });
    expect(put.statusCode, put.body).toBe(400);
  });

  it('rejects an attached (non-staged) image and an unknown image id', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282d');
    const streamId = owner.defaultId;
    const { imageId } = await f.upload(owner, streamId, await photo());
    await f.createWithImages(owner, streamId, [imageId]);

    const attached = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId,
    });
    expect(attached.statusCode, attached.body).toBe(400);

    const unknown = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId: randomUUID(),
    });
    expect(unknown.statusCode, unknown.body).toBe(400);
  });

  it('member (editor and viewer) can read the icon image thumb; a non-member cannot', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282e');
    const editor = await f.member('editor282e');
    const viewer = await f.member('viewer282e');
    const outsider = await f.member('outsider282e');
    const streamId = owner.defaultId;
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });

    await editor.accept((await owner.invite(streamId)).token);
    await viewer.accept((await owner.invite(streamId)).token);
    f.raw()
      .prepare(
        "UPDATE stream_members SET role = 'viewer' WHERE stream_id = ? AND user_id = ?",
      )
      .run(streamId, viewer.accountId);

    for (const member of [editor, viewer]) {
      const response = await f.get(member, streamId, imageId, 'thumb');
      expect(response.statusCode, response.body).toBe(200);
    }
    const forbidden = await f.get(outsider, streamId, imageId, 'thumb');
    expect(forbidden.statusCode).toBe(403);
  });

  it('a referenced staged icon image survives the cleaner past the 24 h staged expiry', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282f');
    const streamId = owner.defaultId;
    const start = Date.now();
    f.setNow(at(start, 0));
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });

    f.setNow(at(start, 25 * HOUR));
    const report = await f.cleaner.runOnce();
    expect(report.stagedRemoved).toBe(0);
    expect(f.row(imageId)).toMatchObject({ state: 'staged' });
    const thumb = await f.get(owner, streamId, imageId, 'thumb');
    expect(thumb.statusCode, thumb.body).toBe(200);
  });

  it('replacing the icon image lets the old one expire via the cleaner after 24 h', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282g');
    const streamId = owner.defaultId;
    const start = Date.now();
    f.setNow(at(start, 0));
    const { imageId: oldImage } = await f.upload(
      owner,
      streamId,
      await photo(),
    );
    await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId: oldImage,
    });

    f.setNow(at(start, HOUR));
    const { imageId: newImage } = await f.upload(
      owner,
      streamId,
      await photo(),
    );
    const replace = await iconPut(f, owner, streamId, {
      emoji: null,
      color: 'blue',
      imageId: newImage,
    });
    expect(replace.statusCode, replace.body).toBe(200);

    f.setNow(at(start, HOUR + 25 * HOUR));
    const report = await f.cleaner.runOnce();
    expect(report.stagedRemoved).toBe(1);
    expect(f.row(oldImage)).toBeUndefined();
    expect(f.row(newImage)).toMatchObject({ state: 'staged' });
  });

  it('a deleted stream lets its icon image expire after 24 h (no FK block, no cleaner failure)', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282k');
    const start = Date.now();
    f.setNow(at(start, 0));
    const created = await f.app.inject({
      method: 'POST',
      url: '/v1/streams',
      headers: owner.headers,
      payload: { name: 'Weg' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const streamId = created.json<{ stream: { streamId: string } }>().stream
      .streamId;
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });
    const entries = await f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers: { cookie: owner.cookie },
    });
    const removed = await f.app.inject({
      method: 'DELETE',
      url: `/v1/streams/${streamId}`,
      headers: owner.headers,
      payload: {
        precondition: entries.json<{ precondition: string }>().precondition,
      },
    });
    expect(removed.statusCode, removed.body).toBe(200);

    f.setNow(at(start, 25 * HOUR));
    const report = await f.cleaner.runOnce();
    expect(report.failures).toBe(0);
    expect(report.stagedRemoved).toBe(1);
    expect(f.row(imageId)).toBeUndefined();
  });

  it('an icon image cannot be attached to an entry', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282l');
    const streamId = owner.defaultId;
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });
    const { epoch } = await f.scoped(owner, streamId);
    const attach = await f.mutateRaw(owner, streamId, {
      operationId: randomUUID(),
      precondition: { scope: 'epoch', epoch },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text: 'Foto', checked: false },
        imageIds: [imageId],
      },
    });
    expect(attach.statusCode).not.toBe(200);
    expect(f.row(imageId)).toMatchObject({ state: 'staged' });
  });

  it('removing the icon (DELETE) lets the referenced image expire after 24 h', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282h');
    const streamId = owner.defaultId;
    const start = Date.now();
    f.setNow(at(start, 0));
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });
    await iconDelete(f, owner, streamId);

    f.setNow(at(start, 25 * HOUR));
    const report = await f.cleaner.runOnce();
    expect(report.stagedRemoved).toBe(1);
    expect(f.row(imageId)).toBeUndefined();
  });

  it('counts the icon image against the quota like any other staged image', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner282i');
    const streamId = owner.defaultId;
    const before = f
      .raw()
      .prepare(
        "SELECT COALESCE(SUM(full_bytes + thumb_bytes), 0) AS used FROM entry_images WHERE uploader_user_id = ? AND state <> 'purged'",
      )
      .get(owner.accountId) as { used: number };
    const { imageId } = await f.upload(owner, streamId, await photo());
    await iconPut(f, owner, streamId, { emoji: null, color: 'blue', imageId });
    const after = f
      .raw()
      .prepare(
        "SELECT COALESCE(SUM(full_bytes + thumb_bytes), 0) AS used FROM entry_images WHERE uploader_user_id = ? AND state <> 'purged'",
      )
      .get(owner.accountId) as { used: number };
    expect(after.used).toBeGreaterThan(before.used);
  });
});
