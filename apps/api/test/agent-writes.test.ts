import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type {
  AgentStreamStateResponse,
  AgentTokenScope,
  OnlineMutationRequest,
  OnlineResult,
} from '@dream-stream/contracts';
import {
  cleanups,
  expectNoSecret,
  fixture,
  origin,
  validator,
} from './agent-fixture.js';

/**
 * ADR-28 Phase 2: bearer writes (`…/state`, `…/mutations`, `…/resolve`),
 * scope enforcement per command (§3), actor-bound receipts and audit
 * columns (§4), delete with acknowledged warning (§5) and the mutation
 * limit (§7). Real SQLite file, real app via `Fastify.inject`.
 */

const validState = validator('agent.state');
const validResult = validator('agent.mutate');

type Command = OnlineMutationRequest['command'];
type Fixture = ReturnType<typeof fixture>;
type Account = Awaited<ReturnType<Fixture['account']>>;

const forbidden = (message: string) => ({
  error: { code: 'FORBIDDEN', message },
});

function writer(f: Fixture, owner: Account) {
  let counter = 0;
  /** A token with exactly these scopes; delete is acknowledged. */
  const token = async (
    scopes: readonly AgentTokenScope[],
    extra: Record<string, unknown> = {},
  ) => {
    counter += 1;
    return owner.createToken({
      name: `Agent ${counter}`,
      scopes,
      ...(scopes.includes('delete') ? { deleteAcknowledged: true } : {}),
      ...extra,
    });
  };
  const state = (bearer: string, streamId = owner.defaultId) =>
    f.agent(bearer, `/v1/agent/streams/${streamId}/state`);
  const mutateRaw = (
    bearer: string,
    body: OnlineMutationRequest,
    streamId = owner.defaultId,
  ) => f.agentPost(bearer, `/v1/agent/streams/${streamId}/mutations`, body);
  const resolve = (
    bearer: string,
    operationId: string,
    streamId = owner.defaultId,
  ) =>
    f.agentPost(bearer, `/v1/agent/streams/${streamId}/mutations/resolve`, {
      operationId,
    });
  /** App-side mutation (cookie, CSRF, Origin). */
  const appMutate = (body: OnlineMutationRequest, streamId = owner.defaultId) =>
    f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations`,
      headers: owner.headers,
      payload: body,
    });
  const appResolve = (operationId: string, streamId = owner.defaultId) =>
    f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations/resolve`,
      headers: owner.headers,
      payload: { operationId },
    });
  const read = (streamId = owner.defaultId) => owner.read(streamId);
  const request = async (
    command: Command,
    streamId = owner.defaultId,
    operationId: string = randomUUID(),
  ): Promise<OnlineMutationRequest> => ({
    operationId,
    precondition: (await read(streamId)).precondition,
    command,
  });
  const appCreate = async (
    text: string,
    type: 'item' | 'heading' = 'item',
    streamId = owner.defaultId,
  ) => {
    const command: Command =
      type === 'item'
        ? { kind: 'create', type, content: { text, checked: false } }
        : { kind: 'create', type, content: { text } };
    const response = await appMutate(
      await request(command, streamId),
      streamId,
    );
    expect(response.statusCode).toBe(200);
    const entries = (await read(streamId)).entries;
    return entries[entries.length - 1]!.entryId;
  };
  const entry = async (entryId: string, streamId = owner.defaultId) =>
    (await read(streamId)).entries.find(
      (candidate) => candidate.entryId === entryId,
    );
  return {
    token,
    state,
    mutateRaw,
    resolve,
    appMutate,
    appResolve,
    read,
    request,
    appCreate,
    entry,
  };
}

const itemEdit = (
  entryId: string,
  text: string,
  checked: boolean,
): Command => ({
  kind: 'edit',
  entryId,
  type: 'item',
  content: { text, checked },
});

