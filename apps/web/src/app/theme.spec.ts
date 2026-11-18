import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initializeTheme,
  readStoredTheme,
  THEME_STORAGE_KEY,
  ThemeController,
} from './theme';
import { applyAccent, ACCENT_COLORS } from './accent';
import { DARK_THEME_COLOR } from './browser-theme';

function systemMedia(initial = false) {
  const media = new EventTarget();
  let matches = initial;
  Object.defineProperty(media, 'matches', { get: () => matches });
  vi.stubGlobal('matchMedia', () => media);
  return {
    change(dark: boolean) {
      matches = dark;
      media.dispatchEvent(new Event('change'));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of [
    'data-theme',
    'data-theme-preference',
    'data-accent',
    'data-accent-theme-color',
    'style',
  ])
    document.documentElement.removeAttribute(key);
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.remove());
  window.localStorage.clear();
});

it('follows live system changes without a preference', () => {
  const media = systemMedia();
  const controller = new ThemeController(document, null);
  expect(document.documentElement.dataset['theme']).toBe('light');
  media.change(true);
  expect(document.documentElement.dataset['theme']).toBe('dark');
  controller.destroy();
});

it('initializes before bootstrap with stored priority, also without matchMedia', () => {
  systemMedia(true);
  expect(
    initializeTheme(document, {
      getItem: () => 'light',
      setItem: () => undefined,
    }),
  ).toBe('light');
  expect(document.documentElement.dataset['theme']).toBe('light');
  expect(document.documentElement.dataset['themePreference']).toBe('light');
  vi.stubGlobal('matchMedia', undefined);
  initializeTheme(document, null);
  expect(document.documentElement.dataset['theme']).toBe('light');
});

it('coordinates browser chrome with accents in either update order without duplicate media metas', () => {
  systemMedia(true);
  for (const media of [
    '(prefers-color-scheme: light)',
    '(prefers-color-scheme: dark)',
  ]) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.media = media;
    document.head.append(meta);
  }
  initializeTheme(document, null);
  applyAccent(document, ACCENT_COLORS[4]!);
  const metas = document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  expect(metas).toHaveLength(1);
  expect(metas[0]!.content).toBe(DARK_THEME_COLOR);
  expect(metas[0]!.hasAttribute('media')).toBe(false);
  initializeTheme(document, {
    getItem: () => 'light',
    setItem: () => undefined,
  });
  expect(metas[0]!.content).toBe(ACCENT_COLORS[4]!.themeColor);
});

for (const raw of [null, '', 'DARK', 'dark ', '{}', '0', 'system']) {
  it(`safely falls back to System for ${JSON.stringify(raw)}`, () => {
    expect(
      readStoredTheme({ getItem: () => raw, setItem: () => undefined }),
    ).toBe('system');
  });
}

it('handles unavailable and throwing reads, including the localStorage getter', () => {
  systemMedia(true);
  expect(
    readStoredTheme({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
    }),
  ).toBe('system');
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new Error('denied');
  });
  expect(() => initializeTheme(document)).not.toThrow();
  expect(document.documentElement.dataset['theme']).toBe('dark');
  vi.restoreAllMocks();
});

it('manual override wins, persists, and System immediately follows the current OS', () => {
  const media = systemMedia(true);
  const storage = { getItem: () => null, setItem: vi.fn() };
  const controller = new ThemeController(document, storage);
  controller.select('light');
  expect(document.documentElement.dataset['theme']).toBe('light');
  expect(storage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'light');
  media.change(false);
  media.change(true);
  expect(document.documentElement.dataset['theme']).toBe('light');
  controller.select('system');
  expect(document.documentElement.dataset['theme']).toBe('dark');
  controller.destroy();
});

it('syncs the exact key and storage clear, ignores sessionStorage, and tears down both listeners', () => {
  const media = systemMedia();
  const controller = new ThemeController(document, window.localStorage);
  const fire = (
    key: string | null,
    newValue: string | null,
    storageArea = window.localStorage,
  ) =>
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue, storageArea }),
    );
  fire('other', 'dark');
  expect(document.documentElement.dataset['theme']).toBe('light');
  fire(THEME_STORAGE_KEY, 'dark', window.sessionStorage);
  expect(document.documentElement.dataset['theme']).toBe('light');
  fire(THEME_STORAGE_KEY, 'dark');
  expect(document.documentElement.dataset['theme']).toBe('dark');
  fire(THEME_STORAGE_KEY, 'garbage');
  expect(controller.preference).toBe('system');
  expect(document.documentElement.dataset['theme']).toBe('light');
  fire(THEME_STORAGE_KEY, 'dark');
  fire(null, null);
  expect(document.documentElement.dataset['theme']).toBe('light');
  controller.destroy();
  fire(THEME_STORAGE_KEY, 'dark');
  media.change(true);
  expect(document.documentElement.dataset['theme']).toBe('light');
});

it('falls back to System when writes throw instead of interrupting the app', () => {
  systemMedia(true);
  const controller = new ThemeController(document, {
    getItem: () => 'light',
    setItem: () => {
      throw new Error('quota');
    },
  });
  controller.select('light');
  expect(controller.preference).toBe('system');
  expect(document.documentElement.dataset['theme']).toBe('dark');
  controller.destroy();
});

describe('device theme preference (#164)', () => {
  it('reads an explicit dark preference from its versioned key', () => {
    const keys: string[] = [];
    expect(
      readStoredTheme({
        getItem: (key) => {
          keys.push(key);
          return 'dark';
        },
        setItem: () => undefined,
      }),
    ).toBe('dark');
    expect(keys).toEqual([THEME_STORAGE_KEY]);
    expect(THEME_STORAGE_KEY).toBe('dsl.theme.v1');
  });
});
