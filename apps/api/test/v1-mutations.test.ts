import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dream-stream-b2-'));
  const databasePath = join(dir, 'test.sqlite');
  let now = new Date();
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  const app = buildApp({
    storage: openStorage({ databasePath }),
    sessionClock: { now: () => now },
  });
  cleanups.push(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = 'https://dream-stream.invalid';
  const credentials = { username: 'MutationUser', password: 'test password' };
  await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    headers: { origin },
    payload: credentials,
  });
  const login = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { origin },
    payload: credentials,
  });
  const streamId = login.json<{ defaultStreamId: string }>().defaultStreamId;
  const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const csrf = login.cookies.find((c) => c.name === 'dream_stream_csrf')!.value;
  const headers = { origin, cookie, 'x-dream-stream-csrf': csrf };
  const page = () =>
    app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers,
    });
  const send = async (
    command: import('@dream-stream/contracts').OnlineCommand,
  ) => {
    const { precondition } = (await page()).json<{ precondition: string }>();
    return app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations`,
      headers,
      payload: { operationId: randomUUID(), precondition, command },
    });
  };
  return { app, headers, streamId, page, databasePath, send, advance };
}
it('rejects invalid schemas, foreign streams, viewers, CSRF and stale session generations without mutation', async () => {
  const { app, headers, streamId, page, databasePath } = await setup();
  const precondition = (await page()).json<{ precondition: string }>()
    .precondition;
  const payload = {
    operationId: randomUUID(),
    precondition,
    command: {
      kind: 'create',
      type: 'item',
      content: { text: 'Guarded', checked: false },
    },
  };
  const url = `/v1/streams/${streamId}/mutations`;
  const post = (h = headers, body: object = payload, target = url) =>
    app.inject({ method: 'POST', url: target, headers: h, payload: body });
  expect(
    (
      await post(headers, {
        ...payload,
        command: { ...payload.command, content: { text: 'Bad' } },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await post(headers, {
        ...payload,
        command: {
          ...payload.command,
          content: { text: 'Bad', checked: 'true' },
        },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (await post({ ...headers, 'x-dream-stream-csrf': 'wrong' })).statusCode,
  ).toBe(403);
  expect(
    (await post({ ...headers, origin: 'https://evil.invalid' })).statusCode,
  ).toBe(403);
  expect(
    (
      await post({
        ...headers,
        cookie: 'dream_stream_csrf=x',
        'x-dream-stream-csrf': 'x',
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (await post(headers, payload, '/v1/streams/foreign/mutations')).statusCode,
  ).toBe(403);
  const db = new Database(databasePath);
  try {
    db.prepare(
      "UPDATE stream_members SET role = 'viewer' WHERE stream_id = ?",
    ).run(streamId);
    expect((await post()).statusCode).toBe(403);
    db.prepare(
      "UPDATE stream_members SET role = 'editor' WHERE stream_id = ?",
    ).run(streamId);
    db.prepare('UPDATE users SET auth_generation = auth_generation + 1').run();
    expect((await post()).statusCode).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS count FROM entries').get()).toEqual({
      count: 0,
    });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM online_results').get(),
    ).toEqual({ count: 0 });
  } finally {
    db.close();
  }
});
it('persists content and receipts across restart while invalidating old preconditions', async () => {
  const { app, headers, streamId, page, databasePath, send } = await setup();
  const result = (
    await send({
      kind: 'create',
      type: 'item',
      content: { text: 'Durable', checked: true },
    })
  ).json<import('@dream-stream/contracts').OnlineResult>();
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  await app.close();
  const restarted = buildApp({ storage: openStorage({ databasePath }) });
  cleanups.push(() => restarted.close());
  const current = (
    await restarted.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers,
    })
  ).json<import('@dream-stream/contracts').StreamEntriesResponse>();
  expect(current.entries).toEqual(before.entries);
  expect(current.precondition).not.toBe(before.precondition);
  const url = `/v1/streams/${streamId}/mutations`;
  expect(
    (
      await restarted.inject({
        method: 'POST',
        url,
        headers,
        payload: {
          operationId: randomUUID(),
          precondition: before.precondition,
          command: { kind: 'delete', entryId: before.entries[0]!.entryId },
        },
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await restarted.inject({
        method: 'POST',
        url: `${url}/resolve`,
        headers,
        payload: { operationId: result.operationId },
      })
    ).json(),
  ).toEqual(result);
});
it('fences a stale client when an isolated SQLite backup restores an identical numeric revision', async () => {
  const { headers, streamId, page, databasePath, send } = await setup();
  await send({
    kind: 'create',
    type: 'heading',
    content: { text: 'Backup state' },
  });
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  const backupPath = databasePath + '.backup';
  const db = new Database(databasePath);
  try {
    await db.backup(backupPath);
  } finally {
    db.close();
  }
  const restored = buildApp({
    storage: openStorage({ databasePath: backupPath }),
  });
  cleanups.push(() => restored.close());
  const current = (
    await restored.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers,
    })
  ).json<import('@dream-stream/contracts').StreamEntriesResponse>();
  expect(current.revision).toBe(before.revision);
  expect(current.precondition).not.toBe(before.precondition);
  expect(
    (
      await restored.inject({
        method: 'POST',
        url: `/v1/streams/${streamId}/mutations`,
        headers,
        payload: {
          operationId: randomUUID(),
          precondition: before.precondition,
          command: { kind: 'delete', entryId: before.entries[0]!.entryId },
        },
      })
    ).statusCode,
  ).toBe(409);
  expect(current.entries).toEqual(before.entries);
});

it('resolves a lost ACK by operation identity without repeating its effect', async () => {
  const { app, headers, streamId, page } = await setup();
  const payload = {
    operationId: randomUUID(),
    precondition: (await page()).json<{ precondition: string }>().precondition,
    command: {
      kind: 'create',
      type: 'item',
      content: { text: 'Identical text is not identity', checked: false },
    },
  };
  const url = `/v1/streams/${streamId}/mutations`;
  const committed = await app.inject({ method: 'POST', url, headers, payload });
  expect(committed.statusCode).toBe(200);
  const resolved = await app.inject({
    method: 'POST',
    url: `${url}/resolve`,
    headers,
    payload: { operationId: payload.operationId },
  });
  expect(resolved.statusCode).toBe(200);
  expect(resolved.json()).toEqual(committed.json());
  expect(
    (await app.inject({ method: 'POST', url, headers, payload })).json(),
  ).toEqual(committed.json());
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toHaveLength(1);
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers,
        payload: {
          ...payload,
          command: {
            ...payload.command,
            content: { text: 'Different', checked: false },
          },
        },
      })
    ).statusCode,
  ).toBe(409);
});
it('atomically cancels an absent operation so a delayed original cannot commit', async () => {
  const { app, headers, streamId, page } = await setup();
  const payload = {
    operationId: randomUUID(),
    precondition: (await page()).json<{ precondition: string }>().precondition,
    command: {
      kind: 'create',
      type: 'heading',
      content: { text: 'Delayed request' },
    },
  };
  const url = `/v1/streams/${streamId}/mutations`;
  const resolved = await app.inject({
    method: 'POST',
    url: `${url}/resolve`,
    headers,
    payload: { operationId: payload.operationId },
  });
  expect(resolved.statusCode).toBe(200);
  expect(resolved.json()).toMatchObject({
    operationId: payload.operationId,
    outcome: 'cancelled',
  });
  expect(
    (await app.inject({ method: 'POST', url, headers, payload })).json(),
  ).toMatchObject({ outcome: 'cancelled' });
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toEqual([]);
});

it('deletes and restores the server snapshot in place only within five seconds', async () => {
  const { send, page, advance } = await setup();
  await send({
    kind: 'create',
    type: 'item',
    content: { text: 'Keep me', checked: true },
  });
  await send({ kind: 'create', type: 'heading', content: { text: 'After' } });
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  const deleted = await send({
    kind: 'delete',
    entryId: before.entries[0]!.entryId,
  });
  expect(deleted.statusCode).toBe(200);
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toEqual([before.entries[1]]);
  const deletion =
    deleted.json<import('@dream-stream/contracts').OnlineResult>();
  expect(deletion.undo?.deleteOperationId).toBe(deletion.operationId);
  advance(4999);
  expect(
    (await send({ kind: 'undo', deleteOperationId: deletion.operationId }))
      .statusCode,
  ).toBe(200);
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toEqual(before.entries);
  const again = (
    await send({ kind: 'delete', entryId: before.entries[0]!.entryId })
  ).json<import('@dream-stream/contracts').OnlineResult>();
  advance(5000);
  expect(
    (await send({ kind: 'undo', deleteOperationId: again.operationId }))
      .statusCode,
  ).toBe(409);
});
it('rejects undo after any intervening write even with a refreshed precondition', async () => {
  const { send, page } = await setup();
  await send({
    kind: 'create',
    type: 'item',
    content: { text: 'Delete me', checked: false },
  });
  const item = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >().entries[0]!;
  const deletion = (await send({ kind: 'delete', entryId: item.entryId })).json<
    import('@dream-stream/contracts').OnlineResult
  >();
  expect(deletion.outcome).toBe('applied');
  await send({
    kind: 'create',
    type: 'heading',
    content: { text: 'Other client' },
  });
  expect(
    (await send({ kind: 'undo', deleteOperationId: deletion.operationId }))
      .statusCode,
  ).toBe(409);
  expect(
    (
      await send({
        kind: 'edit',
        entryId: item.entryId,
        type: 'item',
        content: { text: 'Resurrect', checked: true },
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toHaveLength(1);
});

it('replaces text and checkbox together without changing identity, headings stay visual', async () => {
  const { send, page } = await setup();
  expect(
    (
      await send({
        kind: 'create',
        type: 'item',
        content: { text: 'Old', checked: false },
      })
    ).statusCode,
  ).toBe(200);
  const item = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >().entries[0]!;
  expect(
    (
      await send({
        kind: 'edit',
        entryId: item.entryId,
        type: 'item',
        content: { text: 'New', checked: true },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await send({
        kind: 'create',
        type: 'heading',
        content: { text: 'Heading' },
      })
    ).statusCode,
  ).toBe(200);
  const heading = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >().entries[1]!;
  expect(
    (
      await send({
        kind: 'edit',
        entryId: heading.entryId,
        type: 'heading',
        content: { text: 'Edited heading' },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().entries,
  ).toEqual([
    { ...item, content: { text: 'New', checked: true } },
    { ...heading, content: { text: 'Edited heading' } },
  ]);
  expect(
    (
      await send({
        kind: 'edit',
        entryId: item.entryId,
        type: 'heading',
        content: { text: 'Wrong identity' },
      })
    ).statusCode,
  ).toBe(409);
});

it('atomically creates an item and rejects the second stale client without lost updates', async () => {
  const { app, headers, streamId, page } = await setup();
  const before = (await page()).json<{ precondition: string }>();
  const payload = {
    operationId: randomUUID(),
    precondition: before.precondition,
    command: {
      kind: 'create',
      type: 'item',
      content: { text: 'Test item', checked: false },
    },
  };
  const first = await app.inject({
    method: 'POST',
    url: `/v1/streams/${streamId}/mutations`,
    headers,
    payload,
  });
  expect(first.statusCode).toBe(200);
  expect(first.json()).toMatchObject({
    operationId: payload.operationId,
    outcome: 'applied',
  });
  const stale = await app.inject({
    method: 'POST',
    url: `/v1/streams/${streamId}/mutations`,
    headers,
    payload: { ...payload, operationId: randomUUID() },
  });
  expect(stale.statusCode).toBe(409);
  expect((await page()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
});

it('persists exact order permutations without changing content and rejects incomplete, stale and foreign orders', async () => {
  const { app, headers, streamId, page, send, databasePath } = await setup();
  for (const text of ['Alpha', 'Beta', 'Gamma']) {
    expect(
      (
        await send({
          kind: 'create',
          type: 'item',
          content: { text, checked: false },
        })
      ).statusCode,
    ).toBe(200);
  }
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  const order = [...before.order].reverse();
  const url = `/v1/streams/${streamId}/mutations`;
  const payload = {
    operationId: randomUUID(),
    precondition: before.precondition,
    command: { kind: 'reorder', order },
  };
  expect(
    (await app.inject({ method: 'POST', url, headers, payload })).statusCode,
  ).toBe(200);
  const reordered = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  expect(reordered.order).toEqual(order);
  expect(reordered.entries).toEqual([...before.entries].reverse());
  expect(reordered.orderRevision).not.toBe(before.orderRevision);
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { ...payload, operationId: randomUUID() },
      })
    ).statusCode,
  ).toBe(409);
  for (const invalidOrder of [
    order.slice(1),
    [...order, 'foreign'],
    ['foreign', ...order.slice(1)],
  ]) {
    expect(
      (await send({ kind: 'reorder', order: invalidOrder })).statusCode,
    ).toBe(409);
    expect((await page()).json()).toEqual(reordered);
  }
  const otherCredentials = {
    username: 'OtherOrderUser',
    password: 'test password',
  };
  await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    headers: { origin: headers.origin },
    payload: otherCredentials,
  });
  const otherLogin = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { origin: headers.origin },
    payload: otherCredentials,
  });
  const otherHeaders = {
    ...headers,
    cookie: otherLogin.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
    'x-dream-stream-csrf': otherLogin.cookies.find(
      (c) => c.name === 'dream_stream_csrf',
    )!.value,
  };
  expect(
    (
      await app.inject({
        method: 'POST',
        url,
        headers: otherHeaders,
        payload: { ...payload, precondition: reordered.precondition },
      })
    ).statusCode,
  ).toBe(403);
  await app.close();
  const restarted = buildApp({ storage: openStorage({ databasePath }) });
  cleanups.push(() => restarted.close());
  const restored = (
    await restarted.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers,
    })
  ).json<import('@dream-stream/contracts').StreamEntriesResponse>();
  expect(restored.order).toEqual(order);
  expect(restored.entries).toEqual([...before.entries].reverse());
});
it('deletes a selected batch atomically and restores its exact original order with one undo', async () => {
  const { send, page } = await setup();
  for (const text of ['First', 'Middle', 'Last'])
    await send({
      kind: 'create',
      type: 'item',
      content: { text, checked: true },
    });
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  const ids = [before.order[0]!, before.order[2]!];
  expect(
    (await send({ kind: 'deleteMany', entryIds: [ids[0]!, 'foreign'] }))
      .statusCode,
  ).toBe(409);
  expect((await page()).json()).toEqual(before);
  const response = await send({ kind: 'deleteMany', entryIds: ids });
  expect(response.statusCode).toBe(200);
  const deletion =
    response.json<import('@dream-stream/contracts').OnlineResult>();
  expect(
    (await page()).json<
      import('@dream-stream/contracts').StreamEntriesResponse
    >().order,
  ).toEqual([before.order[1]]);
  expect(
    (await send({ kind: 'undo', deleteOperationId: deletion.operationId }))
      .statusCode,
  ).toBe(200);
  const restored = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  expect(restored.order).toEqual(before.order);
  expect(restored.entries).toEqual(before.entries);
});
it('reconciles an order receipt historically and seals a delayed order without replay', async () => {
  const { app, headers, streamId, page, send } = await setup();
  for (const text of ['One', 'Two'])
    await send({
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
  const before = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  const url = `/v1/streams/${streamId}/mutations`;
  const payload = {
    operationId: randomUUID(),
    precondition: before.precondition,
    command: { kind: 'reorder', order: [...before.order].reverse() },
  };
  const committed = await app.inject({ method: 'POST', url, headers, payload });
  expect(committed.statusCode).toBe(200);
  await send({
    kind: 'create',
    type: 'heading',
    content: { text: 'Intervening' },
  });
  const current = (await page()).json<
    import('@dream-stream/contracts').StreamEntriesResponse
  >();
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `${url}/resolve`,
        headers,
        payload: { operationId: payload.operationId },
      })
    ).json(),
  ).toEqual(committed.json());
  expect((await page()).json()).toEqual(current);
  const delayed = {
    ...payload,
    operationId: randomUUID(),
    precondition: current.precondition,
  };
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `${url}/resolve`,
        headers,
        payload: { operationId: delayed.operationId },
      })
    ).json(),
  ).toMatchObject({ outcome: 'cancelled' });
  expect(
    (
      await app.inject({ method: 'POST', url, headers, payload: delayed })
    ).json(),
  ).toMatchObject({ outcome: 'cancelled' });
  expect((await page()).json()).toEqual(current);
});
