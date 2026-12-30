import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  OnlineCommand,
  StreamPreviewsResponse,
} from '@dream-stream/contracts';
import { STREAM_PREVIEWS_SQL } from '../src/storage/stream-previews.js';
import { validator } from './agent-fixture.js';
import { imagesFixture } from './images-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-45 section 1: `GET /v1/stream-previews`, cookie session only, real
 * temporary SQLite via `Fastify.inject`.
 */
const validList = validator('streamPreviews.list');

function helpers(f: ReturnType<typeof sharingFixture>) {
  const request = (headers: Record<string, string> = {}) =>
    f.app.inject({ method: 'GET', url: '/v1/stream-previews', headers });
  const get = async (member: Member) => {
    const response = await request({ cookie: member.cookie });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<StreamPreviewsResponse>();
    expect(validList(body)).toBe(true);
    return body.previews;
  };
  const of = async (member: Member, streamId: string) =>
    (await get(member)).find((preview) => preview.streamId === streamId);
  /** Runs one command; returns the ID of a created entry. */
  const write = async (
    member: Member,
    streamId: string,
    command: OnlineCommand,
  ) => {
    const before = await member.read(streamId);
    const response = await member.mutate(
      streamId,
      before.precondition,
      command,
    );
    expect(response.statusCode, response.body).toBe(200);
    const after = await member.read(streamId);
    return after.order.find((id) => !before.order.includes(id)) ?? '';
  };
  const item = (member: Member, streamId: string, text: string) =>
    write(member, streamId, {
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
  const heading = (member: Member, streamId: string, text: string) =>
    write(member, streamId, {
      kind: 'create',
      type: 'heading',
      content: { text },
    });
  const check = (
    member: Member,
    streamId: string,
    entryId: string,
    text: string,
  ) =>
    write(member, streamId, {
      kind: 'edit',
      entryId,
      type: 'item',
      content: { text, checked: true },
    });
  return { request, get, of, write, item, heading, check };
}

function setup() {
  const f = sharingFixture();
  let tick = Date.now();
  /** The next writes get a later timestamp. */
  const later = () => f.setNow(new Date((tick += 1000)));
  later();
  return { f, later, ...helpers(f) };
}

describe('ADR-45 stream previews', () => {
  it('counts open items and shows the newest item, ignoring headings', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const streamId = await anna.createStream('Groceries');
    const empty = { streamId, openCount: 0, last: null };
    expect(await t.of(anna, streamId)).toEqual(empty);
    await t.heading(anna, streamId, 'Dairy');
    expect(await t.of(anna, streamId)).toEqual(empty);
    t.later();
    const milk = await t.item(anna, streamId, 'Milk');
    t.later();
    const bread = await t.item(anna, streamId, '**Bread** [x](y)');
    t.later();
    await t.heading(anna, streamId, 'Later');
    expect(await t.of(anna, streamId)).toEqual({
      streamId,
      openCount: 2,
      last: { text: '**Bread** [x](y)', by: null },
    });
    await t.check(anna, streamId, bread, '**Bread** [x](y)');
    expect((await t.of(anna, streamId))?.openCount).toBe(1);
    await t.check(anna, streamId, milk, 'Milk');
    expect(await t.of(anna, streamId)).toEqual({
      streamId,
      openCount: 0,
      last: { text: '**Bread** [x](y)', by: null },
    });
  });

  it('leaves out deleted entries', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const streamId = await anna.createStream('Groceries');
    await t.item(anna, streamId, 'Milk');
    t.later();
    const bread = await t.item(anna, streamId, 'Bread');
    await t.write(anna, streamId, { kind: 'delete', entryId: bread });
    expect(await t.of(anna, streamId)).toEqual({
      streamId,
      openCount: 1,
      last: { text: 'Milk', by: null },
    });
  });

  it('breaks a timestamp tie by entry ID', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const streamId = await anna.createStream('Groceries');
    const first = await t.item(anna, streamId, 'First');
    const second = await t.item(anna, streamId, 'Second');
    expect((await t.of(anna, streamId))?.last?.text).toBe(
      first > second ? 'First' : 'Second',
    );
  });

  it('cuts the text to 160 code points without splitting a pair', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const streamId = await anna.createStream('Groceries');
    await t.item(anna, streamId, `a${'\u{1F600}'.repeat(200)}`);
    expect((await t.of(anna, streamId))?.last?.text).toBe(
      `a${'\u{1F600}'.repeat(159)}`,
    );
  });

  it('lists only own live memberships, archived included, deleted not', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const ben = await t.f.member('ben');
    const archived = await anna.createStream('Archived');
    const deleted = await anna.createStream('Deleted');
    const foreign = await ben.createStream('Foreign');
    await t.item(ben, foreign, 'Secret');
    await t.item(anna, deleted, 'Gone');
    const put = await t.f.app.inject({
      method: 'PUT',
      url: `/v1/archived-streams/${archived}`,
      headers: anna.headers,
      payload: { archived: true },
    });
    expect(put.statusCode, put.body).toBe(200);
    await anna.deleteStream(deleted);
    expect((await t.get(anna)).map((p) => p.streamId).sort()).toEqual(
      [anna.defaultId, archived].sort(),
    );
  });

  it('names other accounts to every role and keeps a left member name', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const ben = await t.f.member('ben');
    const vera = await t.f.member('vera');
    const streamId = await t.f.share(anna, ben);
    await vera.accept((await anna.invite(streamId)).token);
    t.f
      .raw()
      .prepare(
        `UPDATE stream_members SET role = 'viewer'
         WHERE stream_id = ? AND user_id = ?`,
      )
      .run(streamId, vera.accountId);
    await t.item(ben, streamId, 'Milk');
    for (const [member, by] of [
      [anna, 'ben'],
      [vera, 'ben'],
      [ben, null],
    ] as const)
      expect(await t.of(member, streamId)).toEqual({
        streamId,
        openCount: 1,
        last: { text: 'Milk', by },
      });
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    expect((await t.of(anna, streamId))?.last).toEqual({
      text: 'Milk',
      by: 'ben',
    });
    expect(await t.of(ben, streamId)).toBeUndefined();
  });

  it('treats entries of agent tokens like those of their account', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const ben = await t.f.member('ben');
    const streamId = await t.f.share(anna, ben);
    const { token } = await anna.createToken({ scopes: ['read', 'create'] });
    const state = await t.f.agent(token, `/v1/agent/streams/${streamId}/state`);
    const created = await t.f.agentPost(
      token,
      `/v1/agent/streams/${streamId}/mutations`,
      {
        operationId: randomUUID(),
        precondition: state.json<{ precondition: string }>().precondition,
        command: {
          kind: 'create',
          type: 'item',
          content: { text: 'From the agent', checked: false },
        },
      },
    );
    expect(created.statusCode, created.body).toBe(200);
    expect((await t.of(anna, streamId))?.last?.by).toBeNull();
    expect((await t.of(ben, streamId))?.last?.by).toBe('anna');
  });

  it('refuses missing and expired sessions and agent tokens', async () => {
    const t = setup();
    const anna = await t.f.member('anna');
    const { token } = await anna.createToken();
    const expectRefused = async (headers: Record<string, string>) => {
      const response = await t.request(headers);
      expect(response.statusCode, response.body).toBe(401);
      expect(response.headers['cache-control']).toBe('no-store');
    };
    await expectRefused({});
    // Bearer tokens are refused app-wide outside the agent routes.
    for (const headers of [
      { authorization: `Bearer ${token}` },
      { authorization: `Bearer ${token}`, cookie: anna.cookie },
    ]) {
      const response = await t.request(headers);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.body).not.toContain('previews');
    }
    t.f.setNow(new Date('2099-01-01T00:00:00.000Z'));
    await expectRefused({ cookie: anna.cookie });
  });

  it('reads every entry lookup through an index', () => {
    const t = setup();
    const plan = t.f
      .raw()
      .prepare(`EXPLAIN QUERY PLAN ${STREAM_PREVIEWS_SQL}`)
      .all('user') as { detail: string }[];
    const entrySteps = plan
      .map((step) => step.detail)
      .filter((detail) => /^(SEARCH|SCAN) (open|last|newest)\b/u.test(detail));
    expect(entrySteps).toHaveLength(3);
    for (const detail of entrySteps)
      expect(detail).toMatch(/^SEARCH .* USING (COVERING )?INDEX /u);
  });
});

