import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  IMAGE_LIMITS,
  ITEM_TRANSFER_LIMITS,
  isOnlineResult,
  itemTransferApiErrorSchema,
  type ItemTransferPrepareRequest,
  type OnlineCommand,
  type ScopedStreamEntriesResponse,
} from '@dream-stream/contracts';
import { Ajv } from 'ajv';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';
import { cleanups, validator } from './agent-fixture.js';
import { imagesFixture, type ImagesFixture } from './images-fixture.js';
import { noiseImage } from './media-fixture.js';
import type { Member } from './sharing-fixture.js';

/**
 * #273 (ADR-34): atomic multi-target item transfer at the real boundary –
 * temporary SQLite file, the real Fastify app and a real `media` process
 * over the signature-checking S3 fake. No real NAS, no real user data.
 */
const validTargets = validator('itemTransfers.targets');
const validPrepare = validator('itemTransfers.prepare');
const validResult = validator('itemTransfers.commit');
const validError = new Ajv({ strict: true }).compile(
  itemTransferApiErrorSchema,
);
const FUTURE_AT = '2031-03-01T09:30:00Z';

type Fixture = ImagesFixture;

async function setup() {
  const f = await imagesFixture();
  const owner = await f.member('owner273');
  const editor = await f.member('editor273');
  const stranger = await f.member('stranger273');
  const url = (source: string, action: string) =>
    `/v1/streams/${source}/item-transfers/${action}`;
  const scoped = (who: Member, streamId: string) => f.scoped(who, streamId);
  const write = async (
    who: Member,
    streamId: string,
    command: OnlineCommand,
  ) => {
    const page = await who.read(streamId);
    const response = await who.mutate(streamId, page.precondition, command);
    expect(response.statusCode, response.body).toBe(200);
    const after = await who.read(streamId);
    return after.order.find((id) => !page.order.includes(id)) ?? null;
  };
  const item = (who: Member, streamId: string, text: string, extra = {}) =>
    write(who, streamId, {
      kind: 'create',
      type: 'item',
      content: { text, checked: false, ...extra },
    }).then((id) => id!);
  const heading = (who: Member, streamId: string, text: string) =>
    write(who, streamId, {
      kind: 'create',
      type: 'heading',
      content: { text },
    }).then((id) => id!);
  const targets = async (who: Member, source: string) => {
    const response = await f.app.inject({
      method: 'GET',
      url: url(source, 'targets'),
      headers: { cookie: who.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<{
      targets: { streamId: string; precondition: string; name: string }[];
    }>();
    expect(validTargets(body)).toBe(true);
    return body.targets;
  };
  /** A fresh, consistent envelope as the app builds it. */
  const envelope = async (
    who: Member,
    source: string,
    entryIds: string[],
    targetIds: string[],
    operationId: string = randomUUID(),
  ): Promise<ItemTransferPrepareRequest> => {
    const page: ScopedStreamEntriesResponse = await scoped(who, source);
    const fresh = await targets(who, source);
    return {
      operationId,
      entryIds,
      sourceOrderPrecondition: page.orderPrecondition,
      entryPreconditions: Object.fromEntries(
        entryIds.map((id) => [id, page.entryPreconditions[id] ?? '0-x']),
      ),
      includeSource: targetIds.includes(source),
      targets: targetIds
        .filter((id) => id !== source)
        .map((streamId) => ({
          streamId,
          precondition:
            fresh.find((target) => target.streamId === streamId)
              ?.precondition ?? 'unknown-token',
        })),
    };
  };
  const post = (
    who: Pick<Member, 'headers'>,
    source: string,
    action: string,
    payload: unknown,
  ) =>
    f.app.inject({
      method: 'POST',
      url: url(source, action),
      headers: who.headers,
      payload: payload as Record<string, unknown>,
    });
  const prepare = async (
    who: Member,
    source: string,
    body: ItemTransferPrepareRequest,
  ) => {
    const response = await post(who, source, 'prepare', body);
    expect(response.statusCode, response.body).toBe(200);
    const json = response.json<{
      outcome: string;
      prepareToken: string;
      imageCopies: number;
    }>();
    expect(validPrepare(json)).toBe(true);
    return json;
  };
  const commit = async (
    who: Member,
    source: string,
    operationId: string,
    prepareToken: string,
  ) => post(who, source, 'commit', { operationId, prepareToken });
  /** prepare + commit, expecting `applied`. */
  const transfer = async (
    who: Member,
    source: string,
    entryIds: string[],
    targetIds: string[],
  ) => {
    const body = await envelope(who, source, entryIds, targetIds);
    const prepared = await prepare(who, source, body);
    expect(prepared.outcome).toBe('prepared');
    const response = await commit(
      who,
      source,
      body.operationId,
      prepared.prepareToken,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(validResult(response.json())).toBe(true);
    expect(response.json()).toEqual({
      operationId: body.operationId,
      outcome: 'applied',
    });
    return { body, prepared };
  };
  const entryRow = (id: string) =>
    f.raw().prepare('SELECT * FROM entries WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
  const journal = (operationId: string) =>
    f
      .raw()
      .prepare('SELECT state FROM item_transfers WHERE operation_id = ?')
      .get(operationId) as { state: string } | undefined;
  const streamRow = (id: string) =>
    f
      .raw()
      .prepare(
        'SELECT revision, order_revision, precondition FROM streams WHERE id = ?',
      )
      .get(id) as {
      revision: number;
      order_revision: number;
      precondition: string;
    };
  const expectError = (
    response: { statusCode: number; body: string; json: <T>() => T },
    status: number,
    code: string,
  ) => {
    expect(response.statusCode, response.body).toBe(status);
    const body = response.json<{ error: { code: string } }>();
    expect(validError(body), response.body).toBe(true);
    expect(body.error.code).toBe(code);
  };
  return {
    f,
    owner,
    editor,
    stranger,
    write,
    item,
    heading,
    targets,
    envelope,
    post,
    prepare,
    commit,
    transfer,
    entryRow,
    journal,
    streamRow,
    expectError,
  };
}

const personalPut = (
  f: Fixture,
  who: Member,
  streamId: string,
  entryId: string,
  value: number,
) =>
  f.app.inject({
    method: 'PUT',
    url: `/v1/streams/${streamId}/entries/${entryId}/personal-reminder`,
    headers: who.headers,
    payload: { before: { value, unit: 'hours' }, zone: 'Europe/Berlin' },
  });

describe('#273 item transfer: semantics', () => {
  it('moves items to the end of one target, preserving every value, and tombstones the originals only on commit', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const keep = await t.item(t.owner, source, 'Bleibt');
    const a = await t.item(t.owner, source, 'Milch 1,49 €', {
      price: { amountMinor: 149, currency: 'EUR' },
      due: { at: FUTURE_AT, zone: 'Europe/Berlin' },
      remind: { before: { value: 2, unit: 'hours' }, zone: 'Europe/Berlin' },
    });
    const b = await t.item(t.owner, source, 'Brot', {
      due: { date: '2031-03-02' },
    });
    await t.write(t.owner, source, {
      kind: 'edit',
      entryId: b,
      type: 'item',
      content: { text: 'Brot', checked: true, due: { date: '2031-03-02' } },
    });
    const existing = await t.item(t.owner, target, 'Schon da');
    const lastHeading = await t.heading(t.owner, target, 'Letzte Rubrik');
    const before = { source: t.streamRow(source), target: t.streamRow(target) };
    const sourceBefore = await t.owner.read(source);

    // Prepare alone changes nothing visible.
    const body = await t.envelope(t.owner, source, [b, a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    expect(prepared.outcome).toBe('prepared');
    expect(await t.owner.read(source)).toEqual(sourceBefore);
    expect((await t.owner.read(target)).order).toEqual([existing, lastHeading]);

    const committedAt = new Date().toISOString();
    const response = await t.commit(
      t.owner,
      source,
      body.operationId,
      prepared.prepareToken,
    );
    expect(response.json()).toEqual({
      operationId: body.operationId,
      outcome: 'applied',
    });
    const sourceAfter = await t.owner.read(source);
    expect(sourceAfter.order).toEqual([keep]);
    expect(t.entryRow(a)['is_deleted']).toBe(1);
    const targetAfter = await t.owner.read(target);
    // Appended in source order (a before b), after the kept last heading.
    expect(targetAfter.order.slice(0, 2)).toEqual([existing, lastHeading]);
    const [copyA, copyB] = targetAfter.order
      .slice(2)
      .map((id) => targetAfter.entries.find((entry) => entry.entryId === id)!);
    expect(targetAfter.order).toHaveLength(4);
    expect(copyA!.entryId).not.toBe(a);
    expect(copyA!.content).toEqual({
      text: 'Milch 1,49 €',
      checked: false,
      price: { amountMinor: 149, currency: 'EUR' },
      due: { at: FUTURE_AT, zone: 'Europe/Berlin' },
      remind: { before: { value: 2, unit: 'hours' }, zone: 'Europe/Berlin' },
    });
    expect(copyB!.content).toEqual({
      text: 'Brot',
      checked: true,
      due: { date: '2031-03-02' },
    });
    // Author/date 4A: the mover and the commit time; no token author.
    const row = t.entryRow(copyA!.entryId);
    expect(row['creator_user_id']).toBe(t.owner.accountId);
    expect(row['created_by_token_id']).toBeNull();
    expect(String(row['created_at']) >= committedAt).toBe(true);
    expect(row['due_remind_changed_at']).toBe(row['created_at']);
    // One revision step per changed stream, fresh tokens.
    const after = { source: t.streamRow(source), target: t.streamRow(target) };
    for (const id of ['source', 'target'] as const) {
      expect(after[id].revision).toBe(before[id].revision + 1);
      expect(after[id].order_revision).toBe(before[id].order_revision + 1);
      expect(after[id].precondition).not.toBe(before[id].precondition);
    }
    // The generic resolve sees the minimal receipt, nothing more.
    const generic = await t.owner.resolve(source, body.operationId);
    expect(generic.statusCode).toBe(200);
    expect(isOnlineResult(generic.json())).toBe(true);
    expect(generic.json()).toMatchObject({ outcome: 'applied', undo: null });
    expect(t.journal(body.operationId)).toEqual({ state: 'applied' });
  });

  it('keeps the originals once at the end of the source and gives every other target independent items', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const one = await t.f.share(t.owner, t.editor, 'Ziel A');
    const two = await t.f.share(t.owner, t.editor, 'Ziel B');
    const a = await t.item(t.owner, source, 'A');
    const head = await t.heading(t.owner, source, 'Rubrik');
    const b = await t.item(t.owner, source, 'B');
    const c = await t.item(t.owner, source, 'C');
    // Click order differs from source order: the source order wins.
    await t.transfer(t.owner, source, [c, a], [source, one, two]);
    expect((await t.owner.read(source)).order).toEqual([head, b, a, c]);
    expect(t.entryRow(a)['is_deleted']).toBe(0);
    const ids = new Set<string>();
    for (const target of [one, two]) {
      const page = await t.editor.read(target);
      expect(page.entries.map((entry) => entry.content.text)).toEqual([
        'A',
        'C',
      ]);
      for (const id of page.order) ids.add(id);
    }
    expect(ids.size).toBe(4);
    expect([...ids].some((id) => id === a || id === c)).toBe(false);
  });

  it('only the source as target is a pure reorder without copies or re-arming', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const a = await t.item(t.owner, source, 'Termin', {
      due: { at: FUTURE_AT, zone: 'UTC' },
      remind: { before: { value: 1, unit: 'hours' }, zone: 'UTC' },
    });
    const b = await t.item(t.owner, source, 'B');
    expect((await personalPut(t.f, t.owner, source, a, 3)).statusCode).toBe(
      200,
    );
    const photo = await t.f.upload(
      t.owner,
      source,
      await noiseImage(40, 30, 'jpeg'),
    );
    const page = await t.f.scoped(t.owner, source);
    expect(
      (
        await t.f.mutateRaw(t.owner, source, {
          operationId: randomUUID(),
          precondition: {
            scope: 'entries',
            entries: { [a]: page.entryPreconditions[a]! },
          },
          command: { kind: 'attach', entryId: a, imageId: photo.imageId },
        })
      ).statusCode,
    ).toBe(200);
    const rowBefore = t.entryRow(a);
    const reminderBefore = t.f
      .raw()
      .prepare('SELECT * FROM personal_reminders WHERE entry_id = ?')
      .all(a);
    const copiesBefore = t.f.mediaCount('copy');
    const { prepared } = await t.transfer(t.owner, source, [a], [source]);
    expect(prepared.imageCopies).toBe(0);
    expect(t.f.mediaCount('copy')).toBe(copiesBefore);
    expect((await t.owner.read(source)).order).toEqual([b, a]);
    const rowAfter = t.entryRow(a);
    expect(rowAfter['changed_revision']).toBe(rowBefore['changed_revision']);
    expect(rowAfter['due_remind_changed_at']).toBe(
      rowBefore['due_remind_changed_at'],
    );
    expect(rowAfter['created_at']).toBe(rowBefore['created_at']);
    expect(
      t.f
        .raw()
        .prepare('SELECT * FROM personal_reminders WHERE entry_id = ?')
        .all(a),
    ).toEqual(reminderBefore);
    expect((await t.f.index(t.owner, source)).images).toHaveLength(1);
  });

  it('copies the mover’s own personal reminder only, never other members’ ones', async () => {
    const t = await setup();
    const source = await t.f.share(t.owner, t.editor, 'Quelle');
    const target = await t.f.share(t.owner, t.editor, 'Ziel');
    const a = await t.item(t.owner, source, 'Arzt', {
      due: { at: FUTURE_AT, zone: 'Europe/Berlin' },
    });
    expect((await personalPut(t.f, t.owner, source, a, 2)).statusCode).toBe(
      200,
    );
    expect((await personalPut(t.f, t.editor, source, a, 5)).statusCode).toBe(
      200,
    );
    // The editor moves the owner's item: editor is author, owner keeps
    // nothing personal in the target.
    await t.transfer(t.editor, source, [a], [target]);
    const [copy] = (await t.editor.read(target)).order;
    const rows = t.f
      .raw()
      .prepare(
        'SELECT user_id, before_value, armed_at FROM personal_reminders WHERE entry_id = ?',
      )
      .all(copy) as {
      user_id: string;
      before_value: number;
      armed_at: string;
    }[];
    expect(rows).toEqual([
      expect.objectContaining({ user_id: t.editor.accountId, before_value: 5 }),
    ]);
    expect(t.entryRow(copy!)['creator_user_id']).toBe(t.editor.accountId);
    // The tombstoned original keeps every personal row (inactive).
    expect(
      t.f
        .raw()
        .prepare(
          'SELECT COUNT(*) AS n FROM personal_reminders WHERE entry_id = ?',
        )
        .get(a),
    ).toEqual({ n: 2 });
  });

  it('copies both image variants per other target with new IDs, charged to the mover', async () => {
    const t = await setup();
    const source = await t.f.share(t.owner, t.editor, 'Bilder');
    const one = await t.f.share(t.editor, t.owner, 'Ziel 1');
    const two = t.editor.defaultId;
    const imageA = await t.f.upload(
      t.owner,
      source,
      await noiseImage(64, 48, 'jpeg'),
    );
    const imageB = await t.f.upload(
      t.owner,
      source,
      await noiseImage(30, 90, 'jpeg'),
    );
    const entry = await t.f.createWithImages(t.owner, source, [
      imageB.imageId,
      imageA.imageId,
    ]);
    const usedBefore = t.f.storage.imageQuotaUsed(t.editor.accountId);
    const ownerUsed = t.f.storage.imageQuotaUsed(t.owner.accountId);
    const { prepared } = await t.transfer(
      t.editor,
      source,
      [entry],
      [source, one, two],
    );
    expect(prepared.imageCopies).toBe(4);
    const sourceIndex = await t.f.index(t.editor, source);
    for (const target of [one, two]) {
      const index = await t.f.index(t.editor, target);
      expect(
        index.images.map(({ position, width, height }) => ({
          position,
          width,
          height,
        })),
      ).toEqual(
        sourceIndex.images.map(({ position, width, height }) => ({
          position,
          width,
          height,
        })),
      );
      for (const image of index.images) {
        expect([imageA.imageId, imageB.imageId]).not.toContain(image.imageId);
        const original = sourceIndex.images.find(
          (candidate) => candidate.position === image.position,
        )!;
        for (const variant of ['thumb', 'full']) {
          const copy = await t.f.get(t.editor, target, image.imageId, variant);
          const from = await t.f.get(
            t.editor,
            source,
            original.imageId,
            variant,
          );
          expect(copy.statusCode).toBe(200);
          expect(copy.rawPayload.equals(from.rawPayload)).toBe(true);
        }
      }
    }
    const rows = t.f
      .rows()
      .filter((row) => row['uploader_user_id'] === t.editor.accountId);
    expect(rows).toHaveLength(4);
    const copied = rows.reduce(
      (sum, row) =>
        sum + Number(row['full_bytes']) + Number(row['thumb_bytes']),
      0,
    );
    expect(t.f.storage.imageQuotaUsed(t.editor.accountId)).toBe(
      usedBefore + copied,
    );
    expect(t.f.storage.imageQuotaUsed(t.owner.accountId)).toBe(ownerUsed);
  });
});

describe('#273 item transfer: refusals without any change', () => {
  it('rejects foreign and missing streams uniformly with 403', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const a = await t.item(t.owner, source, 'A');
    const body = await t.envelope(t.owner, source, [a], [source]);
    for (const streamId of [t.stranger.defaultId, `stream-${randomUUID()}`]) {
      const foreign = {
        ...body,
        operationId: randomUUID(),
        targets: [{ streamId, precondition: 'x' }],
      };
      t.expectError(
        await t.post(t.owner, source, 'prepare', foreign),
        403,
        'FORBIDDEN',
      );
    }
    // A foreign source answers like a missing one.
    t.expectError(
      await t.post(t.stranger, source, 'prepare', body),
      403,
      'FORBIDDEN',
    );
    t.expectError(
      await t.f.app.inject({
        method: 'GET',
        url: `/v1/streams/${source}/item-transfers/targets`,
        headers: { cookie: t.stranger.cookie },
      }),
      403,
      'FORBIDDEN',
    );
    expect((await t.owner.read(source)).order).toEqual([a]);
  });

  it('answers 400 for inconsistent envelopes, 401 without session and 413 above the body limit', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const a = await t.item(t.owner, source, 'A');
    const target = await t.owner.createStream('Ziel');
    const body = await t.envelope(t.owner, source, [a], [target]);
    for (const invalid of [
      { ...body, entryPreconditions: { other: '1-x' } },
      { ...body, targets: [], includeSource: false },
      {
        ...body,
        targets: [...body.targets, { streamId: source, precondition: 'x' }],
      },
      { ...body, targets: [...body.targets, ...body.targets] },
      { ...body, extra: true },
    ])
      t.expectError(
        await t.post(t.owner, source, 'prepare', invalid),
        400,
        'INVALID_REQUEST',
      );
    t.expectError(
      await t.post(
        { headers: { ...t.owner.headers, cookie: '' } },
        source,
        'prepare',
        body,
      ),
      403,
      'FORBIDDEN',
    );
    const noSession = await t.f.app.inject({
      method: 'POST',
      url: `/v1/streams/${source}/item-transfers/prepare`,
      headers: {
        origin: t.owner.headers.origin,
        cookie: `dream_stream_csrf=${t.owner.headers['x-dream-stream-csrf']}`,
        'x-dream-stream-csrf': t.owner.headers['x-dream-stream-csrf'],
      },
      payload: body,
    });
    t.expectError(noSession, 401, 'UNAUTHENTICATED');
    const huge = {
      ...body,
      targets: Array.from({ length: 400 }, () => ({
        streamId: `stream-${randomUUID()}`,
        precondition: randomUUID(),
      })),
    };
    expect(JSON.stringify(huge).length).toBeGreaterThan(
      ITEM_TRANSFER_LIMITS.requestBytes,
    );
    const tooLarge = await t.post(t.owner, source, 'prepare', huge);
    expect(tooLarge.statusCode).toBe(413);
    expect(t.journal(body.operationId)).toBeUndefined();
  });

  it('refuses stale content, order, image or own reminder before and after prepare', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A', {
      due: { at: FUTURE_AT, zone: 'UTC' },
    });
    const unrelated = await t.item(t.owner, source, 'Unbeteiligt');
    const edit = (text: string) =>
      t.write(t.owner, source, {
        kind: 'edit',
        entryId: a,
        type: 'item',
        content: { text, checked: false, due: { at: FUTURE_AT, zone: 'UTC' } },
      });
    let hours = 1;
    const stale: [string, () => Promise<unknown>][] = [
      ['content', () => edit('A geändert')],
      ['order', () => t.item(t.owner, source, 'Neu')],
      ['target', () => t.item(t.owner, target, 'Im Ziel')],
      ['own reminder', () => personalPut(t.f, t.owner, source, a, ++hours)],
      [
        'image',
        async () => {
          const photo = await t.f.upload(
            t.owner,
            source,
            await noiseImage(20, 20, 'jpeg'),
          );
          const page = await t.f.scoped(t.owner, source);
          return t.f.mutateRaw(t.owner, source, {
            operationId: randomUUID(),
            precondition: {
              scope: 'entries',
              entries: { [a]: page.entryPreconditions[a]! },
            },
            command: { kind: 'attach', entryId: a, imageId: photo.imageId },
          });
        },
      ],
    ];
    for (const [name, change] of stale) {
      // Stale before prepare: 409, nothing stored.
      // (The own reminder is read by prepare itself, so only later counts.)
      if (name !== 'own reminder') {
        const early = await t.envelope(t.owner, source, [a], [target]);
        await change();
        t.expectError(
          await t.post(t.owner, source, 'prepare', early),
          409,
          'CONFLICT',
        );
        expect(t.journal(early.operationId), name).toBeUndefined();
      }
      // Stale after prepare: 409 at commit, sealed, still nothing moved.
      const body = await t.envelope(t.owner, source, [a], [target]);
      const prepared = await t.prepare(t.owner, source, body);
      await change();
      const sourceBefore = await t.owner.read(source);
      const targetBefore = await t.owner.read(target);
      t.expectError(
        await t.commit(
          t.owner,
          source,
          body.operationId,
          prepared.prepareToken,
        ),
        409,
        'CONFLICT',
      );
      expect(t.journal(body.operationId), name).toEqual({ state: 'cancelled' });
      expect(await t.owner.read(source), name).toEqual(sourceBefore);
      expect(await t.owner.read(target), name).toEqual(targetBefore);
      // A late commit of the sealed operation never applies.
      const again = await t.commit(
        t.owner,
        source,
        body.operationId,
        prepared.prepareToken,
      );
      expect(again.json(), name).toEqual({
        operationId: body.operationId,
        outcome: 'cancelled',
      });
    }
    // An unrelated item's text change does not block (entry-scoped).
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    await t.write(t.owner, source, {
      kind: 'edit',
      entryId: unrelated,
      type: 'item',
      content: { text: 'Unbeteiligt neu', checked: true },
    });
    expect(
      (await t.commit(t.owner, source, body.operationId, prepared.prepareToken))
        .statusCode,
    ).toBe(200);
  });

  it('refuses headings and items of another stream with 409', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const head = await t.heading(t.owner, source, 'Rubrik');
    const foreign = await t.item(t.owner, target, 'Woanders');
    for (const ids of [[head], [foreign]]) {
      const body = await t.envelope(t.owner, source, ids, [target]);
      t.expectError(
        await t.post(t.owner, source, 'prepare', body),
        409,
        'CONFLICT',
      );
    }
  });

  it('rolls back everything when the last target changed, was left or deleted before the commit', async () => {
    const t = await setup();
    const source = t.editor.defaultId;
    const first = await t.f.share(t.owner, t.editor, 'Erstes');
    const cases: [string, (last: string) => Promise<unknown>, number][] = [
      ['written', (last) => t.item(t.owner, last, 'Fremd'), 409],
      [
        'membership removed',
        (last) => t.owner.removeMember(last, t.editor.username),
        403,
      ],
      [
        'stream deleted',
        async (last) =>
          t.owner.deleteRaw(last, (await t.owner.read(last)).precondition),
        403,
      ],
    ];
    for (const [name, change, status] of cases) {
      const last = await t.f.share(t.owner, t.editor, `Letztes ${name}`);
      const a = await t.item(t.editor, source, `Eintrag ${name}`);
      const before = {
        source: await t.editor.read(source),
        first: await t.editor.read(first),
      };
      const body = await t.envelope(t.editor, source, [a], [first, last]);
      const prepared = await t.prepare(t.editor, source, body);
      await change(last);
      t.expectError(
        await t.commit(
          t.editor,
          source,
          body.operationId,
          prepared.prepareToken,
        ),
        status,
        status === 403 ? 'FORBIDDEN' : 'CONFLICT',
      );
      expect(await t.editor.read(source), name).toEqual(before.source);
      expect(await t.editor.read(first), name).toEqual(before.first);
      expect(t.journal(body.operationId), name).toEqual({ state: 'cancelled' });
    }
  });

  it('answers 401 after logout or session expiry and never commits', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A');
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    t.f.setNow(new Date(Date.now() + 400 * 24 * 60 * 60 * 1000));
    t.expectError(
      await t.commit(t.owner, source, body.operationId, prepared.prepareToken),
      401,
      'UNAUTHENTICATED',
    );
    t.f.setNow(null);
    await t.owner.logout();
    t.expectError(
      await t.commit(t.owner, source, body.operationId, prepared.prepareToken),
      401,
      'UNAUTHENTICATED',
    );
    expect(t.entryRow(a)['is_deleted']).toBe(0);
    expect(t.journal(body.operationId)).toEqual({ state: 'prepared' });
  });

  it('expires a plan by sealing it, never by freeing its operation ID', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A');
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    t.f.setNow(
      new Date(Date.now() + ITEM_TRANSFER_LIMITS.planMilliseconds + 60_000),
    );
    t.expectError(
      await t.commit(t.owner, source, body.operationId, prepared.prepareToken),
      409,
      'CONFLICT',
    );
    t.f.setNow(null);
    expect(t.journal(body.operationId)).toEqual({ state: 'cancelled' });
    // The same envelope again is a replay of the sealed operation.
    const replay = await t.prepare(t.owner, source, body);
    expect(replay).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
    expect(t.entryRow(a)['is_deleted']).toBe(0);
  });
});