describe('bearer stream state (ADR-28 §3 „Schreiben ohne read“)', () => {
  it('returns precondition and entry IDs with types in order, never text or checkmarks', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    // Markers outside the hex alphabet: digits like „4711“ can occur by
    // chance inside the random UUIDs of the response (CI flake, #332).
    const secretText = 'Geheimer Eintrag Zuckerwatte';
    const first = await w.appCreate(secretText);
    const heading = await w.appCreate('Überschrift Murmeltier', 'heading');
    const { token } = await w.token(['create']);
    const response = await w.state(token);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<AgentStreamStateResponse>();
    expect(validState(body)).toBe(true);
    const app = await w.read();
    expect(body).toEqual({
      precondition: app.precondition,
      entries: [
        { entryId: first, type: 'item' },
        { entryId: heading, type: 'heading' },
      ],
    });
    expect(response.body).not.toContain('Zuckerwatte');
    expect(response.body).not.toContain('Murmeltier');
    expect(response.body).not.toContain('checked');
    expect(response.body).not.toContain('createdAt');
    // The write-only token still cannot read texts.
    expect(
      (await f.agent(token, `/v1/agent/streams/${owner.defaultId}/entries`))
        .statusCode,
    ).toBe(403);
  });

  it('is open to every write scope and read, and closed without any scope', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    for (const scope of ['read', 'create', 'check', 'edit', 'delete'] as const)
      expect((await w.state((await w.token([scope])).token)).statusCode).toBe(
        200,
      );
    // A stored token without any known scope (cannot be created).
    const { token, agentToken } = await w.token(['read']);
    const db = f.raw();
    db.prepare("UPDATE agent_tokens SET scopes = '[]' WHERE id = ?").run(
      agentToken.tokenId,
    );
    db.close();
    const response = await w.state(token);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(
      forbidden('Scope required: read or a write scope'),
    );
  });

  it('filters streams like the read routes: selection, foreign and deleted streams', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const w = writer(f, owner);
    const films = await owner.createStream('Filme');
    const gone = await owner.createStream('Weg');
    const { token } = await w.token(['create'], {
      streamIds: [films, gone],
    });
    expect((await w.state(token, films)).statusCode).toBe(200);
    await owner.deleteStream(gone);
    for (const streamId of [owner.defaultId, other.defaultId, gone]) {
      const response = await w.state(token, streamId);
      expect(response.statusCode).toBe(403);
      expectNoSecret(response.body, token);
    }
  });
});

