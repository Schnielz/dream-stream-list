import { createECDH, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type {
  Entry,
  PersonalRemindersResponse,
  ScopedStreamEntriesResponse,
} from '@dream-stream/contracts';
import { PushSender } from '../src/push/push-sender.js';
import type { PushRelay } from '../src/push/relay-client.js';
import type { RelayOutcome } from '../src/push/relay-contract.js';
import { generateVapidKeys } from '../src/push/web-push-crypto.js';
import { origin, validator } from './agent-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/** #262 / ADR-33 §1, §3, §5: reminders and push devices over HTTP. */

const BERLIN = 'Europe/Berlin';
const remind = (
  value = 1,
  unit: 'minutes' | 'hours' | 'days' = 'days',
  zone = BERLIN,
) => ({
  before: { value, unit },
  zone,
});
const validList = validator('personalReminders.list');
const validPut = validator('personalReminders.put');
const validConfig = validator('push.config');

type ItemContent = Extract<Entry, { type: 'item' }>['content'];

async function itemWith(
  member: Member,
  streamId: string,
  content: Record<string, unknown>,
) {
  const before = await member.read(streamId);
  const response = await member.mutate(streamId, before.precondition, {
    kind: 'create',
    type: 'item',
    content: { text: 'Zahnarzt', checked: false, ...content },
  });
  expect(response.statusCode, response.body).toBe(200);
  const after = await member.read(streamId);
  return after.entries.at(-1)!.entryId;
}

const contentOf = async (member: Member, streamId: string, entryId: string) =>
  (await member.read(streamId)).entries.find((e) => e.entryId === entryId)!
    .content as ItemContent;

async function editItem(
  member: Member,
  streamId: string,
  entryId: string,
  content: Record<string, unknown>,
) {
  const page = await member.read(streamId);
  return member.mutate(streamId, page.precondition, {
    kind: 'edit',
    entryId,
    type: 'item',
    content: { text: 'Zahnarzt', checked: false, ...content },
  });
}

function setup(push?: PushSender) {
  const f = sharingFixture(push ? { push } : {});
  const changedAt = (entryId: string) =>
    (
      f
        .raw()
        .prepare('SELECT due_remind_changed_at AS at FROM entries WHERE id = ?')
        .get(entryId) as { at: string | null }
    ).at;
  const count = (table: string) =>
    (
      f.raw().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
        n: number;
      }
    ).n;
  const personal = (member: Member) => ({
    list: (streamId: string) =>
      f.app.inject({
        method: 'GET',
        url: `/v1/streams/${streamId}/personal-reminders`,
        headers: { cookie: member.cookie },
      }),
    put: (
      streamId: string,
      entryId: string,
      body: unknown,
      headers: Record<string, string> = member.headers,
    ) =>
      f.app.inject({
        method: 'PUT',
        url: `/v1/streams/${streamId}/entries/${entryId}/personal-reminder`,
        headers,
        payload: body as Record<string, unknown>,
      }),
    remove: (
      streamId: string,
      entryId: string,
      headers: Record<string, string> = member.headers,
    ) =>
      f.app.inject({
        method: 'DELETE',
        url: `/v1/streams/${streamId}/entries/${entryId}/personal-reminder`,
        headers,
      }),
  });
  return { ...f, changedAt, count, personal };
}

