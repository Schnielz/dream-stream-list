import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  isAttributedStreamEntriesResponse,
  type AttributedStreamEntriesResponse,
  type ScopedStreamEntriesResponse,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import { validator } from './agent-fixture.js';
import { item, sharingFixture, type Member } from './sharing-fixture.js';

/**
 * #232 against the real app and a real SQLite file: Anna owns a stream
 * shared with Ben; Carla is a stranger. Creator attribution only comes with
 * `?include=creators`; the plain scoped answer stays as before.
 */
const validPlain = validator('streams.scopedEntries');
const validAttributed = validator('streams.attributedEntries');

async function setup() {
  const f = sharingFixture();
  const anna = await f.member('Anna');
  const ben = await f.member('Ben');
  const carla = await f.member('Carla');
  const streamId = await f.share(anna, ben);
  const get = (who: Member, query = '', id = streamId) =>
    f.app.inject({
      method: 'GET',
      url: `/v1/streams/${id}/scoped-entries${query}`,
      headers: { cookie: who.cookie },
    });
  const attributed = async (who: Member) => {
    const response = await get(who, '?include=creators');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe(
      'application/json; charset=utf-8',
    );
    expect(response.headers['cache-control']).toBe('no-store');
    const page = response.json<AttributedStreamEntriesResponse>();
    expect(validAttributed(page)).toBe(true);
    expect(isAttributedStreamEntriesResponse(page)).toBe(true);
    return page;
  };
  const create = async (who: Member, text: string) => {
    const state = await who.read(streamId);
    const response = await who.mutate(streamId, state.precondition, item(text));
    expect(response.statusCode, response.body).toBe(200);
  };
  const idOf = (
    page: { entries: StreamEntriesResponse['entries'] },
    text: string,
  ) => page.entries.find((entry) => entry.content.text === text)!.entryId;
  return { f, anna, ben, carla, streamId, get, attributed, create, idOf };
}