describe('bearer mutations: scope per command (ADR-28 §3)', () => {
  it('enforces the full scope matrix: each scope × each command', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const scopes = ['read', 'create', 'check', 'edit', 'delete'] as const;
    const tokens = Object.fromEntries(
      await Promise.all(
        scopes.map(async (scope) => [scope, (await w.token([scope])).token]),
      ),
    ) as Record<(typeof scopes)[number], string>;
    const allowed: Record<string, readonly (typeof scopes)[number][]> = {
      create: ['create'],
      check: ['check', 'edit'],
      editText: ['edit'],
      editHeading: ['edit'],
      reorder: ['edit'],
      delete: ['delete'],
      deleteMany: ['delete'],
      undo: ['delete'],
      resolve: ['create', 'check', 'edit', 'delete'],
    };
    const messages: Record<string, string> = {
      create: 'Scope required: create',
      check: 'Scope required: check or edit',
      editText: 'Scope required: check or edit',
      editHeading: 'Scope required: edit',
      reorder: 'Scope required: edit',
      delete: 'Scope required: delete',
      deleteMany: 'Scope required: delete',
      undo: 'Scope required: delete',
      resolve: 'Scope required: a write scope',
    };
    const outcomes: string[] = [];
    for (const scope of scopes) {
      const token = tokens[scope];
      for (const kind of Object.keys(allowed)) {
        const item = await w.appCreate(`Eintrag ${scope} ${kind}`);
        const heading = await w.appCreate(`Kopf ${scope} ${kind}`, 'heading');
        const order = (await w.read()).order;
        let response;
        if (kind === 'resolve') response = await w.resolve(token, randomUUID());
        else {
          let command: Command;
          let deleteOperationId: string = randomUUID();
          if (kind === 'undo' && scope === 'delete') {
            const deletion = await w.request({
              kind: 'delete',
              entryId: item,
            });
            expect((await w.mutateRaw(token, deletion)).statusCode).toBe(200);
            deleteOperationId = deletion.operationId;
          }
          switch (kind) {
            case 'create':
              command = {
                kind: 'create',
                type: 'item',
                content: { text: 'Neu', checked: false },
              };
              break;
            case 'check':
              command = itemEdit(item, `Eintrag ${scope} ${kind}`, true);
              break;
            case 'editText':
              command = itemEdit(item, 'Anderer Text', false);
              break;
            case 'editHeading':
              command = {
                kind: 'edit',
                entryId: heading,
                type: 'heading',
                content: { text: `Kopf ${scope} ${kind}` },
              };
              break;
            case 'reorder':
              command = { kind: 'reorder', order: [...order].reverse() };
              break;
            case 'delete':
              command = { kind: 'delete', entryId: item };
              break;
            case 'deleteMany':
              command = { kind: 'deleteMany', entryIds: [item, heading] };
              break;
            default:
              command = { kind: 'undo', deleteOperationId };
          }
          response = await w.mutateRaw(token, await w.request(command));
        }
        const expected = allowed[kind]!.includes(scope) ? 200 : 403;
        outcomes.push(`${scope}:${kind}:${response.statusCode}`);
        expect(response.statusCode, `${scope} ${kind}`).toBe(expected);
        if (expected === 200) expect(validResult(response.json())).toBe(true);
        else
          expect(response.json()).toEqual(
            forbidden(
              // `check` passes the kind check; the text comparison names edit.
              kind === 'editText' && scope === 'check'
                ? 'Scope required: edit'
                : messages[kind]!,
            ),
          );
      }
    }
    expect(outcomes).toHaveLength(scopes.length * Object.keys(allowed).length);
  });

  it('lets a check-only token toggle the checkmark with the exact stored text only', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    // Composed é (U+00E9): a decomposed e + U+0301 is a different byte string.
    const text = 'Café kaufen';
    const item = await w.appCreate(text);
    const heading = await w.appCreate('Wochenende', 'heading');
    const { token } = await w.token(['check']);

    const checked = await w.mutateRaw(
      token,
      await w.request(itemEdit(item, text, true)),
    );
    expect(checked.statusCode).toBe(200);
    expect((await w.entry(item))?.content).toEqual({ text, checked: true });
    const unchecked = await w.mutateRaw(
      token,
      await w.request(itemEdit(item, text, false)),
    );
    expect(unchecked.statusCode).toBe(200);
    expect((await w.entry(item))?.content).toEqual({ text, checked: false });

    for (const changed of [
      'Café kaufen!',
      'Café kaufen ',
      'café kaufen',
      'Cafe\u0301 kaufen',
    ]) {
      const before = await w.read();
      const response = await w.mutateRaw(
        token,
        await w.request(itemEdit(item, changed, true)),
      );
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual(forbidden('Scope required: edit'));
      // Never echoes entry texts.
      expect(response.body).not.toContain('Caf');
      expect(await w.read()).toEqual(before);
    }
    // Headings: neither through a heading command nor an item command.
    const before = await w.read();
    for (const command of [
      {
        kind: 'edit',
        entryId: heading,
        type: 'heading',
        content: { text: 'Wochenende' },
      },
      itemEdit(heading, 'Wochenende', true),
    ] as const) {
      const response = await w.mutateRaw(token, await w.request(command));
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual(forbidden('Scope required: edit'));
    }
    expect(await w.read()).toEqual(before);
    // With edit the same text change is allowed.
    const editor = await w.token(['edit']);
    expect(
      (
        await w.mutateRaw(
          editor.token,
          await w.request(itemEdit(item, 'Tee kaufen', true)),
        )
      ).statusCode,
    ).toBe(200);
  });

  it('checks the scope before receipt and precondition (403 before 409)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const item = await w.appCreate('Milch');
    const readOnly = await w.token(['read']);
    const checker = await w.token(['check']);
    const stale = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Neu', checked: false },
    });
    await w.appCreate('Brot'); // stale is now outdated
    // Missing scope: 403 even though the precondition is stale.
    expect((await w.mutateRaw(readOnly.token, stale)).statusCode).toBe(403);
    expect(
      (
        await w.mutateRaw(checker.token, {
          ...stale,
          command: { kind: 'delete', entryId: item },
        })
      ).statusCode,
    ).toBe(403);
    // Kind allowed, precondition stale: 409 before the text comparison.
    const staleEdit = {
      ...stale,
      command: itemEdit(item, 'Anderer Text', true),
    };
    const conflict = await w.mutateRaw(checker.token, staleEdit);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json<{ error: { code: string } }>().error.code).toBe(
      'CONFLICT',
    );
    // Current precondition: now the text comparison answers 403.
    expect(
      (
        await w.mutateRaw(checker.token, {
          ...staleEdit,
          operationId: randomUUID(),
          precondition: (await w.read()).precondition,
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('bearer mutations: receipts, resolve and undo per actor (ADR-28 §4)', () => {
  it('rejects a stale precondition with 409 and changes nothing', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['create']);
    const stale = (await w.state(token)).json<AgentStreamStateResponse>();
    await w.appCreate('Fremd');
    const before = await w.read();
    const response = await w.mutateRaw(token, {
      operationId: randomUUID(),
      precondition: stale.precondition,
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'Neu', checked: false },
      },
    });
    expect(response.statusCode).toBe(409);
    expect(await w.read()).toEqual(before);
  });

  it('replays the same operation of the same token without a second effect', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['create']);
    const body = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Einmal', checked: false },
    });
    const first = await w.mutateRaw(token, body);
    expect(first.statusCode).toBe(200);
    await w.appCreate('Danach'); // precondition moved on
    const replay = await w.mutateRaw(token, body);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());
    expect(
      (await w.read()).entries.filter(
        (entry) => entry.content.text === 'Einmal',
      ),
    ).toHaveLength(1);
    // Same ID with another body is a conflict, not a second operation.
    const reused = await w.mutateRaw(token, {
      ...body,
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'Anders', checked: false },
      },
    });
    expect(reused.statusCode).toBe(409);
  });

  it('does not replay a stored receipt once the token is revoked (401)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token, agentToken } = await w.token(['create']);
    const body = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Einmal', checked: false },
    });
    expect((await w.mutateRaw(token, body)).statusCode).toBe(200);
    expect((await owner.revoke(agentToken.tokenId)).statusCode).toBe(200);
    const before = await w.read();
    const replay = await w.mutateRaw(token, body);
    expect(replay.statusCode).toBe(401);
    expect(replay.json<{ error: { code: string } }>().error.code).toBe(
      'UNAUTHENTICATED',
    );
    expectNoSecret(replay.body, token);
    expect(await w.read()).toEqual(before);
  });

  it('keeps the same operation ID of app and agent independent', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token, agentToken } = await w.token(['create']);
    const operationId = randomUUID();
    const create = (text: string): Command => ({
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
    expect(
      (
        await w.appMutate(
          await w.request(create('App'), undefined, operationId),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await w.mutateRaw(
          token,
          await w.request(create('Agent'), undefined, operationId),
        )
      ).statusCode,
    ).toBe(200);
    expect((await w.read()).entries.map((entry) => entry.content.text)).toEqual(
      ['App', 'Agent'],
    );
    const db = f.raw();
    expect(
      db
        .prepare(
          'SELECT actor_key, token_id, command_kind FROM online_results WHERE operation_id = ? ORDER BY actor_key',
        )
        .all(operationId),
    ).toEqual([
      { actor_key: '', token_id: null, command_kind: 'create' },
      {
        actor_key: agentToken.tokenId,
        token_id: agentToken.tokenId,
        command_kind: 'create',
      },
    ]);
    db.close();
  });

  it('never lets agent and app resolve each other’s operations', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['create']);
    const appOperation = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'App', checked: false },
    });
    expect((await w.appMutate(appOperation)).statusCode).toBe(200);
    // The agent seals the ID in its own scope only.
    const agentView = await w.resolve(token, appOperation.operationId);
    expect(agentView.statusCode).toBe(200);
    expect(agentView.json<OnlineResult>().outcome).toBe('cancelled');
    expect(
      (await w.appResolve(appOperation.operationId)).json<OnlineResult>()
        .outcome,
    ).toBe('applied');

    const agentOperation = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Agent', checked: false },
    });
    expect((await w.mutateRaw(token, agentOperation)).statusCode).toBe(200);
    expect(
      (await w.appResolve(agentOperation.operationId)).json<OnlineResult>()
        .outcome,
    ).toBe('cancelled');
    expect(
      (await w.resolve(token, agentOperation.operationId)).json<OnlineResult>()
        .outcome,
    ).toBe('applied');
  });

  it('seals an unknown agent operation as cancelled; the late original has no effect', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['create']);
    const late = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Verspätet', checked: false },
    });
    const sealed = await w.resolve(token, late.operationId);
    expect(sealed.statusCode).toBe(200);
    expect(sealed.json()).toEqual({
      operationId: late.operationId,
      outcome: 'cancelled',
      precondition: late.precondition,
      undo: null,
    });
    const original = await w.mutateRaw(token, late);
    expect(original.statusCode).toBe(200);
    expect(original.json<OnlineResult>().outcome).toBe('cancelled');
    expect((await w.read()).entries).toEqual([]);
    // Resolve of an applied operation reports it as applied.
    const applied = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Da', checked: false },
    });
    expect((await w.mutateRaw(token, applied)).statusCode).toBe(200);
    expect(
      (await w.resolve(token, applied.operationId)).json<OnlineResult>()
        .outcome,
    ).toBe('applied');
  });

  it('undoes a deletion only by the same token within 5 s', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const first = await w.token(['delete']);
    const second = await w.token(['delete']);
    const base = Date.now();
    f.setNow(new Date(base));
    const item = await w.appCreate('Löschbar');
    const deletion = await w.request({ kind: 'delete', entryId: item });
    const deleted = await w.mutateRaw(first.token, deletion);
    expect(deleted.statusCode).toBe(200);
    const { undo, precondition } = deleted.json<OnlineResult>();
    expect(undo).toEqual({
      deleteOperationId: deletion.operationId,
      expiresAt: new Date(base + 5_000).toISOString(),
    });
    const undoBody = (): OnlineMutationRequest => ({
      operationId: randomUUID(),
      precondition,
      command: { kind: 'undo', deleteOperationId: deletion.operationId },
    });
    // Another token and the app do not know this deletion.
    expect((await w.mutateRaw(second.token, undoBody())).statusCode).toBe(409);
    expect((await w.appMutate(undoBody())).statusCode).toBe(409);
    expect(await w.entry(item)).toBeUndefined();
    // After the window even the same token cannot undo.
    f.setNow(new Date(base + 5_000));
    expect((await w.mutateRaw(first.token, undoBody())).statusCode).toBe(409);
    f.setNow(new Date(base + 4_999));
    const restored = await w.mutateRaw(first.token, undoBody());
    expect(restored.statusCode).toBe(200);
    expect((await w.entry(item))?.content.text).toBe('Löschbar');
  });

  it('also keeps app deletions out of reach of an agent undo', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['delete']);
    const item = await w.appCreate('App-Eintrag');
    const deletion = await w.request({ kind: 'delete', entryId: item });
    const deleted = await w.appMutate(deletion);
    expect(deleted.statusCode).toBe(200);
    const response = await w.mutateRaw(token, {
      operationId: randomUUID(),
      precondition: deleted.json<OnlineResult>().precondition,
      command: { kind: 'undo', deleteOperationId: deletion.operationId },
    });
    expect(response.statusCode).toBe(409);
    expect(await w.entry(item)).toBeUndefined();
  });
});

