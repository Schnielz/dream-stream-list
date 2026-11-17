import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  AgentTokenScope,
  Due,
  OnlineCommand,
  ScopedStreamEntriesResponse,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * #125 (ADR-32, E1 = B): the optional due date travels with text, checkmark
 * and price over every route – classic, scoped (ADR-30 Phase 2) and agent
 * (ADR-28) – through the one validation in `applyGuardedMutation`. Real
 * SQLite file, real app via `Fastify.inject`.
 */

const DAY: Due = { date: '2026-11-17' };
const TIMED: Due = { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' };
const OTHER: Due = { at: '2026-11-18T07:00:00Z', zone: 'America/New_York' };

type Content = {
  text: string;
  checked: boolean;
  due?: unknown;
  price?: unknown;
};
type Fixture = ReturnType<typeof sharingFixture>;

const edit = (entryId: string, content: Content) =>
  ({ kind: 'edit', entryId, type: 'item', content }) as OnlineCommand;
const create = (content: Content) =>
  ({ kind: 'create', type: 'item', content }) as OnlineCommand;

async function setup() {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const ben = await f.member('ben');
  const carla = await f.member('carla');
  const streamId = await f.share(anna, ben);
  return { f, anna, ben, carla, streamId, ...routes(f) };
}

function routes(f: Fixture) {
  const classic = async (
    who: Member,
    streamId: string,
    command: OnlineCommand,
    operationId: string = randomUUID(),
  ) =>
    who.mutate(
      streamId,
      (await who.read(streamId)).precondition,
      command,
      operationId,
    );
  const scopedRead = async (who: Member, streamId: string) => {
    const response = await f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/scoped-entries`,
      headers: { cookie: who.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<ScopedStreamEntriesResponse>();
  };
  const scoped = async (
    who: Member,
    streamId: string,
    command: OnlineCommand,
    page?: ScopedStreamEntriesResponse,
    operationId: string = randomUUID(),
  ) => {
    const fresh = page ?? (await scopedRead(who, streamId));
    const precondition =
      command.kind === 'edit'
        ? {
            scope: 'entries',
            entries: {
              [command.entryId]: fresh.entryPreconditions[command.entryId],
            },
          }
        : { scope: 'epoch', epoch: fresh.epoch };
    return f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/scoped-mutations`,
      headers: who.headers,
      payload: { operationId, precondition, command },
    });
  };
  const token = async (who: Member, scopes: readonly AgentTokenScope[]) =>
    (await who.createToken({ name: `Agent ${scopes.join('+')}`, scopes }))
      .token;
  const agent = async (
    who: Member,
    bearer: string,
    streamId: string,
    command: OnlineCommand,
    operationId: string = randomUUID(),
  ) =>
    f.agentPost(bearer, `/v1/agent/streams/${streamId}/mutations`, {
      operationId,
      precondition: (await who.read(streamId)).precondition,
      command,
    });
  const contentOf = async (who: Member, streamId: string, entryId: string) =>
    (await who.read(streamId)).entries.find((e) => e.entryId === entryId)
      ?.content;
  const lastId = async (who: Member, streamId: string) =>
    (await who.read(streamId)).order.at(-1)!;
  const dueRow = (entryId: string) =>
    f
      .raw()
      .prepare(
        'SELECT due_date AS date, due_at AS at, due_tz AS zone FROM entries WHERE id = ?',
      )
      .get(entryId);
  return {
    classic,
    scoped,
    scopedRead,
    token,
    agent,
    contentOf,
    lastId,
    dueRow,
  };
}

