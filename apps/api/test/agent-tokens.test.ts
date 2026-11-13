import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  cleanups,
  expectNoSecret,
  fixture,
  origin,
  password,
  sha256,
  unknownToken,
  validator,
} from './agent-fixture.js';

const validWhoami = validator('agent.whoami');
const validStreams = validator('agent.streams');
const validEntries = validator('agent.entries');
const validSearch = validator('agent.search');

describe('agent token management (ADR-28 §6)', () => {
  it('returns the plaintext exactly once and stores only its SHA-256 hash', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const created = await owner.createToken({ name: 'Hermann' });
    expect(created.token).toMatch(/^dsl_at_[A-Za-z0-9_-]{43}$/);
    expect(created.agentToken).toMatchObject({
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      expiresAt: null,
      lastUsedAt: null,
    });
    expect(created.agentToken.tokenId).toMatch(/^tok_/);

    const { response } = await owner.listTokens();
    expect(response.headers['cache-control']).toBe('no-store');
    expectNoSecret(response.body, created.token);
    expect(response.json()).toEqual({ agentTokens: [created.agentToken] });

    const db = f.raw();
    expect(
      db
        .prepare('SELECT id, token_hash, scopes, all_streams FROM agent_tokens')
        .all(),
    ).toEqual([
      {
        id: created.agentToken.tokenId,
        token_hash: sha256(created.token),
        scopes: '["read"]',
        all_streams: 1,
      },
    ]);
    db.close();
    // Neither the database file nor its WAL contains the plaintext.
    for (const file of readdirSync(f.directory))
      expect(
        readFileSync(join(f.directory, file)).includes(
          Buffer.from(created.token.slice('dsl_at_'.length)),
        ),
      ).toBe(false);
  });

  it('requires the password again and shares the login rate limit', async () => {
    const f = fixture({ loginAttemptLimit: 3 });
    const owner = await f.account('owner'); // login = attempt 1
    const wrong = await owner.createTokenRaw({ password: 'wrong password' });
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json()).toEqual({
      error: { code: 'FORBIDDEN', message: 'Password confirmation failed.' },
    });
    const missing = await owner.createTokenRaw({ password: undefined });
    expect(missing.statusCode).toBe(400);
    expect((await owner.createTokenRaw()).statusCode).toBe(201); // attempt 3
    const limited = await owner.createTokenRaw();
    expect(limited.statusCode).toBe(429);
    expect(limited.json<{ error: { code: string } }>().error.code).toBe(
      'RATE_LIMITED',
    );
    // Same budget as the login for this account.
    const login = await f.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: { username: 'owner', password },
    });
    expect(login.statusCode).toBe(429);
    expect((await owner.listTokens()).body.agentTokens).toHaveLength(1);
  });

  it('rejects the reserved scope with a clear 400 and validates the request', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    // Phase 2: every other scope is creatable (see agent-writes.test.ts).
    for (const scopes of [
      ['streams:manage'],
      ['read', 'streams:manage'],
    ] as const) {
      const response = await owner.createTokenRaw({ scopes });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Scope is reserved: streams:manage',
        },
      });
    }
    for (const body of [
      { scopes: [] },
      { name: '' },
      { name: ' Hermann' },
      { name: 'x'.repeat(81) },
      { expiresAt: '2000-01-01T00:00:00.000Z' },
      { streamIds: [] },
    ])
      expect((await owner.createTokenRaw(body)).statusCode).toBe(400);
    expect((await owner.listTokens()).body.agentTokens).toEqual([]);
  });

  it('accepts an expiry and a selection of own live streams only', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const films = await owner.createStream('Filme');
    const gone = await owner.createStream('Weg');
    await owner.deleteStream(gone);
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const created = await owner.createToken({
      streamIds: [films],
      expiresAt,
    });
    expect(created.agentToken.streamIds).toEqual([films]);
    expect(created.agentToken.expiresAt).toBe(expiresAt);
    for (const streamIds of [
      [other.defaultId],
      [gone],
      [films, 'stream-missing'],
    ])
      expect((await owner.createTokenRaw({ streamIds })).statusCode).toBe(403);
    expect((await owner.listTokens()).body.agentTokens).toHaveLength(1);
  });

  it('caps active tokens at ten; revoked and expired tokens do not count', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const soon = new Date(Date.now() + 60_000).toISOString();
    const expiring = await owner.createToken({ expiresAt: soon });
    const tokens = [expiring];
    for (let index = 1; index < 10; index++)
      tokens.push(await owner.createToken({ name: `Agent ${index}` }));
    const eleventh = await owner.createTokenRaw({ name: 'Elf' });
    expect(eleventh.statusCode).toBe(409);
    expect(eleventh.json()).toEqual({
      error: { code: 'CONFLICT', message: 'At most 10 active agent tokens.' },
    });
    expect((await owner.revoke(tokens[1]!.agentToken.tokenId)).statusCode).toBe(
      200,
    );
    await owner.createToken({ name: 'Elf' });
    expect((await owner.createTokenRaw({ name: 'Zwölf' })).statusCode).toBe(
      409,
    );
    f.setNow(new Date(Date.now() + 120_000));
    await owner.createToken({ name: 'Zwölf' });
  });

  it('protects management with session, CSRF and Origin and never accepts a bearer token', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token, agentToken } = await owner.createToken();
    const noCsrf = await owner.createTokenRaw(
      {},
      { 'x-dream-stream-csrf': '' },
    );
    expect(noCsrf.statusCode).toBe(403);
    const foreignOrigin = await owner.createTokenRaw(
      {},
      { origin: 'https://evil.invalid' },
    );
    expect(foreignOrigin.statusCode).toBe(403);
    const anonymous = await f.app.inject({
      method: 'GET',
      url: '/v1/account/agent-tokens',
    });
    expect(anonymous.statusCode).toBe(401);
    for (const [method, url] of [
      ['GET', '/v1/account/agent-tokens'],
      ['POST', '/v1/account/agent-tokens'],
      ['DELETE', `/v1/account/agent-tokens/${agentToken.tokenId}`],
      ['POST', '/v1/account/agent-tokens/revoke-all'],
    ] as const) {
      // Bearer alone and bearer next to a valid session: both 400.
      for (const headers of [
        { authorization: `Bearer ${token}` },
        { ...owner.headers, authorization: `Bearer ${token}` },
      ]) {
        const response = await f.app.inject({
          method,
          url,
          headers,
          ...(method === 'GET' ? {} : { payload: {} }),
        });
        expect(response.statusCode).toBe(400);
        expectNoSecret(response.body, token);
      }
    }
    expect((await owner.listTokens()).body.agentTokens).toHaveLength(1);
  });

  it('revokes idempotently, only own tokens, and the next request is 401', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const { token, agentToken } = await owner.createToken();
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    expect((await other.revoke(agentToken.tokenId)).statusCode).toBe(403);
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await owner.revoke(agentToken.tokenId);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        revoked: true,
        tokenId: agentToken.tokenId,
      });
    }
    const after = await f.agent(token, '/v1/agent/whoami');
    expect(after.statusCode).toBe(401);
    expectNoSecret(after.body, token);
    expect((await owner.listTokens()).body.agentTokens).toEqual([]);
    expect((await owner.revoke('tok_missing')).statusCode).toBe(403);
  });

  it('revokes all tokens of the account at once and leaves other accounts alone', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const first = await owner.createToken({ name: 'Eins' });
    const second = await owner.createToken({ name: 'Zwei' });
    const foreign = await other.createToken({ name: 'Fremd' });
    const response = await owner.revokeAll();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ revokedCount: 2 });
    for (const { token } of [first, second])
      expect((await f.agent(token, '/v1/agent/streams')).statusCode).toBe(401);
    expect((await f.agent(foreign.token, '/v1/agent/streams')).statusCode).toBe(
      200,
    );
    expect((await owner.revokeAll()).json()).toEqual({ revokedCount: 0 });
  });

  it('keeps tokens valid after logout (ADR-28 §6 Lebensdauer)', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken();
    expect((await owner.logout()).statusCode).toBe(200);
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
  });
});