describe('shared reminder content.remind (ADR-33 §1)', () => {
  it('travels with due over the classic route; edits without it remove it', async () => {
    const f = setup();
    f.setNow(new Date('2026-11-10T10:00:00.000Z'));
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {
      due: { date: '2026-11-20' },
      remind: remind(),
    });
    expect(await contentOf(anna, anna.defaultId, id)).toEqual({
      text: 'Zahnarzt',
      checked: false,
      due: { date: '2026-11-20' },
      remind: remind(),
    });
    expect(f.changedAt(id)).toBe('2026-11-10T10:00:00.000Z');

    // Text and checkmark only: the stamp stays.
    f.setNow(new Date('2026-11-11T10:00:00.000Z'));
    expect(
      (
        await editItem(anna, anna.defaultId, id, {
          text: 'Zahnarzt Dr. B',
          checked: true,
          due: { date: '2026-11-20' },
          remind: remind(),
        })
      ).statusCode,
    ).toBe(200);
    expect(f.changedAt(id)).toBe('2026-11-10T10:00:00.000Z');

    // Only the zone changes: a new value, re-armed.
    f.setNow(new Date('2026-11-12T10:00:00.000Z'));
    await editItem(anna, anna.defaultId, id, {
      due: { date: '2026-11-20' },
      remind: remind(1, 'days', 'America/Los_Angeles'),
    });
    expect(f.changedAt(id)).toBe('2026-11-12T10:00:00.000Z');

    // An edit without remind removes it; the due stays.
    await editItem(anna, anna.defaultId, id, { due: { date: '2026-11-20' } });
    expect(await contentOf(anna, anna.defaultId, id)).toEqual({
      text: 'Zahnarzt',
      checked: false,
      due: { date: '2026-11-20' },
    });

    // Removing the due (and so the reminder) clears the stamp.
    await editItem(anna, anna.defaultId, id, {
      due: { date: '2026-11-20' },
      remind: remind(2, 'hours'),
    });
    await editItem(anna, anna.defaultId, id, {});
    expect(await contentOf(anna, anna.defaultId, id)).toEqual({
      text: 'Zahnarzt',
      checked: false,
    });
    expect(f.changedAt(id)).toBeNull();
  });

  it('rejects remind without due, unknown zones and stale writes without any receipt', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {});
    const receipts = f.count('online_results');
    for (const content of [
      { remind: remind() },
      { due: { date: '2026-11-20' }, remind: remind(1, 'days', 'Mars/Base') },
      { due: { date: '2026-11-20' }, remind: remind(0, 'hours') },
      {
        due: { date: '2026-11-20' },
        remind: { before: { value: 1, unit: 'days' } },
      },
    ]) {
      const response = await editItem(anna, anna.defaultId, id, content);
      expect(response.statusCode, JSON.stringify(content)).toBe(400);
    }
    const page = await anna.read(anna.defaultId);
    const createWithout = await anna.mutate(anna.defaultId, page.precondition, {
      kind: 'create',
      type: 'item',
      content: { text: 'x', checked: false, remind: remind() },
    });
    expect(createWithout.statusCode).toBe(400);
    expect(f.count('online_results')).toBe(receipts);
    expect(await contentOf(anna, anna.defaultId, id)).toEqual({
      text: 'Zahnarzt',
      checked: false,
    });
    const stale = await anna.mutate(anna.defaultId, 'stale-precondition', {
      kind: 'edit',
      entryId: id,
      type: 'item',
      content: {
        text: 'x',
        checked: false,
        due: { date: '2026-11-20' },
        remind: remind(),
      },
    });
    expect(stale.statusCode).toBe(409);
  });

  it('survives delete and undo unchanged', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {
      due: { at: '2026-11-20T13:30:00Z', zone: BERLIN },
      remind: remind(30, 'minutes'),
    });
    const stamp = f.changedAt(id);
    const page = await anna.read(anna.defaultId);
    const deleteOp = randomUUID();
    const removed = await anna.mutate(
      anna.defaultId,
      page.precondition,
      { kind: 'delete', entryId: id },
      deleteOp,
    );
    expect(removed.statusCode).toBe(200);
    const undo = await anna.mutate(
      anna.defaultId,
      removed.json<{ precondition: string }>().precondition,
      { kind: 'undo', deleteOperationId: deleteOp },
    );
    expect(undo.statusCode, undo.body).toBe(200);
    expect((await contentOf(anna, anna.defaultId, id)).remind).toEqual(
      remind(30, 'minutes'),
    );
    expect(f.changedAt(id)).toBe(stamp);
  });

  it('is written over the scoped route under the entry precondition', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {
      due: { date: '2026-11-20' },
    });
    const scoped = (
      await f.app.inject({
        method: 'GET',
        url: `/v1/streams/${anna.defaultId}/scoped-entries`,
        headers: { cookie: anna.cookie },
      })
    ).json<ScopedStreamEntriesResponse>();
    const send = (content: Record<string, unknown>) =>
      f.app.inject({
        method: 'POST',
        url: `/v1/streams/${anna.defaultId}/scoped-mutations`,
        headers: anna.headers,
        payload: {
          operationId: randomUUID(),
          precondition: {
            scope: 'entries',
            entries: { [id]: scoped.entryPreconditions[id] },
          },
          command: {
            kind: 'edit',
            entryId: id,
            type: 'item',
            content: { text: 'Zahnarzt', checked: false, ...content },
          },
        },
      });
    expect((await send({ remind: remind() })).statusCode).toBe(400);
    const ok = await send({ due: { date: '2026-11-20' }, remind: remind() });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await contentOf(anna, anna.defaultId, id)).remind).toEqual(
      remind(),
    );
    // The used entry token is stale now.
    expect(
      (await send({ due: { date: '2026-11-20' }, remind: remind(2) }))
        .statusCode,
    ).toBe(409);
  });

  it('agent check tokens may neither change nor drop it; edit tokens may', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {
      due: { date: '2026-11-20' },
      remind: remind(),
    });
    const { token: check } = await anna.createToken({ scopes: ['check'] });
    const { token: edit } = await anna.createToken({ scopes: ['edit'] });
    const agentEdit = async (
      token: string,
      content: Record<string, unknown>,
    ) => {
      const state = await f.agent(
        token,
        `/v1/agent/streams/${anna.defaultId}/state`,
      );
      return f.agentPost(
        token,
        `/v1/agent/streams/${anna.defaultId}/mutations`,
        {
          operationId: randomUUID(),
          precondition: state.json<{ precondition: string }>().precondition,
          command: {
            kind: 'edit',
            entryId: id,
            type: 'item',
            content: {
              text: 'Zahnarzt',
              checked: true,
              due: { date: '2026-11-20' },
              ...content,
            },
          },
        },
      );
    };
    expect((await agentEdit(check, {})).statusCode).toBe(403);
    expect((await agentEdit(check, { remind: remind(2) })).statusCode).toBe(
      403,
    );
    expect(
      (await agentEdit(check, { remind: remind(1, 'days', 'UTC') })).statusCode,
    ).toBe(403);
    expect((await agentEdit(check, { remind: remind() })).statusCode).toBe(200);
    const changed = await agentEdit(edit, { remind: remind(3, 'hours') });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await contentOf(anna, anna.defaultId, id)).remind).toEqual(
      remind(3, 'hours'),
    );
    expect(
      (await agentEdit(edit, { remind: remind(0, 'hours') })).statusCode,
    ).toBe(400);
  });
});