describe('bearer mutations: token, stream and role checks in the write transaction', () => {
  it('answers 401 after revocation, expiry or a generation change mid-sequence', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const create: Command = {
      kind: 'create',
      type: 'item',
      content: { text: 'Neu', checked: false },
    };
    const expectUnauthenticated = async (token: string) => {
      const state = (await w.state(token)).json<AgentStreamStateResponse>();
      return state.precondition;
    };
    // Revoked between reading the state and writing.
    const revoked = await w.token(['create']);
    const precondition = await expectUnauthenticated(revoked.token);
    expect((await owner.revoke(revoked.agentToken.tokenId)).statusCode).toBe(
      200,
    );
    for (const response of [
      await w.mutateRaw(revoked.token, {
        operationId: randomUUID(),
        precondition,
        command: create,
      }),
      await w.resolve(revoked.token, randomUUID()),
    ]) {
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.json()).toEqual({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication is required.',
        },
      });
      expectNoSecret(response.body, revoked.token);
    }
    // Expired.
    const expiresAt = new Date(Date.now() + 3_600_000);
    const expiring = await w.token(['create'], {
      expiresAt: expiresAt.toISOString(),
    });
    const before = await expectUnauthenticated(expiring.token);
    f.setNow(expiresAt);
    expect(
      (
        await w.mutateRaw(expiring.token, {
          operationId: randomUUID(),
          precondition: before,
          command: create,
        })
      ).statusCode,
    ).toBe(401);
    f.setNow(null);
    // Generation change (future password change), set directly.
    const bound = await w.token(['create']);
    const current = await expectUnauthenticated(bound.token);
    const db = f.raw();
    db.prepare('UPDATE users SET auth_generation = auth_generation + 1').run();
    db.close();
    expect(
      (
        await w.mutateRaw(bound.token, {
          operationId: randomUUID(),
          precondition: current,
          command: create,
        })
      ).statusCode,
    ).toBe(401);
  });

  it('re-checks the token inside the write transaction (revoked after the pre-check)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token, agentToken } = await w.token(['create']);
    const body = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Nie', checked: false },
    });
    // The route's pre-check succeeds, then the token is revoked before the
    // write transaction starts.
    const original = f.storage.authenticateAgentToken.bind(f.storage);
    const spy = vi
      .spyOn(f.storage, 'authenticateAgentToken')
      .mockImplementation((hash, now) => {
        const principal = original(hash, now);
        const db = f.raw();
        db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE id = ?').run(
          now,
          agentToken.tokenId,
        );
        db.close();
        return principal;
      });
    cleanups.push(() => spy.mockRestore());
    const response = await w.mutateRaw(token, body);
    expect(spy).toHaveBeenCalled();
    expect(response.statusCode).toBe(401);
    expect((await w.read()).entries).toEqual([]);
  });

  it('answers 403 for unselected, foreign and deleted streams and for viewers', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const w = writer(f, owner);
    const films = await owner.createStream('Filme');
    const shared = await owner.createStream('Geteilt');
    const { token } = await w.token(['create', 'delete'], {
      streamIds: [films, shared],
    });
    const create: Command = {
      kind: 'create',
      type: 'item',
      content: { text: 'Neu', checked: false },
    };
    expect(
      (await w.mutateRaw(token, await w.request(create, films), films))
        .statusCode,
    ).toBe(200);
    // Unselected own stream and foreign stream (precondition of the own
    // default stream; the stream check comes first anyway).
    const precondition = (await w.read()).precondition;
    for (const streamId of [owner.defaultId, other.defaultId]) {
      const mutation = await w.mutateRaw(
        token,
        { operationId: randomUUID(), precondition, command: create },
        streamId,
      );
      expect(mutation.statusCode).toBe(403);
      expect(mutation.json<{ error: { code: string } }>().error.code).toBe(
        'FORBIDDEN',
      );
      expect((await w.resolve(token, randomUUID(), streamId)).statusCode).toBe(
        403,
      );
    }
    // Viewer role: read-only membership.
    const viewerBody = await w.request(create, shared);
    const db = f.raw();
    db.prepare(
      "UPDATE stream_members SET role = 'viewer' WHERE stream_id = ?",
    ).run(shared);
    db.close();
    expect((await w.mutateRaw(token, viewerBody, shared)).statusCode).toBe(403);
    expect((await w.resolve(token, randomUUID(), shared)).statusCode).toBe(403);
    // Deleted stream.
    const filmsBody = await w.request(create, films);
    await owner.deleteStream(films);
    expect((await w.mutateRaw(token, filmsBody, films)).statusCode).toBe(403);
  });

  it('answers 409 without a change for an entry ID of an unselected or foreign stream', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const w = writer(f, owner);
    const films = await owner.createStream('Filme');
    const { token } = await w.token(['check', 'edit', 'delete'], {
      streamIds: [films],
    });
    const unselected = await w.appCreate('Privat');
    await other.createItem(other.defaultId, 'Fremd');
    const foreign = (await other.read(other.defaultId)).entries[0]!.entryId;
    const snapshot = async () => ({
      films: await w.read(films),
      own: await w.read(),
      other: await other.read(other.defaultId),
    });
    const before = await snapshot();
    for (const entryId of [unselected, foreign]) {
      const commands: Command[] = [
        itemEdit(entryId, 'Überschrieben', true),
        { kind: 'delete', entryId },
      ];
      for (const command of commands) {
        const response = await w.mutateRaw(
          token,
          await w.request(command, films),
          films,
        );
        expect(response.statusCode).toBe(409);
      }
    }
    expect(await snapshot()).toEqual(before);
  });

  it('keeps the separation: no cookie or Origin on agent writes, no bearer on app writes', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token } = await w.token(['create']);
    const body = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Neu', checked: false },
    });
    for (const headers of [
      { authorization: `Bearer ${token}`, cookie: owner.cookie },
      { authorization: `Bearer ${token}`, origin },
      owner.headers,
    ])
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: `/v1/agent/streams/${owner.defaultId}/mutations`,
            headers,
            payload: body,
          })
        ).statusCode,
      ).toBe(400);
    expect(
      (
        await f.app.inject({
          method: 'POST',
          url: `/v1/streams/${owner.defaultId}/mutations`,
          headers: { ...owner.headers, authorization: `Bearer ${token}` },
          payload: body,
        })
      ).statusCode,
    ).toBe(400);
    // Same validation and body limit as the app route.
    expect(
      (
        await w.mutateRaw(token, {
          ...body,
          command: { kind: 'check' },
        } as unknown as OnlineMutationRequest)
      ).statusCode,
    ).toBe(400);
    const tooLarge = await w.mutateRaw(token, {
      ...body,
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'x'.repeat(17_000), checked: false },
      },
    });
    expect(tooLarge.statusCode).toBe(413);
    expect((await w.read()).entries).toEqual([]);
  });
});

