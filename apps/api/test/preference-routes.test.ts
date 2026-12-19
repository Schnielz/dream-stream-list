import { describe, expect, it } from 'vitest';
import type { PreferencesResponse } from '@dream-stream/contracts';
import { fixture, validator } from './agent-fixture.js';

const validResponse = validator('preferences.get');

/**
 * #352 (ADR-39 §3): the account's own language preference. Cookie-session
 * route, real temporary SQLite via `Fastify.inject`.
 */
function preferenceFixture(
  options: Partial<Parameters<typeof fixture>[0]> = {},
) {
  const f = fixture(options);
  const member = async (username: string) => {
    const account = await f.account(username);
    const { headers, cookie } = account;
    const get = async () => {
      const response = await f.app.inject({
        method: 'GET',
        url: '/v1/preferences',
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json<PreferencesResponse>();
      expect(validResponse(body)).toBe(true);
      return body;
    };
    const put = (
      language: unknown,
      extraHeaders: Record<string, string> = {},
    ) =>
      f.app.inject({
        method: 'PUT',
        url: '/v1/preferences',
        headers: { ...headers, ...extraHeaders },
        payload: { language },
      });
    return { ...account, username, get, put };
  };
  return { ...f, member };
}

describe('ADR-39 account language preference', () => {
  it('starts with null for a fresh account', async () => {
    const f = preferenceFixture();
    const nils = await f.member('nils');
    expect(await nils.get()).toEqual({ language: null });
  });

  it('PUT then GET round-trips, and PUT is idempotent', async () => {
    const f = preferenceFixture();
    const nils = await f.member('nils');
    const put = await nils.put('en');
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<PreferencesResponse>()).toEqual({ language: 'en' });
    expect(await nils.get()).toEqual({ language: 'en' });

    const again = await nils.put('en');
    expect(again.statusCode).toBe(200);
    expect(again.json<PreferencesResponse>()).toEqual({ language: 'en' });

    const changed = await nils.put('de');
    expect(changed.statusCode).toBe(200);
    expect(await nils.get()).toEqual({ language: 'de' });
  });

  it('rejects an unsupported language with 400', async () => {
    const f = preferenceFixture();
    const nils = await f.member('nils');
    const bad = await nils.put('fr');
    expect(bad.statusCode, bad.body).toBe(400);
    expect(await nils.get()).toEqual({ language: null });
  });

  it('requires authentication and the session CSRF token', async () => {
    const f = preferenceFixture();
    const unauthenticated = await f.app.inject({
      method: 'GET',
      url: '/v1/preferences',
    });
    expect(unauthenticated.statusCode).toBe(401);

    const nils = await f.member('nils');
    const withoutCsrf = await f.app.inject({
      method: 'PUT',
      url: '/v1/preferences',
      headers: { origin: nils.headers.origin, cookie: nils.cookie },
      payload: { language: 'en' },
    });
    expect(withoutCsrf.statusCode).toBe(403);
  });

  it('separates accounts: B never sees or changes A preference', async () => {
    const f = preferenceFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    await anna.put('en');
    expect(await ben.get()).toEqual({ language: null });
    await ben.put('de');
    expect(await anna.get()).toEqual({ language: 'en' });
  });

  it('cannot be reached with an agent bearer token', async () => {
    const f = preferenceFixture();
    const nils = await f.member('nils');
    await nils.put('en');
    const { token } = await nils.createToken();
    // Non-agent routes reject any Authorization header outright (ADR-28 §2).
    const response = await f.agent(token, '/v1/preferences');
    expect(response.statusCode).toBe(400);
    const withoutAuth = await f.app.inject({
      method: 'GET',
      url: '/v1/preferences',
    });
    expect(withoutAuth.statusCode).toBe(401);
  });
});