describe('bearer read API under /v1/agent/ (ADR-28 §2, §3, §7)', () => {
  it('answers whoami with rights, never the token or its hash', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const films = await owner.createStream('Filme');
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const { token, agentToken } = await owner.createToken({
      streamIds: [films],
      expiresAt,
    });
    const response = await f.agent(token, '/v1/agent/whoami');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(validWhoami(response.json())).toBe(true);
    expect(response.json()).toEqual({
      tokenId: agentToken.tokenId,
      name: 'Hermann',
      scopes: ['read'],
      streamIds: [films],
      expiresAt,
    });
    expectNoSecret(response.body, token);
  });

  it('lists, reads and searches only allowed streams; all-stream tokens include future streams', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const other = await f.account('other');
    const films = await owner.createStream('Filme');
    const garden = await owner.createStream('Garten');
    await owner.createItem(owner.defaultId, 'Milch im Standard');
    await owner.createItem(films, 'Milch im Film');
    await owner.createItem(garden, 'Milch im Garten');
    await other.createItem(other.defaultId, 'Milch beim Nachbarn');
    const selected = await owner.createToken({
      name: 'Auswahl',
      streamIds: [films],
    });
    const everything = await owner.createToken({ name: 'Alle' });

    const streams = async (token: string) => {
      const response = await f.agent(token, '/v1/agent/streams');
      expect(response.statusCode).toBe(200);
      expect(validStreams(response.json())).toBe(true);
      return response
        .json<{ streams: { streamId: string; name: string }[] }>()
        .streams.map((stream) => stream.name);
    };
    const searchStreams = async (token: string) => {
      const response = await f.agent(
        token,
        `/v1/agent/search?q=${encodeURIComponent('milch')}`,
      );
      expect(response.statusCode).toBe(200);
      expect(validSearch(response.json())).toBe(true);
      return response
        .json<{ hits: { streamName: string; text: string }[] }>()
        .hits.map((hit) => hit.text);
    };
    expect(await streams(selected.token)).toEqual(['Filme']);
    expect(await streams(everything.token)).toEqual([
      'Standardstream',
      'Filme',
      'Garten',
    ]);
    expect(await searchStreams(selected.token)).toEqual(['Milch im Film']);
    expect(await searchStreams(everything.token)).toEqual([
      'Milch im Standard',
      'Milch im Film',
      'Milch im Garten',
    ]);

    const entries = await f.agent(
      selected.token,
      `/v1/agent/streams/${films}/entries`,
    );
    expect(entries.statusCode).toBe(200);
    expect(validEntries(entries.json())).toBe(true);
    expect(entries.json()).toEqual(await owner.read(films));
    for (const streamId of [owner.defaultId, garden, other.defaultId, 'nope']) {
      const forbidden = await f.agent(
        selected.token,
        `/v1/agent/streams/${streamId}/entries`,
      );
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json()).toEqual({
        error: {
          code: 'FORBIDDEN',
          message: 'Stream access is not permitted.',
        },
      });
    }
    expect(
      (
        await f.agent(
          everything.token,
          `/v1/agent/streams/${other.defaultId}/entries`,
        )
      ).statusCode,
    ).toBe(403);

    // A later stream is visible to the all-streams token only.
    const later = await owner.createStream('Später');
    await owner.createItem(later, 'Milch später');
    expect(await streams(everything.token)).toContain('Später');
    expect(await streams(selected.token)).toEqual(['Filme']);
    expect(
      (await f.agent(everything.token, `/v1/agent/streams/${later}/entries`))
        .statusCode,
    ).toBe(200);
    // A deleted stream disappears for every token, also when selected.
    await owner.deleteStream(films);
    expect(await streams(selected.token)).toEqual([]);
    expect(await searchStreams(selected.token)).toEqual([]);
    expect(
      (await f.agent(selected.token, `/v1/agent/streams/${films}/entries`))
        .statusCode,
    ).toBe(403);
    expect(await streams(everything.token)).not.toContain('Filme');
  });

  it('omits streams deleted after creation from whoami, like the stream list', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const films = await owner.createStream('Filme');
    const garden = await owner.createStream('Garten');
    const { token } = await owner.createToken({ streamIds: [films, garden] });
    const whoami = async () => {
      const response = await f.agent(token, '/v1/agent/whoami');
      expect(response.statusCode).toBe(200);
      expect(validWhoami(response.json())).toBe(true);
      return response.json<{ streamIds: string[] | null }>().streamIds;
    };
    expect(await whoami()).toEqual([films, garden]);
    await owner.deleteStream(films);
    expect(await whoami()).toEqual([garden]);
    // A lost membership hides the stream as well.
    const db = f.raw();
    db.prepare('DELETE FROM stream_members WHERE stream_id = ?').run(garden);
    db.close();
    expect(await whoami()).toEqual([]);
    expect(
      (await f.agent(token, '/v1/agent/streams')).json<{ streams: unknown[] }>()
        .streams,
    ).toEqual([]);
  });

  it('answers 403 naming the missing scope for entries and search', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken({ scopes: ['create'] });
    for (const url of [
      `/v1/agent/streams/${owner.defaultId}/entries`,
      '/v1/agent/search?q=Milch',
    ]) {
      const response = await f.agent(token, url);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        error: { code: 'FORBIDDEN', message: 'Scope required: read' },
      });
    }
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    expect((await f.agent(token, '/v1/agent/streams')).statusCode).toBe(200);
  });

  it('answers 401 with one text for missing, malformed, unknown, expired, revoked and outdated tokens', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const expiresAt = new Date(Date.now() + 3_600_000);
    const { token } = await owner.createToken({
      expiresAt: expiresAt.toISOString(),
    });
    const unauthorized = async (headers: Record<string, string | string[]>) => {
      const response = await f.app.inject({
        method: 'GET',
        url: '/v1/agent/whoami',
        headers,
      });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication is required.',
        },
      });
      expectNoSecret(response.body, token);
    };
    await unauthorized({});
    for (const value of [
      `bearer ${token}`,
      `Bearer  ${token}`,
      `Bearer ${token} `,
      `Bearer ${token.slice(0, -1)}`,
      `Bearer ${token}x`,
      `Bearer ${token.slice('dsl_at_'.length)}`,
      `Token ${token}`,
      `Bearer ${unknownToken()}`,
    ])
      await unauthorized({ authorization: value });
    // Exactly one header: a duplicated valid header is no token either.
    await unauthorized({
      authorization: [`Bearer ${token}`, `Bearer ${token}`],
    });

    // Expiry boundary: valid until strictly before expires_at.
    f.setNow(new Date(expiresAt.getTime() - 1));
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    f.setNow(expiresAt);
    await unauthorized({ authorization: `Bearer ${token}` });
    f.setNow(null);

    // A password change (future) bumps auth_generation; set directly here.
    const second = await owner.createToken({ name: 'Zweiter' });
    expect((await f.agent(second.token, '/v1/agent/streams')).statusCode).toBe(
      200,
    );
    const db = f.raw();
    db.prepare('UPDATE users SET auth_generation = auth_generation + 1').run();
    db.close();
    await unauthorized({ authorization: `Bearer ${second.token}` });
  });

  it('rejects mixing: cookies or Origin under /v1/agent/ and Authorization elsewhere', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken();
    const invalid = { error: { code: 'INVALID_REQUEST' } };
    const session = owner.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_session='))!;
    const csrf = owner.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))!;
    for (const headers of [
      { cookie: session },
      { cookie: csrf },
      { cookie: owner.cookie },
      // Names with surrounding whitespace are the same cookies to the parser.
      { cookie: ` ${session.replace('=', ' =')}` },
      { cookie: `other=1;  ${session.replace('=', '  =')}` },
      { cookie: `\t${csrf.replace('=', '\t=')}` },
      { cookie: `other=1; ${csrf.replace('=', ' = ')}` },
      { origin },
      { origin: 'https://evil.invalid' },
    ]) {
      // With and without a valid bearer token.
      for (const withBearer of [true, false]) {
        const response = await f.app.inject({
          method: 'GET',
          url: `/v1/agent/streams/${owner.defaultId}/entries`,
          headers: {
            ...headers,
            ...(withBearer ? { authorization: `Bearer ${token}` } : {}),
          },
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject(invalid);
        expectNoSecret(response.body, token);
      }
    }
    // A cookie session cannot read agent routes, a token cannot read app routes.
    for (const url of [
      '/v1/streams',
      `/v1/streams/${owner.defaultId}/entries`,
      '/v1/search?q=Milch',
      '/v1/auth/session',
    ]) {
      for (const headers of [
        { authorization: `Bearer ${token}` },
        { cookie: owner.cookie, authorization: `Bearer ${token}` },
      ]) {
        const response = await f.app.inject({ method: 'GET', url, headers });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject(invalid);
      }
    }
    // The prefix needs its slash: /v1/agent-tokens is not an agent route.
    const lookalike = await f.app.inject({
      method: 'GET',
      url: '/v1/agent-tokens',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(lookalike.statusCode).toBe(400);
  });

  it('limits each token to 120 requests per minute after verification only', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const busy = await owner.createToken({ name: 'Busy' });
    const calm = await owner.createToken({ name: 'Calm' });
    const start = new Date('2030-01-01T10:00:00.000Z');
    f.setNow(start);
    // Failed attempts are not limited and never block a valid token.
    for (let index = 0; index < 150; index++)
      expect(
        (await f.agent(unknownToken(), '/v1/agent/whoami')).statusCode,
      ).toBe(401);
    for (let index = 0; index < 120; index++)
      expect((await f.agent(busy.token, '/v1/agent/whoami')).statusCode).toBe(
        200,
      );
    const limited = await f.agent(busy.token, '/v1/agent/whoami');
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.json<{ error: { code: string } }>().error.code).toBe(
      'RATE_LIMITED',
    );
    expectNoSecret(limited.body, busy.token);
    expect((await f.agent(calm.token, '/v1/agent/whoami')).statusCode).toBe(
      200,
    );
    f.setNow(new Date(start.getTime() + 30_000));
    expect(
      (await f.agent(busy.token, '/v1/agent/whoami')).headers['retry-after'],
    ).toBe('30');
    f.setNow(new Date(start.getTime() + 60_001));
    expect((await f.agent(busy.token, '/v1/agent/whoami')).statusCode).toBe(
      200,
    );
  });

  it('writes last_used_at at most once per minute, minute precision', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token, agentToken } = await owner.createToken();
    const lastUsed = async () =>
      (await owner.listTokens()).body.agentTokens.find(
        (candidate) => candidate.tokenId === agentToken.tokenId,
      )!.lastUsedAt;
    // Minute-aligned base near the real time (the session must stay valid).
    const base = Math.floor(Date.now() / 60_000) * 60_000 + 5 * 60_000;
    const at = (offset: number) => new Date(base + offset).toISOString();
    f.setNow(new Date(base + 42_123));
    expect((await f.agent(token, '/v1/agent/streams')).statusCode).toBe(200);
    expect(await lastUsed()).toBe(at(0));
    // A sentinel inside the same minute survives: no write within the minute
    // (an unconditional write would reset it to the full minute).
    const db = f.raw();
    db.prepare('UPDATE agent_tokens SET last_used_at = ?').run(at(30_000));
    db.close();
    f.setNow(new Date(base + 59_999));
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    expect(await lastUsed()).toBe(at(30_000));
    f.setNow(new Date(base + 60_000));
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    expect(await lastUsed()).toBe(at(60_000));
  });

  it('takes no write lock for a read when last_used_at is already in the current minute', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken();
    const base = Math.floor(Date.now() / 60_000) * 60_000 + 5 * 60_000;
    f.setNow(new Date(base + 1_000));
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    // Spy on every write-path step of the best-effort touch.
    const pragma = vi.spyOn(Database.prototype, 'pragma');
    const prepare = vi.spyOn(Database.prototype, 'prepare');
    cleanups.push(() => {
      pragma.mockRestore();
      prepare.mockRestore();
    });
    f.setNow(new Date(base + 59_000));
    for (const url of [
      '/v1/agent/whoami',
      '/v1/agent/streams',
      `/v1/agent/streams/${owner.defaultId}/entries`,
      '/v1/agent/search?q=Milch',
    ])
      expect((await f.agent(token, url)).statusCode).toBe(200);
    const statements = prepare.mock.calls.map(([sql]) => String(sql));
    expect(statements.filter((sql) => /SET last_used_at/.test(sql))).toEqual(
      [],
    );
    expect(
      pragma.mock.calls.filter(([sql]) => String(sql).includes('busy_timeout')),
    ).toEqual([]);
    // The next minute writes again.
    f.setNow(new Date(base + 60_000));
    expect((await f.agent(token, '/v1/agent/whoami')).statusCode).toBe(200);
    expect(
      prepare.mock.calls.filter(([sql]) =>
        String(sql).includes('SET last_used_at'),
      ),
    ).toHaveLength(1);
  });

  it('serves reads while another connection holds the write lock and skips last_used_at', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken();
    const locker = f.raw();
    locker.exec('BEGIN IMMEDIATE');
    try {
      const started = Date.now();
      const response = await f.agent(token, '/v1/agent/streams');
      expect(response.statusCode).toBe(200);
      // No busy wait: far below better-sqlite3's 5 s default timeout.
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      locker.exec('ROLLBACK');
      locker.close();
    }
    expect(
      (await owner.listTokens()).body.agentTokens[0]!.lastUsedAt,
    ).toBeNull();
    expect((await f.agent(token, '/v1/agent/streams')).statusCode).toBe(200);
    expect(
      (await owner.listTokens()).body.agentTokens[0]!.lastUsedAt,
    ).not.toBeNull();
  });

  it('rejects an invalid search query with 400', async () => {
    const f = fixture();
    const owner = await f.account('owner');
    const { token } = await owner.createToken();
    for (const url of [
      '/v1/agent/search',
      '/v1/agent/search?q=',
      '/v1/agent/search?q=%20Milch',
      '/v1/agent/search?q=a&q=b',
    ]) {
      const response = await f.agent(token, url);
      expect(response.statusCode).toBe(400);
      expectNoSecret(response.body, token);
    }
  });
});