describe('bearer mutations: audit columns (ADR-28 §4)', () => {
  it('records the acting token on entries and receipts; app edits clear changed_by only', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const writerToken = await w.token(['create', 'check', 'edit']);
    const deleter = await w.token(['delete']);
    const audit = (entryId: string) => {
      const db = f.raw();
      const row = db
        .prepare(
          'SELECT created_by_token_id AS created, changed_by_token_id AS changed FROM entries WHERE id = ?',
        )
        .get(entryId);
      db.close();
      return row;
    };
    const writerId = writerToken.agentToken.tokenId;
    const deleterId = deleter.agentToken.tokenId;
    expect(
      (
        await w.mutateRaw(
          writerToken.token,
          await w.request({
            kind: 'create',
            type: 'item',
            content: { text: 'Agent', checked: false },
          }),
        )
      ).statusCode,
    ).toBe(200);
    const item = (await w.read()).entries[0]!.entryId;
    expect(audit(item)).toEqual({ created: writerId, changed: writerId });
    // App edit: created stays, changed is cleared.
    expect(
      (await w.appMutate(await w.request(itemEdit(item, 'Agent', true))))
        .statusCode,
    ).toBe(200);
    expect(audit(item)).toEqual({ created: writerId, changed: null });
    // Agent check.
    expect(
      (
        await w.mutateRaw(
          writerToken.token,
          await w.request(itemEdit(item, 'Agent', false)),
        )
      ).statusCode,
    ).toBe(200);
    expect(audit(item)).toEqual({ created: writerId, changed: writerId });
    // Agent delete and undo by another token.
    const deletion = await w.request({ kind: 'delete', entryId: item });
    const deleted = await w.mutateRaw(deleter.token, deletion);
    expect(deleted.statusCode).toBe(200);
    expect(audit(item)).toEqual({ created: writerId, changed: deleterId });
    expect(
      (await w.appMutate(await w.request(itemEdit(item, 'x', true))))
        .statusCode,
    ).toBe(409);
    const undone = await w.mutateRaw(deleter.token, {
      operationId: randomUUID(),
      precondition: deleted.json<OnlineResult>().precondition,
      command: { kind: 'undo', deleteOperationId: deletion.operationId },
    });
    expect(undone.statusCode).toBe(200);
    expect(audit(item)).toEqual({ created: writerId, changed: deleterId });
    // App create has no token.
    const appItem = await w.appCreate('App');
    expect(audit(appItem)).toEqual({ created: null, changed: null });

    const db = f.raw();
    const receipts = db
      .prepare(
        `SELECT actor_key, token_id, command_kind, created_at, result_json
         FROM online_results WHERE token_id IS NOT NULL ORDER BY rowid`,
      )
      .all() as {
      actor_key: string;
      token_id: string;
      command_kind: string;
      created_at: string;
      result_json: string;
    }[];
    db.close();
    expect(
      receipts.map((row) => [row.actor_key, row.token_id, row.command_kind]),
    ).toEqual([
      [writerId, writerId, 'create'],
      [writerId, writerId, 'edit'],
      [deleterId, deleterId, 'delete'],
      [deleterId, deleterId, 'undo'],
    ]);
    for (const row of receipts) {
      expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      // No entry text in the audit trail.
      expect(row.result_json).not.toContain('Agent');
    }
  });

  it('updates last_used_at inside the mutation transaction', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const { token, agentToken } = await w.token(['create']);
    const body = await w.request({
      kind: 'create',
      type: 'item',
      content: { text: 'Neu', checked: false },
    });
    expect((await w.mutateRaw(token, body)).statusCode).toBe(200);
    const listed = (await owner.listTokens()).body.agentTokens.find(
      (candidate) => candidate.tokenId === agentToken.tokenId,
    );
    expect(listed?.lastUsedAt).toMatch(/:00\.000Z$/);
  });
});

