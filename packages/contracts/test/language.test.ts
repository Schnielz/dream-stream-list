import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  isLanguage,
  pickLanguage,
} from '@dream-stream/contracts';

/** #352 / ADR-39 §1: supported languages and browser-candidate matching. */

describe('language model', () => {
  it('lists the supported languages and the fallback', () => {
    expect(SUPPORTED_LANGUAGES).toEqual(['de', 'en']);
    expect(DEFAULT_LANGUAGE).toBe('en');
  });

  it('recognises supported languages, rejects everything else', () => {
    expect(isLanguage('de')).toBe(true);
    expect(isLanguage('en')).toBe(true);
    expect(isLanguage('fr')).toBe(false);
    expect(isLanguage(null)).toBe(false);
    expect(isLanguage(undefined)).toBe(false);
    expect(isLanguage(42)).toBe(false);
  });
});

describe('pickLanguage (ADR-39 §1)', () => {
  it('matches the primary subtag, case-insensitive', () => {
    expect(pickLanguage(['de-AT'])).toBe('de');
    expect(pickLanguage(['EN_us'])).toBe('en');
    expect(pickLanguage(['de-DE', 'en-GB'])).toBe('de');
  });

  it('returns null when no candidate is supported', () => {
    expect(pickLanguage(['fr'])).toBeNull();
    expect(pickLanguage(['fr-FR', 'it-IT'])).toBeNull();
    expect(pickLanguage([])).toBeNull();
  });

  it('picks the first supported candidate, skipping unsupported ones first', () => {
    expect(pickLanguage(['fr-FR', 'en-US'])).toBe('en');
    expect(pickLanguage(['fr-FR', 'de-AT', 'en-US'])).toBe('de');
  });
});