describe('#273 item transfer: replay, resolve and fencing', () => {
  it('replays prepare and commit exactly without a second effect; another envelope is 409', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A');
    const b = await t.item(t.owner, source, 'B');
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    expect(await t.prepare(t.owner, source, body)).toEqual(prepared);
    const other = await t.envelope(
      t.owner,
      source,
      [b],
      [target],
      body.operationId,
    );
    t.expectError(
      await t.post(t.owner, source, 'prepare', other),
      409,
      'CONFLICT',
    );
    t.expectError(
      await t.commit(t.owner, source, body.operationId, 'wrong-token-1234567'),
      409,
      'CONFLICT',
    );
    for (let round = 0; round < 2; round++) {
      const response = await t.commit(
        t.owner,
        source,
        body.operationId,
        prepared.prepareToken,
      );
      expect(response.json()).toEqual({
        operationId: body.operationId,
        outcome: 'applied',
      });
    }
    expect((await t.owner.read(target)).order).toHaveLength(1);
    expect(await t.prepare(t.owner, source, body)).toEqual({
      operationId: body.operationId,
      outcome: 'applied',
    });
    const resolved = await t.post(t.owner, source, 'resolve', {
      operationId: body.operationId,
    });
    expect(resolved.json()).toEqual({
      operationId: body.operationId,
      outcome: 'applied',
    });
    // Abort after the commit is no rollback.
    const aborted = await t.post(t.owner, source, 'abort', {
      operationId: body.operationId,
    });
    expect(aborted.json()).toEqual({
      operationId: body.operationId,
      outcome: 'applied',
    });
    expect((await t.owner.read(target)).order).toHaveLength(1);
    // A classic mutation with this ID collides with the transfer receipt.
    const page = await t.owner.read(source);
    expect(
      (
        await t.owner.mutate(
          source,
          page.precondition,
          {
            kind: 'create',
            type: 'item',
            content: { text: 'x', checked: false },
          },
          body.operationId,
        )
      ).statusCode,
    ).toBe(409);
  });

  it('lets the old generic resolve seal an open transfer for good', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A');
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    const generic = await t.owner.resolve(source, body.operationId);
    expect(generic.json()).toMatchObject({ outcome: 'cancelled', undo: null });
    expect(isOnlineResult(generic.json())).toBe(true);
    expect(t.journal(body.operationId)).toEqual({ state: 'cancelled' });
    const late = await t.commit(
      t.owner,
      source,
      body.operationId,
      prepared.prepareToken,
    );
    expect(late.json()).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
    expect(t.entryRow(a)['is_deleted']).toBe(0);
    expect((await t.owner.read(target)).order).toEqual([]);
    // Resolve of an unknown operation seals it before any prepare.
    const unknown = randomUUID();
    const sealed = await t.post(t.owner, source, 'resolve', {
      operationId: unknown,
    });
    expect(sealed.json()).toEqual({
      operationId: unknown,
      outcome: 'cancelled',
    });
    const after = await t.envelope(t.owner, source, [a], [target], unknown);
    expect(await t.prepare(t.owner, source, after)).toEqual({
      operationId: unknown,
      outcome: 'cancelled',
    });
  });

  it('requires write access to the source to resolve', async () => {
    const t = await setup();
    const source = await t.f.share(t.owner, t.editor, 'Geteilt');
    const a = await t.item(t.editor, source, 'A');
    const body = await t.envelope(t.editor, source, [a], [source]);
    await t.prepare(t.editor, source, body);
    await t.owner.removeMember(source, t.editor.username);
    t.expectError(
      await t.post(t.editor, source, 'resolve', {
        operationId: body.operationId,
      }),
      403,
      'FORBIDDEN',
    );
  });

  it('never continues a plan of an earlier writer start', async () => {
    const t = await setup();
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const a = await t.item(t.owner, source, 'A');
    const body = await t.envelope(t.owner, source, [a], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    // A restart: a new writer on the same file (new epoch, new tokens).
    const restarted = buildApp({
      storage: openStorage({ databasePath: t.f.path }),
    });
    cleanups.push(() => restarted.close());
    expect(t.journal(body.operationId)).toEqual({ state: 'cancelled' });
    const late = await restarted.inject({
      method: 'POST',
      url: `/v1/streams/${source}/item-transfers/commit`,
      headers: t.owner.headers,
      payload: {
        operationId: body.operationId,
        prepareToken: prepared.prepareToken,
      },
    });
    expect(late.json()).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
    expect(t.entryRow(a)['is_deleted']).toBe(0);
  });
});

