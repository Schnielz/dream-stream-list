import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  AgentTokenScope,
  OnlineMutationRequest,
  OnlineResult,
  Price,
  SearchResponse,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { fixture } from './agent-fixture.js';

/**
 * #202: the optional entry price travels with text and checkmark – same
 * precondition, receipts, undo, agent rights and restore. Real SQLite file,
 * real app via `Fastify.inject`.
 */

type Command = OnlineMutationRequest['command'];
type Fixture = ReturnType<typeof fixture>;
type Account = Awaited<ReturnType<Fixture['account']>>;

const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
const priceOf = (content: object | undefined): Price | undefined =>
  (content as { price?: Price } | undefined)?.price;

function harness(f: Fixture, owner: Account) {
  const read = (streamId = owner.defaultId) => owner.read(streamId);
  const request = async (
    command: Command,
    operationId: string = randomUUID(),
    precondition?: string,
  ): Promise<OnlineMutationRequest> => ({
    operationId,
    precondition: precondition ?? (await read()).precondition,
    command,
  });
  const app = (body: OnlineMutationRequest, headers = owner.headers) =>
    f.app.inject({
      method: 'POST',
      url: `/v1/streams/${owner.defaultId}/mutations`,
      headers,
      payload: body,
    });
  const create = async (text: string, price?: Price, checked = false) => {
    const response = await app(
      await request({
        kind: 'create',
        type: 'item',
        content: { text, checked, ...(price ? { price } : {}) },
      }),
    );
    expect(response.statusCode).toBe(200);
    const entries = (await read()).entries;
    return entries[entries.length - 1]!.entryId;
  };
  const content = async (entryId: string) =>
    (await read()).entries.find((entry) => entry.entryId === entryId)?.content;
  const edit = async (
    entryId: string,
    contentValue: { text: string; checked: boolean; price?: Price },
    precondition?: string,
    operationId?: string,
  ) =>
    app(
      await request(
        { kind: 'edit', entryId, type: 'item', content: contentValue },
        operationId,
        precondition,
      ),
    );
  const bearer = (token: string, body: OnlineMutationRequest) =>
    f.agentPost(token, `/v1/agent/streams/${owner.defaultId}/mutations`, body);
  const agentToken = async (scopes: readonly AgentTokenScope[]) =>
    (await owner.createToken({ name: `Agent ${scopes.join('+')}`, scopes }))
      .token;
  return { read, request, app, create, content, edit, bearer, agentToken };
}

