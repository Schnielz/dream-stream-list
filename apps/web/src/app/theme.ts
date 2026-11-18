import { browserStorage, type AccentStorage } from './accent';
import { isStorageArea } from './safe-storage';
import { updateBrowserTheme } from './browser-theme';

export const THEME_STORAGE_KEY = 'dsl.theme.v1';
export type ThemePreference = 'system' | 'light' | 'dark';
export type ThemeMode = 'light' | 'dark';

export function parseTheme(value: string | null | undefined): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readStoredTheme(
  storage: AccentStorage | null,
): ThemePreference {
  try {
    return parseTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function effectiveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ThemeMode {
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
}

export function applyTheme(
  doc: Document,
  preference: ThemePreference,
  systemDark: boolean,
): void {
  doc.documentElement.dataset['theme'] = effectiveTheme(preference, systemDark);
  doc.documentElement.dataset['themePreference'] = preference;
  updateBrowserTheme(doc);
}

/** Before Angular bootstrap; no listeners or inline-script CSP exception. */
export function initializeTheme(
  doc: Document,
  storage = browserStorage(),
): ThemePreference {
  const preference = readStoredTheme(storage);
  applyTheme(
    doc,
    preference,
    doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)').matches ??
      false,
  );
  return preference;
}

/** Device-only preference and its two external event sources; Angular owns teardown. */
export class ThemeController {
  private value: ThemePreference;
  private readonly media: MediaQueryList | undefined;
  private readonly view: Window | null;
  private destroyed = false;

  get preference(): ThemePreference {
    return this.value;
  }

  constructor(
    private readonly doc: Document,
    private readonly storage: AccentStorage | null = browserStorage(),
    private readonly changed: (
      preference: ThemePreference,
      mode: ThemeMode,
    ) => void = () => undefined,
  ) {
    this.value = readStoredTheme(storage);
    this.view = doc.defaultView;
    this.media = this.view?.matchMedia?.('(prefers-color-scheme: dark)');
    this.media?.addEventListener('change', this.refresh);
    this.view?.addEventListener('storage', this.onStorage);
    this.refresh();
  }

  private readonly refresh = (): void => {
    applyTheme(this.doc, this.value, this.media?.matches ?? false);
    this.changed(
      this.value,
      effectiveTheme(this.value, this.media?.matches ?? false),
    );
  };

  private readonly onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    if (event.storageArea && !isStorageArea(event.storageArea, this.storage))
      return;
    this.value = parseTheme(event.key === null ? null : event.newValue);
    this.refresh();
  };

  select(preference: ThemePreference): void {
    if (this.destroyed) return;
    try {
      if (!this.storage) throw new Error('Storage unavailable');
      if (this.storage.setItem(THEME_STORAGE_KEY, preference) === false)
        throw new Error('Storage refused');
      this.value = preference;
    } catch {
      // Refused persistence is a safe System fallback, never an app error.
      this.value = 'system';
    }
    this.refresh();
  }

  destroy(): void {
    this.destroyed = true;
    this.media?.removeEventListener('change', this.refresh);
    this.view?.removeEventListener('storage', this.onStorage);
  }
}