describe('due on the classic route', () => {
  it('creates with a day or a timed due, returns it on read, stores the columns; items without due carry no key', async () => {
    const { anna, streamId, classic, contentOf, lastId, dueRow } =
      await setup();
    expect(
      (
        await classic(
          anna,
          streamId,
          create({ text: 'Tag', checked: false, due: DAY }),
        )
      ).statusCode,
    ).toBe(200);
    const day = await lastId(anna, streamId);
    expect(
      (
        await classic(
          anna,
          streamId,
          create({ text: 'Termin', checked: false, due: TIMED }),
        )
      ).statusCode,
    ).toBe(200);
    const timed = await lastId(anna, streamId);
    await anna.createItem(streamId, 'Ohne');
    const plain = await lastId(anna, streamId);
    expect(await contentOf(anna, streamId, day)).toEqual({
      text: 'Tag',
      checked: false,
      due: DAY,
    });
    expect(await contentOf(anna, streamId, timed)).toEqual({
      text: 'Termin',
      checked: false,
      due: TIMED,
    });
    expect(await contentOf(anna, streamId, plain)).toEqual({
      text: 'Ohne',
      checked: false,
    });
    expect(dueRow(day)).toEqual({ date: '2026-11-17', at: null, zone: null });
    expect(dueRow(timed)).toEqual({
      date: null,
      at: '2026-11-17T13:30:00Z',
      zone: 'Europe/Berlin',
    });
    expect(dueRow(plain)).toEqual({ date: null, at: null, zone: null });
  });

  it('changes, switches shape and removes the due with an edit (edit without due removes it, ADR-18)', async () => {
    const { anna, streamId, classic, contentOf, lastId, dueRow } =
      await setup();
    await classic(
      anna,
      streamId,
      create({ text: 'Arzt', checked: false, due: DAY }),
    );
    const id = await lastId(anna, streamId);
    expect(
      (
        await classic(
          anna,
          streamId,
          edit(id, { text: 'Arzt', checked: false, due: TIMED }),
        )
      ).statusCode,
    ).toBe(200);
    expect(dueRow(id)).toEqual({
      date: null,
      at: '2026-11-17T13:30:00Z',
      zone: 'Europe/Berlin',
    });
    expect(
      (
        await classic(
          anna,
          streamId,
          edit(id, { text: 'Arzt', checked: true, due: DAY }),
        )
      ).statusCode,
    ).toBe(200);
    expect(dueRow(id)).toEqual({ date: '2026-11-17', at: null, zone: null });
    expect(
      (await classic(anna, streamId, edit(id, { text: 'Arzt', checked: true })))
        .statusCode,
    ).toBe(200);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: true,
    });
    expect(dueRow(id)).toEqual({ date: null, at: null, zone: null });
  });

  it('restores the due with Undo of a delete', async () => {
    const { anna, streamId, classic, lastId } = await setup();
    await classic(
      anna,
      streamId,
      create({ text: 'Arzt', checked: false, due: TIMED }),
    );
    const id = await lastId(anna, streamId);
    const before = (await anna.read(streamId)).entries;
    const deletion = randomUUID();
    expect(
      (await classic(anna, streamId, { kind: 'delete', entryId: id }, deletion))
        .statusCode,
    ).toBe(200);
    expect((await anna.read(streamId)).entries).toHaveLength(0);
    expect(
      (
        await classic(anna, streamId, {
          kind: 'undo',
          deleteOperationId: deletion,
        })
      ).statusCode,
    ).toBe(200);
    expect((await anna.read(streamId)).entries).toEqual(before);
  });

  it('includes the due in the receipt identity: exact replay answers the stored result, a different due under the same ID is a conflict', async () => {
    const { anna, streamId, classic, contentOf, lastId } = await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const { precondition } = await anna.read(streamId);
    const operationId = randomUUID();
    const first = await anna.mutate(
      streamId,
      precondition,
      edit(id, { text: 'Arzt', checked: false, due: DAY }),
      operationId,
    );
    expect(first.statusCode).toBe(200);
    const replay = await anna.mutate(
      streamId,
      precondition,
      edit(id, { text: 'Arzt', checked: false, due: DAY }),
      operationId,
    );
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());
    const reused = await anna.mutate(
      streamId,
      precondition,
      edit(id, { text: 'Arzt', checked: false, due: TIMED }),
      operationId,
    );
    expect(reused.statusCode).toBe(409);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
      due: DAY,
    });
    void classic;
  });

  it('rejects a stale precondition without changing the due (409)', async () => {
    const { anna, streamId, classic, contentOf, lastId } = await setup();
    await classic(
      anna,
      streamId,
      create({ text: 'Arzt', checked: false, due: DAY }),
    );
    const id = await lastId(anna, streamId);
    const stale = (await anna.read(streamId)).precondition;
    await anna.createItem(streamId, 'Anderes');
    const response = await anna.mutate(
      streamId,
      stale,
      edit(id, { text: 'Arzt', checked: false, due: TIMED }),
    );
    expect(response.statusCode).toBe(409);
    expect((await contentOf(anna, streamId, id))?.['due' as never]).toEqual(
      DAY,
    );
  });
});