describe('#273 item transfer: images, quota, media and cleaner', () => {
  async function withImage(t: Awaited<ReturnType<typeof setup>>) {
    const source = t.owner.defaultId;
    const target = await t.owner.createStream('Ziel');
    const photo = await t.f.upload(
      t.owner,
      source,
      await noiseImage(64, 48, 'jpeg'),
    );
    const entry = await t.f.createWithImages(t.owner, source, [photo.imageId]);
    return { source, target, photo, entry };
  }

  it('blocks the whole transfer when the quota does not fit, before any copy', async () => {
    const t = await setup();
    const { source, target, entry } = await withImage(t);
    t.f
      .raw()
      .prepare(
        'UPDATE entry_images SET full_bytes = ? WHERE uploader_user_id = ?',
      )
      .run(IMAGE_LIMITS.quotaBytesPerAccount - 100, t.owner.accountId);
    const copies = t.f.mediaCount('copy');
    const body = await t.envelope(t.owner, source, [entry], [target]);
    t.expectError(
      await t.post(t.owner, source, 'prepare', body),
      409,
      'QUOTA_EXCEEDED',
    );
    expect(t.f.mediaCount('copy')).toBe(copies);
    expect(t.entryRow(entry)['is_deleted']).toBe(0);
  });

  it('blocks the whole transfer when media fails and seals the operation', async () => {
    const t = await setup();
    const { source, target, entry } = await withImage(t);
    const body = await t.envelope(t.owner, source, [entry], [target]);
    const copy = t.f.media.copy.bind(t.f.media);
    Object.assign(t.f.media, {
      copy: () => Promise.reject(new Error('NAS down')),
    });
    t.expectError(
      await t.post(t.owner, source, 'prepare', body),
      503,
      'IMAGE_STORAGE_UNAVAILABLE',
    );
    Object.assign(t.f.media, { copy });
    expect(t.journal(body.operationId)).toEqual({ state: 'cancelled' });
    expect(t.entryRow(entry)['is_deleted']).toBe(0);
    expect((await t.owner.read(target)).order).toEqual([]);
    expect(t.f.rows().filter((row) => row['stream_id'] === target)).toEqual([]);
  });

  it('publishes nothing when a copy finishes after abort, and removes it', async () => {
    const t = await setup();
    const { source, target, entry } = await withImage(t);
    const body = await t.envelope(t.owner, source, [entry], [target]);
    const copy = t.f.media.copy.bind(t.f.media);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    Object.assign(t.f.media, {
      copy: async (...args: Parameters<typeof copy>) => {
        started();
        await gate;
        return copy(...args);
      },
    });
    const pending = t.post(t.owner, source, 'prepare', body);
    await running;
    const aborted = await t.post(t.owner, source, 'abort', {
      operationId: body.operationId,
    });
    expect(aborted.json()).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
    release();
    const late = await pending;
    expect(late.json()).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
    Object.assign(t.f.media, { copy });
    expect(t.f.rows().filter((row) => row['stream_id'] === target)).toEqual([]);
    const reserved = t.f
      .raw()
      .prepare('SELECT state FROM item_transfer_images')
      .all();
    expect(reserved).toEqual([{ state: 'discarded' }]);
    // The late object was removed again.
    const removed = t.f.mediaCalls.filter(
      (call) => call.kind === 'remove' && call.streamId === target,
    );
    expect(removed.length).toBeGreaterThan(0);
  });

  it('keeps staged copies away from attach and uploads, and lets the cleaner seal expired plans', async () => {
    const t = await setup();
    const { source, target, entry } = await withImage(t);
    const body = await t.envelope(t.owner, source, [entry], [target]);
    const prepared = await t.prepare(t.owner, source, body);
    expect(prepared.imageCopies).toBe(1);
    const [staged] = t.f.rows().filter((row) => row['stream_id'] === target);
    expect(staged).toMatchObject({
      state: 'staged',
      uploader_user_id: t.owner.accountId,
    });
    const own = await t.item(t.owner, target, 'Eigenes');
    const response = await t.f.entryCommand(
      t.owner,
      target,
      'attach',
      own,
      String(staged!['id']),
    );
    expect(response.statusCode).toBe(409);
    const upload = await t.f.put(
      t.owner,
      target,
      String(staged!['id']),
      await noiseImage(10, 10, 'jpeg'),
    );
    expect(upload.statusCode).toBe(409);
    // The orphan sweep respects the reservation (row exists for it).
    expect(t.f.storage.imageRowExists(String(staged!['id']), target)).toBe(
      true,
    );
    // Expired: the cleaner seals the plan and removes the copy.
    t.f.setNow(
      new Date(Date.now() + ITEM_TRANSFER_LIMITS.planMilliseconds + 60_000),
    );
    const report = await t.f.cleaner.runOnce();
    t.f.setNow(null);
    expect(report.transferCopiesRemoved).toBe(1);
    expect(t.journal(body.operationId)).toEqual({ state: 'cancelled' });
    expect(t.f.row(String(staged!['id']))).toBeUndefined();
    expect(t.f.storage.imageRowExists(String(staged!['id']), target)).toBe(
      false,
    );
    const late = await t.commit(
      t.owner,
      source,
      body.operationId,
      prepared.prepareToken,
    );
    expect(late.json()).toEqual({
      operationId: body.operationId,
      outcome: 'cancelled',
    });
  });
});