describe('entry creators (#232)', () => {
  it('names the creator of every entry per reader: self for own, the username for others', async () => {
    const { anna, ben, streamId, attributed, create, idOf } = await setup();
    await create(anna, 'Milch');
    await create(ben, 'Brot');
    const state = await anna.read(streamId);
    expect(
      (
        await anna.mutate(streamId, state.precondition, {
          kind: 'create',
          type: 'heading',
          content: { text: 'Bäcker' },
        })
      ).statusCode,
    ).toBe(200);

    const forAnna = await attributed(anna);
    expect(forAnna.creators).toEqual({
      [idOf(forAnna, 'Milch')]: { self: true, name: 'Anna' },
      [idOf(forAnna, 'Brot')]: { self: false, name: 'Ben' },
      [idOf(forAnna, 'Bäcker')]: { self: true, name: 'Anna' },
    });
    const forBen = await attributed(ben);
    expect(forBen.creators).toEqual({
      [idOf(forBen, 'Milch')]: { self: false, name: 'Anna' },
      [idOf(forBen, 'Brot')]: { self: true, name: 'Ben' },
      [idOf(forBen, 'Bäcker')]: { self: false, name: 'Anna' },
    });
  });

  it("attributes an agent's entry to the token's account", async () => {
    const { f, anna, ben, streamId, attributed, idOf } = await setup();
    const agent = await ben.createToken({ scopes: ['read', 'create'] });
    const state = await ben.read(streamId);
    const created = await f.agentPost(
      agent.token,
      `/v1/agent/streams/${streamId}/mutations`,
      {
        operationId: randomUUID(),
        precondition: state.precondition,
        command: item('Vom Agenten'),
      },
    );
    expect(created.statusCode, created.body).toBe(200);
    const forAnna = await attributed(anna);
    expect(forAnna.creators[idOf(forAnna, 'Vom Agenten')]).toEqual({
      self: false,
      name: 'Ben',
    });
    const forBen = await attributed(ben);
    expect(forBen.creators[idOf(forBen, 'Vom Agenten')]).toEqual({
      self: true,
      name: 'Ben',
    });
  });

  it('keeps the name of a member who left at their entries', async () => {
    const { anna, ben, streamId, attributed, create, idOf } = await setup();
    await create(ben, 'Brot');
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    const forAnna = await attributed(anna);
    expect(forAnna.creators[idOf(forAnna, 'Brot')]).toEqual({
      self: false,
      name: 'Ben',
    });
  });

  it('shows names only to members: 403 for strangers and former members, 401 without session', async () => {
    const { f, ben, carla, streamId, get } = await setup();
    const stranger = await get(carla, '?include=creators');
    expect(stranger.statusCode).toBe(403);
    expect(stranger.body).not.toContain('Anna');
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    expect((await get(ben, '?include=creators')).statusCode).toBe(403);
    expect(
      (
        await f.app.inject({
          method: 'GET',
          url: `/v1/streams/${streamId}/scoped-entries?include=creators`,
        })
      ).statusCode,
    ).toBe(401);
    // Unknown streams look the same as foreign ones.
    expect(
      (await get(carla, '?include=creators', 'no-such-stream')).statusCode,
    ).toBe(403);
  });

  it('never sends an account ID, own or foreign', async () => {
    const { anna, ben, get, create } = await setup();
    await create(anna, 'Milch');
    await create(ben, 'Brot');
    for (const who of [anna, ben]) {
      const body = (await get(who, '?include=creators')).body;
      expect(body).not.toContain(anna.accountId);
      expect(body).not.toContain(ben.accountId);
    }
  });

  it('answers without opt-in exactly as before: same bytes minus `creators`, no names', async () => {
    const { anna, ben, get, create } = await setup();
    await create(anna, 'Milch');
    await create(ben, 'Brot');
    const plain = await get(anna);
    expect(plain.statusCode).toBe(200);
    expect(plain.headers['content-type']).toBe(
      'application/json; charset=utf-8',
    );
    const page = plain.json<ScopedStreamEntriesResponse>();
    expect(validPlain(page)).toBe(true);
    expect(Object.keys(page)).toEqual([
      'revision',
      'precondition',
      'orderRevision',
      'order',
      'entries',
      'epoch',
      'orderPrecondition',
      'entryPreconditions',
    ]);
    expect(plain.body).not.toContain('creators');
    expect(plain.body).not.toContain('"Ben"');
    expect(plain.body).not.toContain('"self"');
    // Same state with the opt-in: the plain body is the attributed one
    // without `creators`, byte for byte.
    const opted = (
      await get(anna, '?include=creators')
    ).json<AttributedStreamEntriesResponse>();
    const rest: Partial<AttributedStreamEntriesResponse> = { ...opted };
    delete rest.creators;
    expect(plain.body).toBe(JSON.stringify(rest));
  });

  it('rejects any other query on the scoped route with 400 (no silent opt-in)', async () => {
    const { anna, get } = await setup();
    for (const query of [
      '?include=creatorIds',
      '?include=creators&include=creators',
      '?include=creators&userIds=1',
    ]) {
      const response = await get(anna, query);
      expect(response.statusCode, query).toBe(400);
      expect(response.body, query).not.toContain('creators":');
    }
  });

  it('leaves the classic entries and agent entries answers without creators', async () => {
    const { f, anna, ben, streamId, create } = await setup();
    await create(ben, 'Brot');
    const classic = await f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries?include=creators`,
      headers: { cookie: anna.cookie },
    });
    expect(classic.statusCode).toBe(200);
    expect(classic.body).not.toContain('creators');
    expect(classic.body).not.toContain('"Ben"');
    const agent = await anna.createToken({ scopes: ['read'] });
    const agentPage = await f.agent(
      agent.token,
      `/v1/agent/streams/${streamId}/entries?include=creators`,
    );
    expect(agentPage.statusCode).toBe(200);
    expect(agentPage.body).not.toContain('creators');
    expect(agentPage.body).not.toContain('"Ben"');
  });
});