describe('personal reminders (ADR-33 §3)', () => {
  it('are visible to their owner only, never in entry answers', async () => {
    const f = setup();
    f.setNow(new Date('2026-11-10T10:00:00.000Z'));
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    const id = await itemWith(anna, streamId, { due: { date: '2026-11-20' } });
    const put = await f.personal(anna).put(streamId, id, remind(1, 'hours'));
    expect(put.statusCode, put.body).toBe(200);
    expect(validPut(put.json())).toBe(true);
    expect(put.json()).toEqual({ entryId: id, ...remind(1, 'hours') });
    const own = await f.personal(anna).list(streamId);
    expect(own.statusCode).toBe(200);
    expect(validList(own.json())).toBe(true);
    expect(own.json<PersonalRemindersResponse>().reminders).toEqual([
      { entryId: id, ...remind(1, 'hours') },
    ]);
    const other = await f.personal(ben).list(streamId);
    expect(other.json()).toEqual({ reminders: [] });
    // Entry answers stay byte-free of personal data and account IDs.
    for (const member of [anna, ben]) {
      const raw = (await member.readRaw(streamId)).body;
      expect(raw).not.toContain('hours');
      expect(raw).not.toContain(anna.accountId);
    }
    expect(own.body).not.toContain(anna.accountId);
  });

  it('PUT is idempotent and keeps armed_at; DELETE is idempotent', async () => {
    const f = setup();
    f.setNow(new Date('2026-11-10T10:00:00.000Z'));
    const anna = await f.member('anna');
    const id = await itemWith(anna, anna.defaultId, {
      due: { date: '2026-11-20' },
    });
    const armedAt = () =>
      (
        f
          .raw()
          .prepare('SELECT armed_at FROM personal_reminders WHERE entry_id = ?')
          .get(id) as { armed_at: string } | undefined
      )?.armed_at;
    expect(
      (await f.personal(anna).put(anna.defaultId, id, remind())).statusCode,
    ).toBe(200);
    f.setNow(new Date('2026-11-11T10:00:00.000Z'));
    expect(
      (await f.personal(anna).put(anna.defaultId, id, remind())).statusCode,
    ).toBe(200);
    expect(armedAt()).toBe('2026-11-10T10:00:00.000Z');
    await f.personal(anna).put(anna.defaultId, id, remind(1, 'days', 'UTC'));
    expect(armedAt()).toBe('2026-11-11T10:00:00.000Z');
    expect((await f.personal(anna).remove(anna.defaultId, id)).statusCode).toBe(
      204,
    );
    expect((await f.personal(anna).remove(anna.defaultId, id)).statusCode).toBe(
      204,
    );
    expect(armedAt()).toBeUndefined();
  });

  it('validates entry, due, zone, membership, CSRF and session', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const carl = await f.member('carl');
    const withDue = await itemWith(anna, anna.defaultId, {
      due: { date: '2026-11-20' },
    });
    const withoutDue = await itemWith(anna, anna.defaultId, {});
    const p = f.personal(anna);
    expect((await p.put(anna.defaultId, withoutDue, remind())).statusCode).toBe(
      400,
    );
    expect((await p.put(anna.defaultId, 'unknown', remind())).statusCode).toBe(
      404,
    );
    expect(
      (await p.put(anna.defaultId, withDue, remind(1, 'days', 'Mars/Base')))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await p.put(anna.defaultId, withDue, {
          before: { value: 1, unit: 'days' },
        })
      ).statusCode,
    ).toBe(400);
    expect((await p.put(anna.defaultId, withDue, remind(366))).statusCode).toBe(
      400,
    );
    // Entry of another stream under this stream's path: unknown here.
    const carlItem = await itemWith(carl, carl.defaultId, {
      due: { date: '2026-11-20' },
    });
    expect((await p.put(anna.defaultId, carlItem, remind())).statusCode).toBe(
      404,
    );
    // Not a member.
    expect(
      (await f.personal(carl).put(anna.defaultId, withDue, remind()))
        .statusCode,
    ).toBe(403);
    expect((await f.personal(carl).list(anna.defaultId)).statusCode).toBe(403);
    expect(
      (await f.personal(carl).remove(anna.defaultId, withDue)).statusCode,
    ).toBe(403);
    // CSRF and Origin.
    const noCsrf = { origin: anna.headers.origin, cookie: anna.cookie };
    expect(
      (await p.put(anna.defaultId, withDue, remind(), noCsrf)).statusCode,
    ).toBe(403);
    expect(
      (
        await p.put(anna.defaultId, withDue, remind(), {
          ...anna.headers,
          origin: 'https://evil.example',
        })
      ).statusCode,
    ).toBe(403);
    expect((await p.remove(anna.defaultId, withDue, noCsrf)).statusCode).toBe(
      403,
    );
    // Ended session.
    expect((await anna.logout()).statusCode).toBe(200);
    expect((await p.list(anna.defaultId)).statusCode).toBe(401);
    expect((await p.put(anna.defaultId, withDue, remind())).statusCode).toBe(
      401,
    );
    expect(f.count('personal_reminders')).toBe(0);
  });

  it('rests without a due, ends with membership and stream deletion', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    const id = await itemWith(anna, streamId, { due: { date: '2026-11-20' } });
    await f.personal(anna).put(streamId, id, remind());
    await f.personal(ben).put(streamId, id, remind(2, 'hours'));
    // Removing the due keeps both rows (they rest).
    await editItem(anna, streamId, id, {});
    expect(f.count('personal_reminders')).toBe(2);
    expect((await f.personal(ben).list(streamId)).json()).toEqual({
      reminders: [{ entryId: id, ...remind(2, 'hours') }],
    });
    // Leaving deletes Ben's rows only.
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    expect(f.count('personal_reminders')).toBe(1);
    // Rejoining does not restore them.
    const { token } = await anna.invite(streamId);
    await ben.accept(token);
    expect((await f.personal(ben).list(streamId)).json()).toEqual({
      reminders: [],
    });
    await editItem(anna, streamId, id, { due: { date: '2026-11-20' } });
    await f.personal(ben).put(streamId, id, remind(2, 'hours'));
    // Removal by the owner deletes the member's rows too.
    expect((await anna.removeMember(streamId, 'ben')).statusCode).toBe(204);
    expect(f.count('personal_reminders')).toBe(1);
    // Deleting the stream deletes every row of it.
    await anna.deleteStream(streamId);
    expect(f.count('personal_reminders')).toBe(0);
  });

  it('caps at 1000 per account', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ids = [];
    for (let index = 0; index < 2; index++)
      ids.push(
        await itemWith(anna, anna.defaultId, { due: { date: '2026-11-20' } }),
      );
    const db = f.raw();
    const insertEntry = db.prepare(
      `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, due_date)
       VALUES (?, ?, 'item', '2026-01-01', ?, 'x', 0, 1, '2026-11-20')`,
    );
    const insertReminder = db.prepare(
      `INSERT INTO personal_reminders (user_id, entry_id, stream_id, before_value, before_unit, zone, armed_at)
       VALUES (?, ?, ?, 1, 'days', 'UTC', '2026-01-01')`,
    );
    db.transaction(() => {
      for (let index = 0; index < 999; index++) {
        insertEntry.run(`bulk-${index}`, anna.defaultId, anna.accountId);
        insertReminder.run(anna.accountId, `bulk-${index}`, anna.defaultId);
      }
    })();
    expect(
      (await f.personal(anna).put(anna.defaultId, ids[0]!, remind()))
        .statusCode,
    ).toBe(200);
    const over = await f.personal(anna).put(anna.defaultId, ids[1]!, remind());
    expect(over.statusCode).toBe(409);
    expect(over.json()).toMatchObject({ error: { code: 'REMINDER_LIMIT' } });
    // Changing an existing one stays possible at the cap.
    expect(
      (await f.personal(anna).put(anna.defaultId, ids[0]!, remind(2)))
        .statusCode,
    ).toBe(200);
  });

  it('agent routes: read lists, edit writes, both for the token owner only', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    const id = await itemWith(anna, streamId, { due: { date: '2026-11-20' } });
    await f.personal(ben).put(streamId, id, remind(5, 'minutes'));
    const { token: read } = await anna.createToken({ scopes: ['read'] });
    const { token: edit } = await anna.createToken({ scopes: ['edit'] });
    const url = `/v1/agent/streams/${streamId}/entries/${id}/personal-reminder`;
    const agentPut = (token: string, body: unknown) =>
      f.app.inject({
        method: 'PUT',
        url,
        headers: { authorization: `Bearer ${token}` },
        payload: body as Record<string, unknown>,
      });
    expect((await agentPut(read, remind())).statusCode).toBe(403);
    const saved = await agentPut(
      edit,
      remind(1, 'hours', 'America/Los_Angeles'),
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const list = await f.agent(
      read,
      `/v1/agent/streams/${streamId}/personal-reminders`,
    );
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({
      reminders: [
        { entryId: id, ...remind(1, 'hours', 'America/Los_Angeles') },
      ],
    });
    expect(
      (await f.agent(edit, `/v1/agent/streams/${streamId}/personal-reminders`))
        .statusCode,
    ).toBe(403);
    // Cookies never on agent routes.
    expect(
      (
        await f.app.inject({
          method: 'GET',
          url: `/v1/agent/streams/${streamId}/personal-reminders`,
          headers: { cookie: anna.cookie },
        })
      ).statusCode,
    ).toBe(400);
    const remove = await f.app.inject({
      method: 'DELETE',
      url,
      headers: { authorization: `Bearer ${edit}` },
    });
    expect(remove.statusCode).toBe(204);
    // Ben's own reminder is untouched.
    expect((await f.personal(ben).list(streamId)).json()).toEqual({
      reminders: [{ entryId: id, ...remind(5, 'minutes') }],
    });
  });
});