describe('invalid dues: 400 INVALID_REQUEST on every route, no receipt, no partial write', () => {
  const calendarInvalid: [string, unknown][] = [
    ['30 February', { date: '2026-02-30' }],
    ['29 February 2025', { date: '2025-02-29' }],
    ['instant on 30 February', { at: '2026-02-30T10:00:00Z', zone: 'UTC' }],
    ['unknown zone', { at: '2026-11-17T10:00:00Z', zone: 'Mars/Base' }],
    [
      'zone in other case',
      { at: '2026-11-17T10:00:00Z', zone: 'europe/berlin' },
    ],
    ['offset as zone', { at: '2026-11-17T10:00:00Z', zone: '+0100' }],
  ];
  const shapeInvalid: [string, unknown][] = [
    [
      'day and instant',
      { date: '2026-11-17', at: '2026-11-17T10:00:00Z', zone: 'UTC' },
    ],
    ['null', null],
    ['seconds', { at: '2026-11-17T10:00:30Z', zone: 'UTC' }],
    ['24:00', { at: '2026-11-17T24:00:00Z', zone: 'UTC' }],
    ['extra field', { date: '2026-11-17', time: '14:30' }],
    ['year 1999', { date: '1999-12-31' }],
  ];

  it.each([...calendarInvalid, ...shapeInvalid])(
    'rejects %s on classic, scoped and agent create and edit',
    async (_name, due) => {
      const { f, anna, streamId, classic, scoped, token, agent, lastId } =
        await setup();
      await anna.createItem(streamId, 'Arzt');
      const id = await lastId(anna, streamId);
      const before = await anna.read(streamId);
      const receipts = () =>
        f.raw().prepare('SELECT COUNT(*) AS n FROM online_results').get();
      const receiptsBefore = receipts();
      const editor = await token(anna, ['create', 'edit']);
      for (const command of [
        create({ text: 'Neu', checked: false, due }),
        edit(id, { text: 'Arzt', checked: false, due }),
      ]) {
        for (const response of [
          await classic(anna, streamId, command),
          await scoped(anna, streamId, command),
          await agent(anna, editor, streamId, command),
        ]) {
          expect(response.statusCode, response.body).toBe(400);
          expect(response.json<{ error: { code: string } }>().error.code).toBe(
            'INVALID_REQUEST',
          );
        }
      }
      const after = await anna.read(streamId);
      expect(after.entries).toEqual(before.entries);
      expect(after.revision).toBe(before.revision);
      expect(receipts()).toEqual(receiptsBefore);
    },
  );

  it('rejects a due on a heading (400)', async () => {
    const { anna, streamId, classic } = await setup();
    const response = await classic(anna, streamId, {
      kind: 'create',
      type: 'heading',
      content: { text: 'Kopf', due: DAY },
    } as unknown as OnlineCommand);
    expect(response.statusCode).toBe(400);
  });
});