describe('bearer mutations: per-token mutation limit (ADR-28 §7)', () => {
  it('allows 30 mutations per minute, then 429 with Retry-After; reads and resolve continue', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const busy = await w.token(['create']);
    const calm = await w.token(['create']);
    const start = new Date(Date.now());
    f.setNow(start);
    const create = (text: string): Command => ({
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
    for (let index = 0; index < 30; index++)
      expect(
        (await w.mutateRaw(busy.token, await w.request(create(`E${index}`))))
          .statusCode,
      ).toBe(200);
    const limited = await w.mutateRaw(
      busy.token,
      await w.request(create('Zu viel')),
    );
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.json<{ error: { code: string } }>().error.code).toBe(
      'RATE_LIMITED',
    );
    expectNoSecret(limited.body, busy.token);
    expect((await w.read()).entries).toHaveLength(30);
    // Reads and reconciliation are not mutations.
    expect((await w.state(busy.token)).statusCode).toBe(200);
    expect((await w.resolve(busy.token, randomUUID())).statusCode).toBe(200);
    // Another token has its own budget.
    expect(
      (await w.mutateRaw(calm.token, await w.request(create('Ruhig'))))
        .statusCode,
    ).toBe(200);
    f.setNow(new Date(start.getTime() + 60_001));
    expect(
      (await w.mutateRaw(busy.token, await w.request(create('Wieder'))))
        .statusCode,
    ).toBe(200);
  });

  it('counts rejected (403) attempts toward the limit', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const w = writer(f, owner);
    const item = await w.appCreate('Tee kaufen');
    const { token } = await w.token(['check']);
    f.setNow(new Date(Date.now()));
    for (let index = 0; index < 30; index++)
      expect(
        (
          await w.mutateRaw(
            token,
            await w.request(itemEdit(item, `Geraten ${index}`, true)),
          )
        ).statusCode,
      ).toBe(403);
    const before = await w.read();
    // Even the correct text is refused once the budget is spent.
    const limited = await w.mutateRaw(
      token,
      await w.request(itemEdit(item, 'Tee kaufen', true)),
    );
    expect(limited.statusCode).toBe(429);
    expect(await w.read()).toEqual(before);
  });
});