const browserKeys = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: Buffer.alloc(16, 9).toString('base64url'),
  };
};
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-one-redacted';

function fakeRelay(
  outcome: RelayOutcome = { outcome: 'accepted', status: 201 },
) {
  const send = vi.fn<PushRelay['send']>(() => Promise.resolve(outcome));
  return { relay: { send } satisfies PushRelay, send };
}

describe('push devices (ADR-33 §5)', () => {
  it("#358: lists only this session's own registered endpoints, empty when none, 401 without session", async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const list = (member: Member) =>
      f.app.inject({
        method: 'GET',
        url: '/v1/account/push-subscriptions',
        headers: { cookie: member.cookie },
      });
    // No subscriptions yet: empty list, not 404.
    const empty = await list(anna);
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json()).toEqual({ endpoints: [] });
    // Without a session at all.
    expect(
      (
        await f.app.inject({
          method: 'GET',
          url: '/v1/account/push-subscriptions',
        })
      ).statusCode,
    ).toBe(401);
    const keys = browserKeys();
    await f.app.inject({
      method: 'PUT',
      url: '/v1/account/push-subscriptions',
      headers: anna.headers,
      payload: { endpoint: ENDPOINT, keys, zone: BERLIN },
    });
    await f.app.inject({
      method: 'PUT',
      url: '/v1/account/push-subscriptions',
      headers: ben.headers,
      payload: {
        endpoint: `${ENDPOINT}-ben`,
        keys: browserKeys(),
        zone: BERLIN,
      },
    });
    const annaList = await list(anna);
    expect(annaList.statusCode, annaList.body).toBe(200);
    // Never another account's endpoint (session-scoped, not user-wide).
    expect(annaList.json()).toEqual({ endpoints: [ENDPOINT] });
    expect((await list(ben)).json()).toEqual({
      endpoints: [`${ENDPOINT}-ben`],
    });
  });

  it('reports availability and the VAPID key only with a relay', async () => {
    const without = setup();
    const anna = await without.member('anna');
    const config = await without.app.inject({
      method: 'GET',
      url: '/v1/push/config',
      headers: { cookie: anna.cookie },
    });
    expect(config.json()).toEqual({ available: false });
    expect(
      (await without.app.inject({ method: 'GET', url: '/v1/push/config' }))
        .statusCode,
    ).toBe(401);
    const keys = generateVapidKeys();
    const withPush = setup(new PushSender(fakeRelay().relay, keys, origin));
    const ben = await withPush.member('ben');
    const answer = await withPush.app.inject({
      method: 'GET',
      url: '/v1/push/config',
      headers: { cookie: ben.cookie },
    });
    expect(validConfig(answer.json())).toBe(true);
    expect(answer.json()).toEqual({
      available: true,
      publicKey: keys.publicKey,
    });
  });

  it('upserts by endpoint, moves only with equal keys and refuses foreign keys', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const keys = browserKeys();
    const subscribe = (
      member: Member,
      body: Record<string, unknown>,
      headers: Record<string, string> = member.headers,
    ) =>
      f.app.inject({
        method: 'PUT',
        url: '/v1/account/push-subscriptions',
        headers,
        payload: { endpoint: ENDPOINT, keys, zone: BERLIN, ...body },
      });
    const rows = () =>
      f.raw().prepare('SELECT * FROM push_subscriptions').all() as {
        id: string;
        user_id: string;
        zone: string;
        p256dh: string;
      }[];
    const noCsrf = { origin: anna.headers.origin, cookie: anna.cookie };
    expect((await subscribe(anna, {}, noCsrf)).statusCode).toBe(403);
    const first = await subscribe(anna, {});
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ registered: true });
    const [created] = rows();
    expect(created!.user_id).toBe(anna.accountId);
    // Same account, new zone: same row.
    await subscribe(anna, { zone: 'UTC' });
    expect(rows()).toEqual([{ ...created!, zone: 'UTC' }]);
    // Other keys under another account: conflict, row unchanged.
    const foreign = await subscribe(ben, { keys: browserKeys() });
    expect(foreign.statusCode).toBe(409);
    expect(foreign.json()).toMatchObject({
      error: { code: 'PUSH_SUBSCRIPTION_CONFLICT' },
    });
    expect(rows()).toEqual([{ ...created!, zone: 'UTC' }]);
    // Same keys (account switch on the device): moved with a new id.
    expect((await subscribe(ben, {})).statusCode).toBe(200);
    const [moved] = rows();
    expect(moved!.user_id).toBe(ben.accountId);
    expect(moved!.id).not.toBe(created!.id);
    // Allowlist and key checks.
    const blocked = await subscribe(ben, {
      endpoint: 'https://push.evil.example/fcm/send/abc',
    });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json()).toMatchObject({
      error: { code: 'PUSH_ENDPOINT_NOT_ALLOWED' },
    });
    const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]);
    expect(
      (
        await subscribe(ben, {
          endpoint: `${ENDPOINT}-2`,
          keys: { ...keys, p256dh: offCurve.toString('base64url') },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await subscribe(ben, { endpoint: `${ENDPOINT}-3`, zone: 'Mars/Base' }))
        .statusCode,
    ).toBe(400);
    // Remove: own rows only, idempotent, endpoint in the body only.
    const remove = (member: Member) =>
      f.app.inject({
        method: 'POST',
        url: '/v1/account/push-subscriptions/remove',
        headers: member.headers,
        payload: { endpoint: ENDPOINT },
      });
    expect((await remove(anna)).statusCode).toBe(204);
    expect(rows()).toHaveLength(1);
    expect((await remove(ben)).statusCode).toBe(204);
    expect((await remove(ben)).statusCode).toBe(204);
    expect(rows()).toHaveLength(0);
  });

  it('logout deletes the devices of that session; at most 10 per account', async () => {
    const f = setup();
    const anna = await f.member('anna');
    for (let index = 0; index < 11; index++) {
      f.setNow(new Date(Date.UTC(2026, 10, 10, 10, index * 2)));
      const response = await f.app.inject({
        method: 'PUT',
        url: '/v1/account/push-subscriptions',
        headers: anna.headers,
        payload: {
          endpoint: `${ENDPOINT}-${index}`,
          keys: browserKeys(),
          zone: BERLIN,
        },
      });
      expect(response.statusCode, response.body).toBe(200);
    }
    const endpoints = () =>
      (
        f
          .raw()
          .prepare(
            'SELECT endpoint FROM push_subscriptions ORDER BY created_at',
          )
          .all() as { endpoint: string }[]
      ).map((row) => row.endpoint);
    expect(endpoints()).toHaveLength(10);
    expect(endpoints()).not.toContain(`${ENDPOINT}-0`);
    f.setNow(null);
    expect((await anna.logout()).statusCode).toBe(200);
    expect(endpoints()).toEqual([]);
  });

  it('never evicts the device just registered, even when all others had success', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const put = (endpoint: string) =>
      f.app.inject({
        method: 'PUT',
        url: '/v1/account/push-subscriptions',
        headers: anna.headers,
        payload: { endpoint, keys: browserKeys(), zone: BERLIN },
      });
    for (let index = 0; index < 10; index++) {
      f.setNow(new Date(Date.UTC(2026, 10, 10, 10, index * 2)));
      expect((await put(`${ENDPOINT}-${index}`)).statusCode).toBe(200);
    }
    // Every old device delivered once; device 3 most recently.
    f.raw()
      .prepare(
        "UPDATE push_subscriptions SET last_success_at = '2026-11-10T11:00:00.000Z'",
      )
      .run();
    f.raw()
      .prepare(
        "UPDATE push_subscriptions SET last_success_at = '2026-11-10T11:30:00.000Z' WHERE endpoint = ?",
      )
      .run(`${ENDPOINT}-3`);
    f.raw()
      .prepare(
        "UPDATE push_subscriptions SET last_success_at = '2026-11-10T10:30:00.000Z' WHERE endpoint = ?",
      )
      .run(`${ENDPOINT}-7`);
    f.setNow(new Date(Date.UTC(2026, 10, 10, 12, 0)));
    const answer = await put(`${ENDPOINT}-new`);
    expect(answer.statusCode, answer.body).toBe(200);
    const endpoints = (
      f.raw().prepare('SELECT endpoint FROM push_subscriptions').all() as {
        endpoint: string;
      }[]
    ).map((row) => row.endpoint);
    expect(endpoints).toHaveLength(10);
    expect(endpoints).toContain(`${ENDPOINT}-new`);
    // The oldest success goes first.
    expect(endpoints).not.toContain(`${ENDPOINT}-7`);
    expect(endpoints).toContain(`${ENDPOINT}-3`);
  });

  it('rate-limits registration to 10 per minute', async () => {
    const f = setup();
    const anna = await f.member('anna');
    f.setNow(new Date('2026-11-10T10:00:00.000Z'));
    const keys = browserKeys();
    const statuses = [];
    for (let index = 0; index < 11; index++)
      statuses.push(
        (
          await f.app.inject({
            method: 'PUT',
            url: '/v1/account/push-subscriptions',
            headers: anna.headers,
            payload: { endpoint: ENDPOINT, keys, zone: BERLIN },
          })
        ).statusCode,
      );
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('sends a test push to the own device only and deletes it on 410', async () => {
    const { relay, send } = fakeRelay({ outcome: 'accepted', status: 201 });
    const f = setup(new PushSender(relay, generateVapidKeys(), origin));
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const keys = browserKeys();
    await f.app.inject({
      method: 'PUT',
      url: '/v1/account/push-subscriptions',
      headers: anna.headers,
      payload: { endpoint: ENDPOINT, keys, zone: BERLIN },
    });
    const test = (member: Member) =>
      f.app.inject({
        method: 'POST',
        url: '/v1/account/push-subscriptions/test',
        headers: member.headers,
        payload: { endpoint: ENDPOINT },
      });
    expect((await test(ben)).statusCode).toBe(404);
    expect(send).not.toHaveBeenCalled();
    const accepted = await test(anna);
    expect(accepted.json()).toEqual({ outcome: 'accepted' });
    expect(send).toHaveBeenCalledOnce();
    const request = send.mock.calls[0]![0];
    expect(request.endpoint).toBe(ENDPOINT);
    expect(request.ttl).toBe(60);
    expect(request.authorization).toMatch(/^vapid t=/u);
    expect(request.body).not.toContain('Testbenachrichtigung');
    send.mockResolvedValueOnce({ outcome: 'rejected', status: 410 });
    expect((await test(anna)).json()).toEqual({ outcome: 'rejected' });
    expect(f.count('push_subscriptions')).toBe(0);
  });
});