describe('due on the scoped route (ADR-30 Phase 2)', () => {
  it('sets, changes and removes a due under the per-entry token; the token rotates with the change', async () => {
    const { anna, streamId, scoped, scopedRead, contentOf, lastId } =
      await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const page = await scopedRead(anna, streamId);
    expect(
      (
        await scoped(
          anna,
          streamId,
          edit(id, { text: 'Arzt', checked: false, due: TIMED }),
          page,
        )
      ).statusCode,
    ).toBe(200);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
      due: TIMED,
    });
    // The old entry token no longer fits: a due-only change is a change.
    const stale = await scoped(
      anna,
      streamId,
      edit(id, { text: 'Arzt', checked: false, due: DAY }),
      page,
    );
    expect(stale.statusCode).toBe(409);
    const fresh = await scopedRead(anna, streamId);
    expect(fresh.entryPreconditions[id]).not.toBe(page.entryPreconditions[id]);
    expect(
      (
        await scoped(
          anna,
          streamId,
          edit(id, { text: 'Arzt', checked: false }),
          fresh,
        )
      ).statusCode,
    ).toBe(200);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
    });
    // The scoped read carries the due like the classic one.
    await scoped(
      anna,
      streamId,
      create({ text: 'Neu', checked: false, due: DAY }),
    );
    const page2 = await scopedRead(anna, streamId);
    expect(page2.entries.at(-1)?.content).toEqual({
      text: 'Neu',
      checked: false,
      due: DAY,
    });
  });

  it('lets a member set a due the owner sees; two members on the same entry: the second gets 409', async () => {
    const { anna, ben, streamId, scoped, scopedRead, contentOf, lastId } =
      await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const annaPage = await scopedRead(anna, streamId);
    const benPage = await scopedRead(ben, streamId);
    expect(
      (
        await scoped(
          ben,
          streamId,
          edit(id, { text: 'Arzt', checked: false, due: OTHER }),
          benPage,
        )
      ).statusCode,
    ).toBe(200);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
      due: OTHER,
    });
    const late = await scoped(
      anna,
      streamId,
      edit(id, { text: 'Arzt', checked: false, due: DAY }),
      annaPage,
    );
    expect(late.statusCode).toBe(409);
    expect((await contentOf(ben, streamId, id))?.['due' as never]).toEqual(
      OTHER,
    );
  });
});

