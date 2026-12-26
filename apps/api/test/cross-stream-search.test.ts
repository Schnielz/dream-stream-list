import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Ajv } from 'ajv';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACT_LIMITS,
  routeContracts,
  type SearchResponse,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { collectSearchHits } from '../src/search.js';
import { openStorage } from '../src/storage/index.js';

const origin = 'https://dream-stream.invalid';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const searchRoute = routeContracts.find(
  (route) => route.id === 'search.entries',
)!;
const validateResponse = new Ajv({ strict: true }).compile(
  searchRoute.responseSchema,
);

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-search-'));
  const path = join(directory, 'data.sqlite');
  // Session validation clock; null means the real time.
  let now: Date | null = null;
  const app = buildApp({
    storage: openStorage({ databasePath: path }),
    sessionClock: { now: () => now ?? new Date() },
  });
  cleanups.push(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const login = async (username: string) => {
    const payload = { username, password: 'fixture password' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin },
          payload,
        })
      ).statusCode,
    ).toBe(201);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload,
    });
    expect(response.statusCode).toBe(200);
    const cookie = response.cookies
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
    const csrf = response.cookies.find(
      (c) => c.name === 'dream_stream_csrf',
    )!.value;
    const headers = { origin, cookie, 'x-dream-stream-csrf': csrf };
    const { defaultStreamId: defaultId, sessionExpiresAt } = response.json<{
      defaultStreamId: string;
      sessionExpiresAt: string;
    }>();
    const read = async (streamId: string) =>
      (
        await app.inject({
          method: 'GET',
          url: `/v1/streams/${streamId}/entries`,
          headers,
        })
      ).json<StreamEntriesResponse>();
    const mutate = async (
      streamId: string,
      command: Record<string, unknown>,
    ) => {
      const response = await app.inject({
        method: 'POST',
        url: `/v1/streams/${streamId}/mutations`,
        headers,
        payload: {
          operationId: randomUUID(),
          precondition: (await read(streamId)).precondition,
          command,
        },
      });
      expect(response.statusCode).toBe(200);
    };
    const createItem = async (
      streamId: string,
      text: string,
      checked = false,
    ) =>
      mutate(streamId, {
        kind: 'create',
        type: 'item',
        content: { text, checked },
      });
    const createHeading = async (streamId: string, text: string) =>
      mutate(streamId, { kind: 'create', type: 'heading', content: { text } });
    const createStream = async (name: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/streams',
        headers,
        payload: { name },
      });
      expect(response.statusCode).toBe(201);
      return response.json<{ stream: { streamId: string } }>().stream.streamId;
    };
    const search = (q: string) =>
      app.inject({
        method: 'GET',
        url: `/v1/search?q=${encodeURIComponent(q)}`,
        headers: { cookie },
      });
    return {
      headers,
      defaultId,
      sessionExpiresAt,
      read,
      mutate,
      createItem,
      createHeading,
      createStream,
      search,
    };
  };
  const setNow = (value: Date | null) => {
    now = value;
  };
  return { app, path, login, setNow };
}

function hitsOf(
  response: Awaited<ReturnType<ReturnType<typeof fixture>['app']['inject']>>,
): SearchResponse {
  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  const body = response.json<SearchResponse>();
  expect(validateResponse(body)).toBe(true);
  return body;
}

describe('collectSearchHits and markdown (#386)', () => {
  const streams = [{ streamId: 's', name: 'S', order: ['e'] }];
  const text = '**Voll**milch [Rezept](https://x.example/geheim)';
  const entries = [
    {
      entryId: 'e',
      streamId: 's',
      type: 'item' as const,
      text,
      checked: false,
    },
  ];

  it('matches the visible text and returns the stored text', () => {
    expect(
      collectSearchHits(streams, entries, 'vollmilch rezept').hits,
    ).toEqual([expect.objectContaining({ entryId: 'e', text })]);
    for (const hidden of ['**', 'geheim', ']('])
      expect(collectSearchHits(streams, entries, hidden).hits).toEqual([]);
  });
});