describe('price on app writes (AC 2, 4)', () => {
  it('stores the price with a create and returns it on read; items without price carry no key', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const priced = await h.create('Milch', eur(199));
    const plain = await h.create('Brot');
    expect(await h.content(priced)).toEqual({
      text: 'Milch',
      checked: false,
      price: eur(199),
    });
    expect(await h.content(plain)).toEqual({ text: 'Brot', checked: false });
    expect(
      Object.keys((await h.content(plain)) as object).includes('price'),
    ).toBe(false);
    // Stored as integer cents plus currency, never as text or float.
    const row = f
      .raw()
      .prepare(
        'SELECT typeof(price_amount_minor) AS t, price_amount_minor AS a, price_currency AS c FROM entries WHERE id = ?',
      )
      .get(priced);
    expect(row).toEqual({ t: 'integer', a: 199, c: 'EUR' });
  });

  it('changes, keeps and removes the price with an edit like text and checkmark', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch', eur(199));
    expect(
      (
        await h.edit(id, {
          text: 'Milch 3,5 %',
          checked: true,
          price: { amountMinor: 249, currency: 'CHF' },
        })
      ).statusCode,
    ).toBe(200);
    expect(await h.content(id)).toEqual({
      text: 'Milch 3,5 %',
      checked: true,
      price: { amountMinor: 249, currency: 'CHF' },
    });
    // Content is the complete state: omitting the price removes it.
    expect(
      (await h.edit(id, { text: 'Milch 3,5 %', checked: true })).statusCode,
    ).toBe(200);
    expect(await h.content(id)).toEqual({ text: 'Milch 3,5 %', checked: true });
    const row = f
      .raw()
      .prepare(
        'SELECT price_amount_minor AS a, price_currency AS c FROM entries WHERE id = ?',
      )
      .get(id);
    expect(row).toEqual({ a: null, c: null });
  });

  it('rejects a stale precondition without changing text, checkmark or price (409)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch', eur(199));
    const stale = (await h.read()).precondition;
    await h.create('Anderes'); // rotates the precondition
    const response = await h.edit(
      id,
      { text: 'Milch', checked: false, price: eur(999) },
      stale,
    );
    expect(response.statusCode).toBe(409);
    expect(await h.content(id)).toEqual({
      text: 'Milch',
      checked: false,
      price: eur(199),
    });
  });

  it('restores the price with Undo of a delete and of a batch delete', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const first = await h.create('Milch', eur(199));
    const second = await h.create('Brot', {
      amountMinor: 350,
      currency: 'GBP',
    });
    const keep = await h.create('Bleibt');
    const before = (await h.read()).entries;

    const single = await h.request({ kind: 'delete', entryId: first });
    expect((await h.app(single)).statusCode).toBe(200);
    expect((await h.content(first)) === undefined).toBe(true);
    expect(
      (
        await h.app(
          await h.request({
            kind: 'undo',
            deleteOperationId: single.operationId,
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect((await h.read()).entries).toEqual(before);

    const batch = await h.request({
      kind: 'deleteMany',
      entryIds: [first, second],
    });
    expect((await h.app(batch)).statusCode).toBe(200);
    expect(
      (
        await h.app(
          await h.request({
            kind: 'undo',
            deleteOperationId: batch.operationId,
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect((await h.read()).entries).toEqual(before);
    expect((await h.content(keep))?.text).toBe('Bleibt');
  });

  it('includes the price in the receipt identity: replay answers the stored result, a different price under the same operation ID is a conflict', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch', eur(199));
    const operationId = randomUUID();
    const body = await h.request(
      {
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false, price: eur(249) },
      },
      operationId,
    );
    const first = await h.app(body);
    expect(first.statusCode).toBe(200);
    // Exact replay: same result, no second effect.
    const replay = await h.app(body);
    expect(replay.statusCode).toBe(200);
    expect(replay.json<OnlineResult>()).toEqual(first.json<OnlineResult>());
    // Same operation ID, different price: digest differs → 409, price stays.
    const changed = await h.app({
      ...body,
      command: {
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false, price: eur(1) },
      },
    });
    expect(changed.statusCode).toBe(409);
    // Same operation ID, price dropped: also a different request.
    const dropped = await h.app({
      ...body,
      command: {
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false },
      },
    });
    expect(dropped.statusCode).toBe(409);
    expect(priceOf(await h.content(id))).toEqual(eur(249));
  });

  it.each([
    ['float amount', { amountMinor: 1.5, currency: 'EUR' }],
    ['negative amount', { amountMinor: -1, currency: 'EUR' }],
    ['amount above range', { amountMinor: 100_000_000, currency: 'EUR' }],
    ['unknown currency', { amountMinor: 100, currency: 'JPY' }],
    ['lower-case currency', { amountMinor: 100, currency: 'eur' }],
    ['text amount', { amountMinor: '100', currency: 'EUR' }],
    ['extra field', { amountMinor: 100, currency: 'EUR', formatted: 'x' }],
    ['null', null],
  ])(
    'rejects an invalid price (%s) with 400 and no mutation',
    async (_n, price) => {
      const f = fixture();
      const owner = await f.account('owner');
      const h = harness(f, owner);
      const before = await h.read();
      const response = await f.app.inject({
        method: 'POST',
        url: `/v1/streams/${owner.defaultId}/mutations`,
        headers: owner.headers,
        payload: {
          operationId: randomUUID(),
          precondition: before.precondition,
          command: {
            kind: 'create',
            type: 'item',
            content: { text: 'x', checked: false, price },
          },
        },
      });
      expect(response.statusCode).toBe(400);
      expect(await h.read()).toEqual(before);
    },
  );

  it('rejects a price on a heading (create and edit) with 400', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    await owner.createItem(owner.defaultId, 'Eintrag');
    const before = await h.read();
    const post = (command: unknown) =>
      f.app.inject({
        method: 'POST',
        url: `/v1/streams/${owner.defaultId}/mutations`,
        headers: owner.headers,
        payload: {
          operationId: randomUUID(),
          precondition: before.precondition,
          command,
        },
      });
    expect(
      (
        await post({
          kind: 'create',
          type: 'heading',
          content: { text: 'Kopf', price: eur(100) },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post({
          kind: 'edit',
          entryId: before.entries[0]!.entryId,
          type: 'heading',
          content: { text: 'Kopf', price: eur(100) },
        })
      ).statusCode,
    ).toBe(400);
    expect(await h.read()).toEqual(before);
  });

  it('keeps another account out: its entries (with prices) are 403 for reads and writes', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const h = harness(f, owner);
    await h.create('Privat', eur(4999));
    const read = await f.app.inject({
      method: 'GET',
      url: `/v1/streams/${owner.defaultId}/entries`,
      headers: { cookie: other.cookie },
    });
    expect(read.statusCode).toBe(403);
    expect(read.body).not.toContain('4999');
    const write = await h.app(
      await h.request({
        kind: 'create',
        type: 'item',
        content: { text: 'Fremd', checked: false, price: eur(1) },
      }),
      other.headers,
    );
    expect(write.statusCode).toBe(403);
  });

  it('does not search the price: text only (AC 14)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    await h.create('Milch', eur(1299));
    const search = async (q: string) =>
      (
        await f.app.inject({
          method: 'GET',
          url: `/v1/search?q=${encodeURIComponent(q)}`,
          headers: { cookie: owner.cookie },
        })
      ).json<SearchResponse>();
    expect((await search('Milch')).hits).toHaveLength(1);
    expect((await search('12,99')).hits).toHaveLength(0);
    expect((await search('1299')).hits).toHaveLength(0);
    expect((await search('EUR')).hits).toHaveLength(0);
    const hit = (await search('Milch')).hits[0]!;
    expect(Object.keys(hit).sort()).toEqual(
      ['checked', 'entryId', 'streamId', 'streamName', 'text', 'type'].sort(),
    );
  });
});

describe('price for agents (AC 4)', () => {
  it('reads the price with the read right, on the same entries response as the app', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    await h.create('Milch', eur(199));
    await h.create('Brot');
    const token = await h.agentToken(['read']);
    const response = await f.agent(
      token,
      `/v1/agent/streams/${owner.defaultId}/entries`,
    );
    expect(response.statusCode).toBe(200);
    const body = response.json<StreamEntriesResponse>();
    expect(body.entries.map((entry) => entry.content)).toEqual([
      { text: 'Milch', checked: false, price: eur(199) },
      { text: 'Brot', checked: false },
    ]);
  });

  it('never exposes the price through the text-free state route', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch', eur(199));
    const token = await h.agentToken(['create']);
    const response = await f.agent(
      token,
      `/v1/agent/streams/${owner.defaultId}/state`,
    );
    expect(response.statusCode).toBe(200);
    // #229: compare the exact structure; random UUIDs may contain „199“.
    expect(response.json()).toEqual({
      precondition: (await h.read()).precondition,
      entries: [{ entryId: id, type: 'item' }],
    });
  });

  it('sets and changes a price with the edit right only, and creates with a price with the create right', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch');

    // `create` right alone: may create with price, may not edit.
    const creator = await h.agentToken(['create']);
    expect(
      (
        await h.bearer(
          creator,
          await h.request({
            kind: 'create',
            type: 'item',
            content: { text: 'Neu', checked: false, price: eur(500) },
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect((await h.read()).entries.at(-1)?.content).toEqual({
      text: 'Neu',
      checked: false,
      price: eur(500),
    });
    const denied = await h.bearer(
      creator,
      await h.request({
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false, price: eur(1) },
      }),
    );
    // `create` has no right to edit at all (403 even before the precondition).
    expect(denied.statusCode).toBe(403);
    expect(await h.content(id)).toEqual({ text: 'Milch', checked: false });

    const editor = await h.agentToken(['edit']);
    const ok = await h.bearer(
      editor,
      await h.request({
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false, price: eur(199) },
      }),
    );
    expect(ok.statusCode).toBe(200);
    expect(await h.content(id)).toEqual({
      text: 'Milch',
      checked: false,
      price: eur(199),
    });
  });

  it('does not detect prices in agent text: it is stored exactly as sent', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const creator = await h.agentToken(['create']);
    const response = await h.bearer(
      creator,
      await h.request({
        kind: 'create',
        type: 'item',
        content: { text: 'Milch 1,99 €', checked: false },
      }),
    );
    expect(response.statusCode).toBe(200);
    expect((await h.read()).entries[0]?.content).toEqual({
      text: 'Milch 1,99 €',
      checked: false,
    });
  });

  it('lets a check-only token toggle the checkmark only while text AND price stay identical', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const priced = await h.create('Milch', eur(199));
    const plain = await h.create('Brot');
    const checker = await h.agentToken(['check']);
    const send = async (
      entryId: string,
      content: { text: string; checked: boolean; price?: Price },
    ) =>
      h.bearer(
        checker,
        await h.request({ kind: 'edit', entryId, type: 'item', content }),
      );

    // Same text, same price, flipped checkmark: allowed.
    expect(
      (
        await send(priced, {
          text: 'Milch',
          checked: true,
          price: eur(199),
        })
      ).statusCode,
    ).toBe(200);
    expect(await h.content(priced)).toEqual({
      text: 'Milch',
      checked: true,
      price: eur(199),
    });
    // Changing the price needs the edit right.
    const changed = await send(priced, {
      text: 'Milch',
      checked: false,
      price: eur(1),
    });
    expect(changed.statusCode).toBe(403);
    // Dropping the price (content omits it) is a change as well.
    const dropped = await send(priced, { text: 'Milch', checked: false });
    expect(dropped.statusCode).toBe(403);
    // Adding a price to an entry without one needs the edit right too.
    const added = await send(plain, {
      text: 'Brot',
      checked: true,
      price: eur(100),
    });
    expect(added.statusCode).toBe(403);
    expect(await h.content(priced)).toEqual({
      text: 'Milch',
      checked: true,
      price: eur(199),
    });
    expect(await h.content(plain)).toEqual({ text: 'Brot', checked: false });
    // Without a price on either side the old check-only behaviour stays.
    expect(
      (await send(plain, { text: 'Brot', checked: true })).statusCode,
    ).toBe(200);
  });

  it('keeps agent receipts apart from app receipts and includes the price in the agent digest', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const h = harness(f, owner);
    const id = await h.create('Milch');
    const editor = await h.agentToken(['edit']);
    const body = await h.request({
      kind: 'edit',
      entryId: id,
      type: 'item',
      content: { text: 'Milch', checked: false, price: eur(199) },
    });
    expect((await h.bearer(editor, body)).statusCode).toBe(200);
    expect((await h.bearer(editor, body)).statusCode).toBe(200); // replay
    const conflicting = await h.bearer(editor, {
      ...body,
      command: {
        kind: 'edit',
        entryId: id,
        type: 'item',
        content: { text: 'Milch', checked: false, price: eur(2) },
      },
    });
    expect(conflicting.statusCode).toBe(409);
    expect(priceOf(await h.content(id))).toEqual(eur(199));
  });
});