describe('access', () => {
  it('keeps strangers out: a non-member cannot read or set a due (403), on classic and scoped routes', async () => {
    const { anna, carla, streamId, classic, lastId, contentOf, f } =
      await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const { precondition } = await anna.read(streamId);
    expect((await carla.readRaw(streamId)).statusCode).toBe(403);
    expect(
      (
        await carla.mutate(
          streamId,
          precondition,
          edit(id, { text: 'Arzt', checked: false, due: DAY }),
        )
      ).statusCode,
    ).toBe(403);
    const scopedForeign = await f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/scoped-mutations`,
      headers: carla.headers,
      payload: {
        operationId: randomUUID(),
        precondition: { scope: 'epoch', epoch: 'x'.repeat(16) },
        command: create({ text: 'X', checked: false, due: DAY }),
      },
    });
    expect([403, 409]).toContain(scopedForeign.statusCode);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
    });
    void classic;
  });

  it('keeps agent tokens of another account out (403/404)', async () => {
    const { anna, carla, streamId, token, agent, lastId, contentOf } =
      await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const foreign = await token(carla, ['edit']);
    const response = await agent(
      anna,
      foreign,
      streamId,
      edit(id, { text: 'Arzt', checked: false, due: DAY }),
    );
    expect([403, 404]).toContain(response.statusCode);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Arzt',
      checked: false,
    });
  });
});

describe('due for agents (ADR-28, E5 = A)', () => {
  it('reads the due with the read right and never through the text-free state route', async () => {
    const { f, anna, streamId, classic, token } = await setup();
    await classic(
      anna,
      streamId,
      create({ text: 'Arzt', checked: false, due: TIMED }),
    );
    const reader = await token(anna, ['read']);
    const entries = await f.agent(
      reader,
      `/v1/agent/streams/${streamId}/entries`,
    );
    expect(entries.statusCode).toBe(200);
    expect(
      entries.json<StreamEntriesResponse>().entries.map((e) => e.content),
    ).toEqual([{ text: 'Arzt', checked: false, due: TIMED }]);
    const state = await f.agent(
      await token(anna, ['create']),
      `/v1/agent/streams/${streamId}/state`,
    );
    expect(state.statusCode).toBe(200);
    expect(state.body).not.toContain('due');
    expect(state.body).not.toContain('2026-11-17');
  });

  it('sets and removes a due with the edit right, and creates with one with the create right', async () => {
    const { anna, streamId, token, agent, contentOf, lastId } = await setup();
    const creator = await token(anna, ['create']);
    expect(
      (
        await agent(
          anna,
          creator,
          streamId,
          create({ text: 'Neu', checked: false, due: DAY }),
        )
      ).statusCode,
    ).toBe(200);
    const id = await lastId(anna, streamId);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Neu',
      checked: false,
      due: DAY,
    });
    expect(
      (
        await agent(
          anna,
          creator,
          streamId,
          edit(id, { text: 'Neu', checked: false }),
        )
      ).statusCode,
    ).toBe(403);
    const editor = await token(anna, ['edit']);
    expect(
      (
        await agent(
          anna,
          editor,
          streamId,
          edit(id, { text: 'Neu', checked: false, due: TIMED }),
        )
      ).statusCode,
    ).toBe(200);
    expect((await contentOf(anna, streamId, id))?.['due' as never]).toEqual(
      TIMED,
    );
    expect(
      (
        await agent(
          anna,
          editor,
          streamId,
          edit(id, { text: 'Neu', checked: false }),
        )
      ).statusCode,
    ).toBe(200);
    expect(await contentOf(anna, streamId, id)).toEqual({
      text: 'Neu',
      checked: false,
    });
  });

  it('lets a check-only token toggle only while the due is sent unchanged (403 otherwise)', async () => {
    const { anna, streamId, classic, token, agent, contentOf, lastId } =
      await setup();
    await classic(
      anna,
      streamId,
      create({ text: 'Arzt', checked: false, due: TIMED }),
    );
    const timed = await lastId(anna, streamId);
    await classic(
      anna,
      streamId,
      create({ text: 'Brot', checked: false, due: DAY }),
    );
    const day = await lastId(anna, streamId);
    await anna.createItem(streamId, 'Ohne');
    const plain = await lastId(anna, streamId);
    const checker = await token(anna, ['check']);
    const send = (entryId: string, content: Content) =>
      agent(anna, checker, streamId, edit(entryId, content));

    expect(
      (await send(timed, { text: 'Arzt', checked: true, due: TIMED }))
        .statusCode,
    ).toBe(200);
    expect(
      (await send(day, { text: 'Brot', checked: true, due: DAY })).statusCode,
    ).toBe(200);
    // Changed instant, changed zone, other shape, dropped, added: 403.
    for (const [entryId, content] of [
      [timed, { text: 'Arzt', checked: false, due: OTHER }],
      [
        timed,
        {
          text: 'Arzt',
          checked: false,
          due: { at: '2026-11-17T13:30:00Z', zone: 'UTC' },
        },
      ],
      [timed, { text: 'Arzt', checked: false, due: DAY }],
      [timed, { text: 'Arzt', checked: false }],
      [day, { text: 'Brot', checked: false, due: { date: '2026-11-18' } }],
      [plain, { text: 'Ohne', checked: true, due: DAY }],
    ] as const)
      expect((await send(entryId, content)).statusCode).toBe(403);
    expect(await contentOf(anna, streamId, timed)).toEqual({
      text: 'Arzt',
      checked: true,
      due: TIMED,
    });
    expect(await contentOf(anna, streamId, plain)).toEqual({
      text: 'Ohne',
      checked: false,
    });
    expect(
      (await send(plain, { text: 'Ohne', checked: true })).statusCode,
    ).toBe(200);
  });

  it('keeps the due in the agent digest: replay is the stored result, another due under the same ID is 409', async () => {
    const { anna, streamId, token, contentOf, lastId, f } = await setup();
    await anna.createItem(streamId, 'Arzt');
    const id = await lastId(anna, streamId);
    const editor = await token(anna, ['edit']);
    const body = {
      operationId: randomUUID(),
      precondition: (await anna.read(streamId)).precondition,
      command: edit(id, { text: 'Arzt', checked: false, due: DAY }),
    };
    const path = `/v1/agent/streams/${streamId}/mutations`;
    expect((await f.agentPost(editor, path, body)).statusCode).toBe(200);
    expect((await f.agentPost(editor, path, body)).statusCode).toBe(200);
    expect(
      (
        await f.agentPost(editor, path, {
          ...body,
          command: edit(id, { text: 'Arzt', checked: false, due: TIMED }),
        })
      ).statusCode,
    ).toBe(409);
    expect((await contentOf(anna, streamId, id))?.['due' as never]).toEqual(
      DAY,
    );
  });
});
