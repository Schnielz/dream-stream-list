import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { validator } from './agent-fixture.js';
import { noiseImage } from './media-fixture.js';
import { expectImageError, imagesFixture } from './images-fixture.js';

/**
 * ADR-31 §3/§4: `POST /v1/streams/:streamId/image-mutations` with real
 * receipts in `online_results`, scoped preconditions (ADR-30 §4) and the
 * state machine staged → attached → detached.
 */
const photo = () => noiseImage(64, 48, 'jpeg');
const validEntries = validator('streams.entries');

describe('image mutations', () => {
  it('creates an entry with images in one transaction and lists them in order', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner21');
    const member = await f.member('member21');
    const streamId = await f.share(owner, member);
    const a = (await f.upload(owner, streamId, await photo())).imageId;
    const b = (
      await f.upload(owner, streamId, await noiseImage(30, 90, 'jpeg'))
    ).imageId;
    const before = await owner.read(streamId);
    const entryId = await f.createWithImages(
      owner,
      streamId,
      [b, a],
      'Zwei Fotos',
    );
    const index = await f.index(member, streamId);
    expect(index.revision).toBe(String(Number(before.revision) + 1));
    expect(index.images).toEqual([
      { entryId, imageId: b, position: 0, width: 30, height: 90 },
      { entryId, imageId: a, position: 1, width: 64, height: 48 },
    ]);
    expect(f.row(a)).toMatchObject({
      state: 'attached',
      entry_id: entryId,
      position: 1,
    });
    expect((await f.get(member, streamId, a)).statusCode).toBe(200);
    // The classic entry answer stays byte-identical: no image field.
    const page = await member.readRaw(streamId);
    const body = page.json<StreamEntriesResponse>();
    expect(validEntries(body)).toBe(true);
    expect(page.body).not.toMatch(/image/iu);
    expect(body.entries.at(-1)?.content).toEqual({
      text: 'Zwei Fotos',
      checked: false,
    });
    const receipt = f
      .raw()
      .prepare(
        "SELECT command_kind FROM online_results WHERE command_kind LIKE 'images:%'",
      )
      .all();
    expect(receipt).toEqual([{ command_kind: 'images:createWithImages' }]);
  });

  it('keeps the shared reminder (#262, schema 9) of a createWithImages item', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner28');
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const { epoch } = await f.scoped(owner, owner.defaultId);
    const content = {
      text: 'Foto mit Erinnerung',
      checked: false,
      price: { amountMinor: 250, currency: 'EUR' as const },
      due: { date: '2026-12-24' },
      remind: {
        before: { value: 2, unit: 'days' as const },
        zone: 'Europe/Berlin',
      },
    };
    await f.mutate(owner, owner.defaultId, {
      operationId: 'op-images-remind',
      precondition: { scope: 'epoch', epoch },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content,
        imageIds: [imageId],
      },
    });
    const page = await owner.readRaw(owner.defaultId);
    const body = page.json<StreamEntriesResponse>();
    expect(validEntries(body)).toBe(true);
    expect(body.entries.at(-1)?.content).toEqual(content);
    // „Scharf ab“ (ADR-33 §4) is stamped like a classic create with a due.
    expect(
      f
        .raw()
        .prepare(
          "SELECT due_remind_changed_at IS NOT NULL AS armed FROM entries WHERE text_content = 'Foto mit Erinnerung'",
        )
        .get(),
    ).toEqual({ armed: 1 });
    // A reminder without a due is refused before any write (ADR-33 §1).
    const second = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    expectImageError(
      await f.mutateRaw(owner, owner.defaultId, {
        operationId: 'op-images-remind-no-due',
        precondition: { scope: 'epoch', epoch },
        command: {
          kind: 'createWithImages',
          type: 'item',
          content: {
            text: 'Ohne Datum',
            checked: false,
            remind: content.remind,
          },
          imageIds: [second],
        },
      }),
      400,
      'INVALID_REQUEST',
    );
    expect(f.row(second)).toMatchObject({ state: 'staged' });
  });

  it('replays an operation exactly, resolves over the existing route and refuses a reused ID with another body', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner22');
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const { epoch } = await f.scoped(owner, owner.defaultId);
    const request = {
      operationId: 'op-images-replay',
      precondition: { scope: 'epoch' as const, epoch },
      command: {
        kind: 'createWithImages' as const,
        type: 'item' as const,
        content: { text: 'Foto', checked: false },
        imageIds: [imageId],
      },
    };
    const first = await f.mutate(owner, owner.defaultId, request);
    expect(await f.mutate(owner, owner.defaultId, request)).toEqual(first);
    expect((await owner.read(owner.defaultId)).entries).toHaveLength(1);
    const resolved = await owner.resolve(owner.defaultId, 'op-images-replay');
    expect(resolved.json()).toEqual(first);
    expectImageError(
      await f.mutateRaw(owner, owner.defaultId, {
        ...request,
        command: {
          ...request.command,
          content: { text: 'Anders', checked: false },
        },
      }),
      409,
      'CONFLICT',
    );
  });

  it('attaches and detaches with the entry token; stale tokens and every invalid target answer 409 without change', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner23');
    const member = await f.member('member23');
    const streamId = await f.share(owner, member);
    const first = (await f.upload(owner, streamId, await photo())).imageId;
    const entryId = await f.createWithImages(owner, streamId, [first]);
    const stale = await f.scoped(owner, streamId);
    const second = (await f.upload(owner, streamId, await photo())).imageId;
    expect(
      (await f.entryCommand(owner, streamId, 'attach', entryId, second))
        .statusCode,
    ).toBe(200);
    expect(
      (await f.index(owner, streamId)).images.map((i) => [
        i.imageId,
        i.position,
      ]),
    ).toEqual([
      [first, 0],
      [second, 1],
    ]);
    // The attach changed the entry: its old token is stale now.
    const third = (await f.upload(owner, streamId, await photo())).imageId;
    expectImageError(
      await f.mutateRaw(owner, streamId, {
        operationId: randomUUID(),
        precondition: {
          scope: 'entries',
          entries: { [entryId]: stale.entryPreconditions[entryId]! },
        },
        command: { kind: 'attach', entryId, imageId: third },
      }),
      409,
      'CONFLICT',
    );
    expect(f.row(third)).toMatchObject({ state: 'staged' });
    // Another member may detach (like deleting an entry) but not attach the
    // uploader's staged image.
    expectImageError(
      await f.entryCommand(member, streamId, 'attach', entryId, third),
      409,
      'CONFLICT',
    );
    expect(
      (await f.entryCommand(member, streamId, 'detach', entryId, first))
        .statusCode,
    ).toBe(200);
    expect(f.row(first)).toMatchObject({
      state: 'detached',
      position: null,
      entry_id: entryId,
    });
    expectImageError(await f.get(owner, streamId, first), 404, 'NOT_FOUND');
    // No way back for a detached image, no second detach.
    expectImageError(
      await f.entryCommand(owner, streamId, 'attach', entryId, first),
      409,
      'CONFLICT',
    );
    expectImageError(
      await f.entryCommand(owner, streamId, 'detach', entryId, first),
      409,
      'CONFLICT',
    );
    // No renumbering: the free slot 0 is reused by the next attach.
    expect(
      (await f.entryCommand(owner, streamId, 'attach', entryId, third))
        .statusCode,
    ).toBe(200);
    expect(
      (await f.index(owner, streamId)).images.map((i) => [
        i.imageId,
        i.position,
      ]),
    ).toEqual([
      [third, 0],
      [second, 1],
    ]);
  });

  it('refuses foreign, cross-stream and too many images, headings and deleted entries', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner24');
    const member = await f.member('member24');
    const streamId = await f.share(owner, member);
    const foreign = (await f.upload(member, streamId, await photo())).imageId;
    const elsewhere = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const { epoch } = await f.scoped(owner, streamId);
    const create = (imageIds: string[]) =>
      f.mutateRaw(owner, streamId, {
        operationId: randomUUID(),
        precondition: { scope: 'epoch', epoch },
        command: {
          kind: 'createWithImages',
          type: 'item',
          content: { text: 'x', checked: false },
          imageIds,
        },
      });
    const mine = (await f.upload(owner, streamId, await photo())).imageId;
    for (const ids of [[foreign], [elsewhere], [mine, foreign], [randomUUID()]])
      expectImageError(await create(ids), 409, 'CONFLICT');
    expect((await owner.read(streamId)).entries).toEqual([]);
    expect(f.row(mine)).toMatchObject({ state: 'staged' });
    expectImageError(await create([]), 400, 'INVALID_REQUEST');
    // Four is the maximum per entry.
    const four = [];
    for (let i = 0; i < 4; i++)
      four.push((await f.upload(owner, streamId, await photo())).imageId);
    const entryId = await f.createWithImages(owner, streamId, four);
    expectImageError(
      await f.entryCommand(owner, streamId, 'attach', entryId, mine),
      409,
      'CONFLICT',
    );
    // Headings never carry images.
    const page = await owner.read(streamId);
    expect(
      (
        await owner.mutate(streamId, page.precondition, {
          kind: 'create',
          type: 'heading',
          content: { text: 'Kopf' },
        })
      ).statusCode,
    ).toBe(200);
    const heading = (await owner.read(streamId)).entries.find(
      (e) => e.type === 'heading',
    )!.entryId;
    expectImageError(
      await f.entryCommand(owner, streamId, 'attach', heading, mine),
      409,
      'CONFLICT',
    );
    // A precondition for another entry than the command's target is a 400.
    const tokens = await f.scoped(owner, streamId);
    expectImageError(
      await f.mutateRaw(owner, streamId, {
        operationId: randomUUID(),
        precondition: {
          scope: 'entries',
          entries: { [heading]: tokens.entryPreconditions[heading]! },
        },
        command: { kind: 'attach', entryId, imageId: mine },
      }),
      400,
      'INVALID_REQUEST',
    );
  });

  it('hides images with their deleted entry and brings them back with undo', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner25');
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const entryId = await f.createWithImages(owner, owner.defaultId, [imageId]);
    const tokenBefore = (await f.scoped(owner, owner.defaultId))
      .entryPreconditions[entryId]!;
    const page = await owner.read(owner.defaultId);
    const deletion = await owner.mutate(owner.defaultId, page.precondition, {
      kind: 'delete',
      entryId,
    });
    expect(deletion.statusCode).toBe(200);
    expect((await f.index(owner, owner.defaultId)).images).toEqual([]);
    // A deleted entry has no token any more; an old one is refused.
    expectImageError(
      await f.mutateRaw(owner, owner.defaultId, {
        operationId: randomUUID(),
        precondition: { scope: 'entries', entries: { [entryId]: tokenBefore } },
        command: { kind: 'detach', entryId, imageId },
      }),
      409,
      'CONFLICT',
    );
    const after = await owner.read(owner.defaultId);
    const undo = await owner.mutate(owner.defaultId, after.precondition, {
      kind: 'undo',
      deleteOperationId: deletion.json<{ operationId: string }>().operationId,
    });
    expect(undo.statusCode).toBe(200);
    expect(
      (await f.index(owner, owner.defaultId)).images.map((i) => i.imageId),
    ).toEqual([imageId]);
    expect((await f.get(owner, owner.defaultId, imageId)).statusCode).toBe(200);
  });

  it('requires CSRF and membership with write rights', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner26');
    const stranger = await f.member('stranger26');
    const imageId = (await f.upload(owner, owner.defaultId, await photo()))
      .imageId;
    const { epoch } = await f.scoped(owner, owner.defaultId);
    const request = {
      operationId: randomUUID(),
      precondition: { scope: 'epoch', epoch },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text: 'x', checked: false },
        imageIds: [imageId],
      },
    };
    expectImageError(
      await f.mutateRaw(stranger, owner.defaultId, request),
      403,
      'FORBIDDEN',
    );
    expectImageError(
      await f.app.inject({
        method: 'POST',
        url: `/v1/streams/${owner.defaultId}/image-mutations`,
        headers: { cookie: owner.cookie, origin: owner.headers.origin },
        payload: request,
      }),
      403,
      'FORBIDDEN',
    );
    expect(f.row(imageId)).toMatchObject({ state: 'staged' });
  });
});
