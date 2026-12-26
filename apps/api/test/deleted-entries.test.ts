import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  folderApiErrorSchema,
  type DeletedEntriesResponse,
  type OnlineCommand,
  type OnlineMutationRequest,
} from '@dream-stream/contracts';
import { Ajv } from 'ajv';
import { restoredOrder } from '../src/storage/deleted-entries.js';
import { origin, validator } from './agent-fixture.js';
import { imagesFixture } from './images-fixture.js';
import { noiseImage } from './media-fixture.js';
import type { Member } from './sharing-fixture.js';

/**
 * #189 (ADR-42): list and restore deleted entries at the real boundary –
 * temporary SQLite file, real app, real image cleaner.
 */
const validList = validator('deletedEntries.list');
const validRestore = validator('deletedEntries.restore');
const validError = new Ajv({ strict: true }).compile(folderApiErrorSchema);
const DAY = 24 * 60 * 60 * 1_000;
const WEEK = 7 * DAY;

async function setup() {
  const f = await imagesFixture();
  const owner = await f.member('owner189');
  const editor = await f.member('editor189');
  const outsider = await f.member('outsider189');
  const viewer = await f.member('viewer189');
  const stream = await f.share(owner, editor);
  await viewer.accept((await owner.invite(stream)).token);
  f.raw()
    .prepare(
      `UPDATE stream_members SET role = 'viewer'
       WHERE stream_id = ? AND user_id = ?`,
    )
    .run(stream, viewer.accountId);

  const write = async (
    command: OnlineCommand,
    who: Member = owner,
    streamId = stream,
    operationId: string = randomUUID(),
  ) => {
    const page = await who.read(streamId);
    const response = await who.mutate(
      streamId,
      page.precondition,
      command,
      operationId,
    );
    expect(response.statusCode, response.body).toBe(200);
    const after = await who.read(streamId);
    return after.order.find((id) => !page.order.includes(id)) ?? '';
  };
  const item = (text: string, extra = {}, streamId = stream) =>
    write(
      {
        kind: 'create',
        type: 'item',
        content: { text, checked: false, ...extra },
      },
      owner,
      streamId,
    );
  const heading = (text: string) =>
    write({ kind: 'create', type: 'heading', content: { text } });
  const remove = (entryId: string, streamId = stream) =>
    write({ kind: 'delete', entryId }, owner, streamId);
  const order = async (streamId = stream) => (await owner.read(streamId)).order;
  const revision = (streamId = stream) =>
    (
      f
        .raw()
        .prepare('SELECT revision FROM streams WHERE id = ?')
        .get(streamId) as { revision: number }
    ).revision;
  const deletedAtOf = (entryId: string) =>
    (
      f
        .raw()
        .prepare('SELECT deleted_at FROM entries WHERE id = ?')
        .get(entryId) as { deleted_at: string }
    ).deleted_at;

  const listRaw = (who: Member | null = owner, streamId = stream) =>
    f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/deleted-entries`,
      headers: who ? { cookie: who.cookie } : {},
    });
  const list = async (who: Member = owner, streamId = stream) => {
    const response = await listRaw(who, streamId);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<DeletedEntriesResponse>();
    expect(validList(body), response.body).toBe(true);
    return body;
  };
  const restoreRaw = (
    body: { entryId: string; deletedAt: string },
    headers: Record<string, string> = owner.headers,
    streamId = stream,
  ) =>
    f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/deleted-entries/restore`,
      headers,
      payload: body,
    });
  const restore = async (
    entryId: string,
    who: Member = owner,
    streamId = stream,
  ) => {
    const response = await restoreRaw(
      { entryId, deletedAt: deletedAtOf(entryId) },
      who.headers,
      streamId,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(validRestore(response.json()), response.body).toBe(true);
    expect(response.json()).toEqual({ entryId, restored: true });
  };
  const expectError = (
    response: { statusCode: number; body: string; json: <T>() => T },
    status: number,
  ) => {
    expect(response.statusCode, response.body).toBe(status);
    expect(validError(response.json()), response.body).toBe(true);
  };
  return {
    f,
    owner,
    editor,
    outsider,
    viewer,
    stream,
    write,
    item,
    heading,
    remove,
    order,
    revision,
    deletedAtOf,
    listRaw,
    list,
    restoreRaw,
    restore,
    expectError,
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** prepare + commit of an item transfer to `target` (ADR-34). */
async function transfer(
  t: Setup,
  entryId: string,
  target: string,
  includeSource: boolean,
) {
  const page = await t.f.scoped(t.owner, t.stream);
  const targets = (
    await t.f.app.inject({
      method: 'GET',
      url: `/v1/streams/${t.stream}/item-transfers/targets`,
      headers: { cookie: t.owner.cookie },
    })
  ).json<{ targets: { streamId: string; precondition: string }[] }>().targets;
  const operationId = randomUUID();
  const post = (action: string, payload: Record<string, unknown>) =>
    t.f.app.inject({
      method: 'POST',
      url: `/v1/streams/${t.stream}/item-transfers/${action}`,
      headers: t.owner.headers,
      payload,
    });
  const prepared = await post('prepare', {
    operationId,
    entryIds: [entryId],
    sourceOrderPrecondition: page.orderPrecondition,
    entryPreconditions: { [entryId]: page.entryPreconditions[entryId] },
    includeSource,
    targets: [
      {
        streamId: target,
        precondition: targets.find(
          (candidate) => candidate.streamId === target,
        )!.precondition,
      },
    ],
  });
  expect(prepared.statusCode, prepared.body).toBe(200);
  const committed = await post('commit', {
    operationId,
    prepareToken: prepared.json<{ prepareToken: string }>().prepareToken,
  });
  expect(committed.json()).toEqual({ operationId, outcome: 'applied' });
}

describe('#189 deleted entries: content', () => {
  it('brings back an item with price, due, reminder and image, and a heading', async () => {
    const t = await setup();
    const imageId = (
      await t.f.upload(t.owner, t.stream, await noiseImage(60, 40, 'jpeg'))
    ).imageId;
    const rich = await t.f.createWithImages(
      t.owner,
      t.stream,
      [imageId],
      'Milch',
    );
    await t.write({
      kind: 'edit',
      entryId: rich,
      type: 'item',
      content: {
        text: 'Milch',
        checked: true,
        price: { amountMinor: 149, currency: 'EUR' },
        due: { at: '2031-03-01T09:30:00Z', zone: 'Europe/Berlin' },
        remind: { before: { value: 2, unit: 'hours' }, zone: 'Europe/Berlin' },
      },
    });
    const head = await t.heading('Kühlregal');
    const before = await t.owner.read(t.stream);
    await t.remove(rich);
    await t.remove(head);

    const listed = await t.list();
    expect(listed.truncated).toBe(false);
    expect(listed.entries).toEqual([
      {
        entryId: head,
        type: 'heading',
        text: 'Kühlregal',
        deletedAt: t.deletedAtOf(head),
        byAgent: false,
        imageCount: 0,
      },
      {
        entryId: rich,
        type: 'item',
        text: 'Milch',
        deletedAt: t.deletedAtOf(rich),
        byAgent: false,
        imageCount: 1,
      },
    ]);

    await t.restore(head, t.editor);
    await t.restore(rich, t.editor);
    const after = await t.owner.read(t.stream);
    expect(after.order).toEqual(before.order);
    expect(after.entries).toEqual(before.entries);
    expect((await t.f.index(t.owner, t.stream)).images).toHaveLength(1);
    expect((await t.list()).entries).toEqual([]);
  });

  it('marks an agent deletion without naming the token; the app user restores it', async () => {
    const t = await setup();
    const id = await t.item('Vom Agenten gelöscht');
    const token = await t.owner.createToken({
      name: 'Geheimagent',
      scopes: ['read', 'delete'],
      deleteAcknowledged: true,
    });
    const state = await t.f.agent(
      token.token,
      `/v1/agent/streams/${t.stream}/state`,
    );
    const deleted = await t.f.agentPost(
      token.token,
      `/v1/agent/streams/${t.stream}/mutations`,
      {
        operationId: randomUUID(),
        precondition: state.json<{ precondition: string }>().precondition,
        command: { kind: 'delete', entryId: id },
      },
    );
    expect(deleted.statusCode, deleted.body).toBe(200);
    for (const who of [t.owner, t.editor]) {
      const response = await t.listRaw(who);
      expect((await t.list(who)).entries[0]).toMatchObject({
        entryId: id,
        byAgent: true,
      });
      expect(response.body).not.toContain('Geheimagent');
      expect(response.body).not.toContain(token.agentToken.tokenId);
    }
    await t.restore(id);
    expect(await t.order()).toEqual([id]);
    expect(
      t.f
        .raw()
        .prepare('SELECT changed_by_token_id FROM entries WHERE id = ?')
        .get(id),
    ).toEqual({ changed_by_token_id: null });
  });

  it('neither lists nor restores a moved entry; a copy leaves nothing behind', async () => {
    const t = await setup();
    const target = await t.owner.createStream('Ziel');
    const moved = await t.item('Verschoben');
    const copied = await t.item('Kopiert');
    await transfer(t, moved, target, false);
    await transfer(t, copied, target, true);
    expect((await t.list()).entries).toEqual([]);
    t.expectError(
      await t.restoreRaw({ entryId: moved, deletedAt: t.deletedAtOf(moved) }),
      409,
    );
    expect(await t.order()).toEqual([copied]);
  });
});

describe('#189 deleted entries: replay and window', () => {
  it('answers a repeated restore with success and writes nothing', async () => {
    const t = await setup();
    const id = await t.item('Brot');
    await t.remove(id);
    const body = { entryId: id, deletedAt: t.deletedAtOf(id) };
    expect((await t.restoreRaw(body)).statusCode).toBe(200);
    const revision = t.revision();
    const page = await t.owner.read(t.stream);
    const second = await t.restoreRaw(body);
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toEqual({ entryId: id, restored: true });
    expect(t.revision()).toBe(revision);
    expect(await t.owner.read(t.stream)).toEqual(page);
  });

  it('refuses an old restore once the entry was deleted again', async () => {
    const t = await setup();
    const id = await t.item('Brot');
    await t.remove(id);
    const body = { entryId: id, deletedAt: t.deletedAtOf(id) };
    expect((await t.restoreRaw(body)).statusCode).toBe(200);
    t.f.setNow(new Date(Date.now() + 60_000));
    await t.remove(id);
    t.expectError(await t.restoreRaw(body), 409);
    expect(await t.order()).toEqual([]);
  });

  it('keeps entries strictly inside 7 days; the cleaner never purges a restorable image', async () => {
    const t = await setup();
    const start = Date.now();
    t.f.setNow(new Date(start));
    const imageId = (
      await t.f.upload(t.owner, t.stream, await noiseImage(60, 40, 'jpeg'))
    ).imageId;
    const id = await t.f.createWithImages(t.owner, t.stream, [imageId]);
    await t.remove(id);
    const deletedAt = t.deletedAtOf(id);
    const body = { entryId: id, deletedAt };

    t.f.setNow(new Date(start + WEEK));
    expect(Date.parse(deletedAt)).toBe(start);
    expect((await t.list()).entries).toEqual([]);
    t.expectError(await t.restoreRaw(body), 409);
    await t.f.cleaner.runOnce();
    expect(t.f.row(imageId)?.['state']).toBe('attached');

    t.f.setNow(new Date(start + WEEK + 1));
    expect((await t.list()).entries).toEqual([]);
    t.expectError(await t.restoreRaw(body), 409);

    t.f.setNow(new Date(start + WEEK - 1));
    expect((await t.list()).entries).toHaveLength(1);
    await t.f.cleaner.runOnce();
    expect(t.f.row(imageId)?.['state']).toBe('attached');
    expect((await t.restoreRaw(body)).statusCode).toBe(200);
  });

  it('lists the newest 100 deletions and says that there are more', async () => {
    const t = await setup();
    const first = await t.item('Alt');
    await t.remove(first);
    const insert = t.f.raw().prepare(
      `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, text_content, is_completed, deleted_at)
       VALUES (?, ?, 'item', ?, ?, 1, ?, 0, ?)`,
    );
    const later = Date.parse(t.deletedAtOf(first)) + 1;
    for (let index = 0; index < 99; index++) {
      const at = new Date(later + index).toISOString();
      insert.run(
        randomUUID(),
        t.stream,
        at,
        t.owner.accountId,
        `E${index}`,
        at,
      );
    }
    t.f.setNow(new Date(later + 1_000));
    const full = await t.list();
    expect(full.entries).toHaveLength(100);
    expect(full.truncated).toBe(false);
    expect(full.entries[0]!.text).toBe('E98');
    const at = new Date(later + 500).toISOString();
    insert.run(randomUUID(), t.stream, at, t.owner.accountId, 'Neu', at);
    const cut = await t.list();
    expect(cut.entries).toHaveLength(100);
    expect(cut.truncated).toBe(true);
    expect(cut.entries[0]!.text).toBe('Neu');
    expect(cut.entries.map((entry) => entry.entryId)).not.toContain(first);
  });
});

describe('#189 deleted entries: position', () => {
  it('puts an entry behind the live predecessor, else before the successor, else at the end', () => {
    const snapshot = ['a', 'b', 'c', 'd'];
    expect(restoredOrder(['a', 'x', 'd'], snapshot, 'c')).toEqual([
      'a',
      'c',
      'x',
      'd',
    ]);
    expect(restoredOrder(['x', 'c', 'd'], snapshot, 'b')).toEqual([
      'x',
      'b',
      'c',
      'd',
    ]);
    expect(restoredOrder(['x', 'y'], snapshot, 'b')).toEqual(['x', 'y', 'b']);
    expect(restoredOrder(['x'], undefined, 'b')).toEqual(['x', 'b']);
  });

  it('restores a deleteMany one by one into the original order', async () => {
    const t = await setup();
    const ids: string[] = [];
    for (const text of ['a', 'b', 'c', 'd', 'e']) ids.push(await t.item(text));
    const [a, b, c, d, e] = ids as [string, string, string, string, string];
    await t.write({ kind: 'deleteMany', entryIds: [d, a, b, c] });
    expect(await t.order()).toEqual([e]);
    for (const id of [c, a, d, b]) await t.restore(id);
    expect(await t.order()).toEqual([a, b, c, d, e]);
  });

  it('keeps later changes of the order', async () => {
    const t = await setup();
    const a = await t.item('a');
    const b = await t.item('b');
    const c = await t.item('c');
    await t.remove(b);
    await t.write({ kind: 'reorder', order: [c, a] });
    await t.restore(b);
    expect(await t.order()).toEqual([c, a, b]);
  });
});

describe('#189 deleted entries: old state stays invalid', () => {
  it('refuses the old undo and old preconditions after a restore', async () => {
    const t = await setup();
    const id = await t.item('Brot');
    const page = await t.owner.read(t.stream);
    const scoped = await t.f.scoped(t.owner, t.stream);
    const operationId = randomUUID();
    await t.write(
      { kind: 'delete', entryId: id },
      t.owner,
      t.stream,
      operationId,
    );
    const deletedPage = await t.owner.read(t.stream);
    await t.restore(id);

    const current = (await t.owner.read(t.stream)).precondition;
    expect(current).not.toBe(page.precondition);
    const undo = { kind: 'undo', deleteOperationId: operationId } as const;
    for (const precondition of [deletedPage.precondition, current])
      expect(
        (await t.owner.mutate(t.stream, precondition, undo)).statusCode,
      ).toBe(409);
    const edit: OnlineMutationRequest['command'] = {
      kind: 'edit',
      entryId: id,
      type: 'item',
      content: { text: 'Alt', checked: false },
    };
    expect(
      (await t.owner.mutate(t.stream, page.precondition, edit)).statusCode,
    ).toBe(409);
    const scopedEdit = await t.f.app.inject({
      method: 'POST',
      url: `/v1/streams/${t.stream}/scoped-mutations`,
      headers: t.owner.headers,
      payload: {
        operationId: randomUUID(),
        precondition: {
          scope: 'entries',
          entries: { [id]: scoped.entryPreconditions[id] },
        },
        command: edit,
      },
    });
    expect(scopedEdit.statusCode, scopedEdit.body).toBe(409);
  });
});

describe('#189 deleted entries: access', () => {
  it('allows owner and editor only, with session and CSRF, never an agent', async () => {
    const t = await setup();
    const id = await t.item('Geheim');
    await t.remove(id);
    const body = { entryId: id, deletedAt: t.deletedAtOf(id) };
    for (const who of [t.outsider, t.viewer]) {
      t.expectError(await t.listRaw(who), 403);
      t.expectError(await t.restoreRaw(body, who.headers), 403);
    }
    t.expectError(await t.listRaw(null), 401);
    t.expectError(await t.restoreRaw(body, { origin }), 403);
    const noCsrf = Object.fromEntries(
      Object.entries(t.owner.headers).filter(
        ([name]) => name !== 'x-dream-stream-csrf',
      ),
    );
    expect(Object.keys(noCsrf)).toHaveLength(
      Object.keys(t.owner.headers).length - 1,
    );
    t.expectError(await t.restoreRaw(body, noCsrf), 403);
    t.expectError(
      await t.restoreRaw(body, {
        ...t.owner.headers,
        origin: 'https://evil.invalid',
      }),
      403,
    );
    const token = await t.owner.createToken({
      scopes: ['read', 'delete'],
      deleteAcknowledged: true,
    });
    // Bearer requests are refused outside the agent routes.
    const bearer = { authorization: `Bearer ${token.token}` };
    const agentList = await t.f.app.inject({
      method: 'GET',
      url: `/v1/streams/${t.stream}/deleted-entries`,
      headers: bearer,
    });
    const agentRestore = await t.restoreRaw(body, { ...bearer, origin });
    for (const response of [agentList, agentRestore]) {
      expect(response.statusCode, response.body).toBe(400);
      expect(response.body).not.toContain('Geheim');
    }
    expect(await t.order()).toEqual([]);
  });

  it('answers 404 for an entry of another stream or an unknown one', async () => {
    const t = await setup();
    const id = await t.item('Privat', {}, t.owner.defaultId);
    await t.remove(id, t.owner.defaultId);
    const deletedAt = t.deletedAtOf(id);
    t.expectError(await t.restoreRaw({ entryId: id, deletedAt }), 404);
    t.expectError(
      await t.restoreRaw({ entryId: randomUUID(), deletedAt }),
      404,
    );
    t.expectError(
      await t.restoreRaw({ entryId: id, deletedAt }, t.editor.headers),
      404,
    );
    expect(await t.order(t.owner.defaultId)).toEqual([]);
  });

  it('refuses a deleted stream', async () => {
    const t = await setup();
    const id = await t.item('Weg');
    await t.remove(id);
    await t.owner.deleteStream(t.stream);
    t.expectError(await t.listRaw(), 403);
  });
});