describe('ADR-45 stream previews after a move', () => {
  it('moves count and last item to the target stream', async () => {
    const f = await imagesFixture();
    const t = helpers(f);
    const anna = await f.member('anna');
    const source = await anna.createStream('Source');
    const target = await anna.createStream('Target');
    const moved = await t.item(anna, source, 'Moved');
    const url = `/v1/streams/${source}/item-transfers`;
    const page = await f.scoped(anna, source);
    const targets = (
      await f.app.inject({
        method: 'GET',
        url: `${url}/targets`,
        headers: { cookie: anna.cookie },
      })
    ).json<{ targets: { streamId: string; precondition: string }[] }>();
    const operationId = randomUUID();
    const prepared = await f.app.inject({
      method: 'POST',
      url: `${url}/prepare`,
      headers: anna.headers,
      payload: {
        operationId,
        entryIds: [moved],
        sourceOrderPrecondition: page.orderPrecondition,
        entryPreconditions: { [moved]: page.entryPreconditions[moved] },
        includeSource: false,
        targets: [
          {
            streamId: target,
            precondition: targets.targets.find(
              (candidate) => candidate.streamId === target,
            )!.precondition,
          },
        ],
      },
    });
    expect(prepared.statusCode, prepared.body).toBe(200);
    const committed = await f.app.inject({
      method: 'POST',
      url: `${url}/commit`,
      headers: anna.headers,
      payload: {
        operationId,
        prepareToken: prepared.json<{ prepareToken: string }>().prepareToken,
      },
    });
    expect(committed.json()).toMatchObject({ outcome: 'applied' });
    expect(await t.of(anna, source)).toEqual({
      streamId: source,
      openCount: 0,
      last: null,
    });
    expect(await t.of(anna, target)).toEqual({
      streamId: target,
      openCount: 1,
      last: { text: 'Moved', by: null },
    });
  });
});