describe('creating write tokens (ADR-28 §5, §6)', () => {
  it('creates create, check and edit tokens and requires the acknowledged warning for delete', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    for (const scopes of [['create'], ['check'], ['edit'], ['check', 'edit']])
      expect(
        (await owner.createTokenRaw({ name: scopes.join(' '), scopes }))
          .statusCode,
      ).toBe(201);
    for (const extra of [{}, { deleteAcknowledged: false }]) {
      const response = await owner.createTokenRaw({
        name: 'Löscher',
        scopes: ['read', 'delete'],
        ...extra,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Delete scope requires acknowledgement.',
        },
      });
    }
    const created = await owner.createToken({
      name: 'Löscher',
      scopes: ['read', 'delete'],
      deleteAcknowledged: true,
    });
    expect(created.agentToken.scopes).toEqual(['read', 'delete']);
    // The acknowledgement is irrelevant without delete.
    expect(
      (
        await owner.createTokenRaw({
          name: 'Leser',
          scopes: ['read'],
          deleteAcknowledged: true,
        })
      ).statusCode,
    ).toBe(201);
    const reserved = await owner.createTokenRaw({
      name: 'Verwalter',
      scopes: ['create', 'streams:manage'],
    });
    expect(reserved.statusCode).toBe(400);
    expect(reserved.json()).toEqual({
      error: {
        code: 'INVALID_REQUEST',
        message: 'Scope is reserved: streams:manage',
      },
    });
    // whoami reports the stored scopes in canonical order.
    const whoami = await f.agent(created.token, '/v1/agent/whoami');
    expect(whoami.json<{ scopes: string[] }>().scopes).toEqual([
      'read',
      'delete',
    ]);
  });
});