describe('GET /v1/search (cross-stream content search, #179 / ADR-27)', () => {
  it('finds live items and headings across own streams in stream and entry order', async () => {
    const { login } = fixture();
    const a = await login('SearchOwner');
    await a.createItem(a.defaultId, 'Milch kaufen');
    await a.createHeading(a.defaultId, 'Wochenende');
    await a.createItem(a.defaultId, 'Erledigte Milch', true);
    const garden = await a.createStream('Garten');
    await a.createItem(garden, 'Kein Treffer');
    await a.createItem(garden, 'Hafermilch säen?');
    await a.createHeading(garden, 'MILCHSTRASSE');

    const body = hitsOf(await a.search('milch'));
    expect(body.truncated).toBe(false);
    expect(
      body.hits.map((hit) => [hit.streamName, hit.type, hit.checked, hit.text]),
    ).toEqual([
      ['Standardstream', 'item', false, 'Milch kaufen'],
      ['Standardstream', 'item', true, 'Erledigte Milch'],
      ['Garten', 'item', false, 'Hafermilch säen?'],
      ['Garten', 'heading', null, 'MILCHSTRASSE'],
    ]);
    expect(body.hits.every((hit) => hit.entryId.length > 0)).toBe(true);
    expect(body.hits.slice(0, 2).every((h) => h.streamId === a.defaultId)).toBe(
      true,
    );
  });

  it('follows the manual entry order of the stream, not creation time', async () => {
    const { login } = fixture();
    const a = await login('SearchOrder');
    await a.createItem(a.defaultId, 'Treffer eins');
    await a.createItem(a.defaultId, 'Treffer zwei');
    const order = (await a.read(a.defaultId)).order;
    await a.mutate(a.defaultId, {
      kind: 'reorder',
      order: [...order].reverse(),
    });
    const body = hitsOf(await a.search('treffer'));
    expect(body.hits.map((hit) => hit.text)).toEqual([
      'Treffer zwei',
      'Treffer eins',
    ]);
  });

  it('ignores case for umlauts with the German locale', async () => {
    const { login } = fixture();
    const a = await login('SearchUmlaut');
    await a.createItem(a.defaultId, 'ÄPFEL und Öl');
    await a.createItem(a.defaultId, 'grüne Äpfel');
    await a.createItem(a.defaultId, 'Apfel ohne Umlaut');
    expect(hitsOf(await a.search('äpfel')).hits.map((hit) => hit.text)).toEqual(
      ['ÄPFEL und Öl', 'grüne Äpfel'],
    );
    expect(hitsOf(await a.search('ÖL')).hits.map((hit) => hit.text)).toEqual([
      'ÄPFEL und Öl',
    ]);
  });

  it('never shows another account’s streams or entries', async () => {
    const { login } = fixture();
    const a = await login('SearchAccountA');
    const b = await login('SearchAccountB');
    await a.createItem(a.defaultId, 'Geheimnis von A');
    const shared = await a.createStream('Nur A');
    await a.createItem(shared, 'Noch ein Geheimnis');
    await b.createItem(b.defaultId, 'Eintrag von B');

    expect(hitsOf(await b.search('geheimnis')).hits).toEqual([]);
    expect(
      hitsOf(await b.search('eintrag')).hits.map((hit) => hit.text),
    ).toEqual(['Eintrag von B']);
    expect(
      hitsOf(await a.search('geheimnis')).hits.map((hit) => hit.text),
    ).toEqual(['Geheimnis von A', 'Noch ein Geheimnis']);
  });

  it('excludes deleted entries and deleted streams', async () => {
    const { app, login } = fixture();
    const a = await login('SearchDeleted');
    await a.createItem(a.defaultId, 'Suchwort bleibt');
    await a.createItem(a.defaultId, 'Suchwort gelöscht');
    const removed = (await a.read(a.defaultId)).entries.find(
      (entry) => entry.content.text === 'Suchwort gelöscht',
    )!;
    await a.mutate(a.defaultId, { kind: 'delete', entryId: removed.entryId });
    const gone = await a.createStream('Wird gelöscht');
    await a.createItem(gone, 'Suchwort im gelöschten Stream');
    const deletion = await app.inject({
      method: 'DELETE',
      url: `/v1/streams/${gone}`,
      headers: a.headers,
      payload: { precondition: (await a.read(gone)).precondition },
    });
    expect(deletion.statusCode).toBe(200);

    expect(
      hitsOf(await a.search('suchwort')).hits.map((hit) => hit.text),
    ).toEqual(['Suchwort bleibt']);
  });

  it('treats markup and SQL-like characters as literal text', async () => {
    const { login } = fixture();
    const a = await login('SearchLiteral');
    await a.createItem(a.defaultId, '<img src=x onerror=alert(1)> Bild');
    await a.createItem(a.defaultId, '100% sicher');
    await a.createItem(a.defaultId, "O'Brien kommt");
    await a.createItem(a.defaultId, 'a_b und axb');
    await a.createItem(a.defaultId, 'Nichts Besonderes');

    expect(
      hitsOf(await a.search('<img src=x onerror')).hits.map((hit) => hit.text),
    ).toEqual(['<img src=x onerror=alert(1)> Bild']);
    expect(hitsOf(await a.search('%')).hits.map((hit) => hit.text)).toEqual([
      '100% sicher',
    ]);
    expect(hitsOf(await a.search("'")).hits.map((hit) => hit.text)).toEqual([
      "O'Brien kommt",
    ]);
    expect(hitsOf(await a.search('a_b')).hits.map((hit) => hit.text)).toEqual([
      'a_b und axb',
    ]);
    expect(
      hitsOf(await a.search("' OR '1'='1")).hits.map((hit) => hit.text),
    ).toEqual([]);
  });

  it('caps the result at 50 hits and reports truncation', async () => {
    const { path, login } = fixture();
    const a = await login('SearchCap');
    const max = CONTRACT_LIMITS.search.maxHits;
    // Synthetic rows straight into the test database keep this test fast;
    // the order JSON is updated in the same transaction like a real write.
    const db = new Database(path);
    try {
      db.transaction(() => {
        const ids: string[] = [];
        for (let i = 0; i < max + 1; i++) {
          const id = `cap-${String(i).padStart(3, '0')}`;
          ids.push(id);
          db.prepare(
            `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed)
             SELECT ?, ?, 'item', '2030-01-01', creator_user_id, ?, 0 FROM streams WHERE id = ?`,
          ).run(id, a.defaultId, `Treffer ${i}`, a.defaultId);
        }
        db.prepare(
          'UPDATE streams SET active_order_json = ?, revision = revision + 1 WHERE id = ?',
        ).run(JSON.stringify(ids), a.defaultId);
      })();
    } finally {
      db.close();
    }
    const full = hitsOf(await a.search('treffer'));
    expect(full.hits).toHaveLength(max);
    expect(full.truncated).toBe(true);
    expect(full.hits[0]!.text).toBe('Treffer 0');
    expect(full.hits[max - 1]!.text).toBe(`Treffer ${max - 1}`);
    const exact = hitsOf(await a.search('treffer 4'));
    expect(exact.truncated).toBe(false);
    expect(exact.hits.map((hit) => hit.text)).toEqual([
      'Treffer 4',
      ...Array.from({ length: 10 }, (_, i) => `Treffer ${40 + i}`),
    ]);
  });

  it('rejects requests without a valid session with 401', async () => {
    const { app, login } = fixture();
    const a = await login('SearchAnon');
    await a.createItem(a.defaultId, 'privat');
    const anonymous = await app.inject({
      method: 'GET',
      url: '/v1/search?q=privat',
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required.',
      },
    });
    expect(anonymous.headers['cache-control']).toBe('no-store');
    const forged = await app.inject({
      method: 'GET',
      url: '/v1/search?q=privat',
      headers: { cookie: 'dream_stream_session=forged' },
    });
    expect(forged.statusCode).toBe(401);
    const loggedOut = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: a.headers,
      payload: {},
    });
    expect(loggedOut.statusCode).toBe(200);
    expect((await a.search('privat')).statusCode).toBe(401);
  });

  it('rejects an expired session with 401 without revealing hits', async () => {
    const { login, setNow } = fixture();
    const a = await login('SearchExpired');
    await a.createItem(a.defaultId, 'privat abgelaufen');
    const expiresAt = Date.parse(a.sessionExpiresAt);
    setNow(new Date(expiresAt - 1));
    expect(hitsOf(await a.search('privat')).hits).toHaveLength(1);
    for (const at of [expiresAt, expiresAt + 1]) {
      setNow(new Date(at));
      const expired = await a.search('privat');
      expect(expired.statusCode).toBe(401);
      expect(expired.headers['cache-control']).toBe('no-store');
      expect(expired.body).not.toContain('privat abgelaufen');
      expect(expired.json()).toEqual({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication is required.',
        },
      });
    }
  });

  it('rejects a session of an outdated authentication generation with 401', async () => {
    const { login, path } = fixture();
    const a = await login('SearchGeneration');
    await a.createItem(a.defaultId, 'privat generation');
    expect(hitsOf(await a.search('privat')).hits).toHaveLength(1);
    const db = new Database(path);
    try {
      db.prepare(
        'UPDATE users SET auth_generation = auth_generation + 1 WHERE username_normalized = ?',
      ).run('searchgeneration');
    } finally {
      db.close();
    }
    const outdated = await a.search('privat');
    expect(outdated.statusCode).toBe(401);
    expect(outdated.headers['cache-control']).toBe('no-store');
    expect(outdated.body).not.toContain('privat generation');
  });

  it('rejects empty, blank, untrimmed, repeated and oversized queries with 400', async () => {
    const { app, login } = fixture();
    const a = await login('SearchInvalid');
    const max = CONTRACT_LIMITS.search.queryMaxLength;
    for (const url of [
      '/v1/search',
      '/v1/search?q=',
      `/v1/search?q=${encodeURIComponent('   ')}`,
      `/v1/search?q=${encodeURIComponent(' milch')}`,
      `/v1/search?q=${encodeURIComponent('x'.repeat(max + 1))}`,
      '/v1/search?q=a&q=b',
      '/v1/search?q=a&streamId=x',
    ]) {
      const response = await app.inject({
        method: 'GET',
        url,
        headers: a.headers,
      });
      expect(response.statusCode, url).toBe(400);
      expect(response.json()).toEqual({
        error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
      });
    }
    expect(hitsOf(await a.search('x'.repeat(max))).hits).toEqual([]);
  });
});
