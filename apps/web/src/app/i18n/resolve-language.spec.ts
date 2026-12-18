import { describe, expect, it } from 'vitest';
import { resolveLanguage } from './resolve-language';

/** #352 (ADR-39 §1): account beats device beats browser beats fallback. */
describe('resolveLanguage', () => {
  it('uses the account language when set', () => {
    expect(
      resolveLanguage({ account: 'de', device: 'en', browser: ['en-US'] }),
    ).toBe('de');
  });

  it('falls back to the device language without an account choice', () => {
    expect(
      resolveLanguage({ account: null, device: 'en', browser: ['de-DE'] }),
    ).toBe('en');
  });

  it('falls back to the browser language, matched by primary subtag', () => {
    expect(
      resolveLanguage({ account: null, device: null, browser: ['de-AT'] }),
    ).toBe('de');
    expect(
      resolveLanguage({
        account: null,
        device: null,
        browser: ['fr-FR', 'en-US'],
      }),
    ).toBe('en');
  });

  it('falls back to English when nothing matches (fr-FR)', () => {
    expect(
      resolveLanguage({ account: null, device: null, browser: ['fr-FR'] }),
    ).toBe('en');
    expect(resolveLanguage({ account: null, device: null, browser: [] })).toBe(
      'en',
    );
  });
});
