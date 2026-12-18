import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemePicker, ThemeState } from './theme-picker';
import { THEME_STORAGE_KEY } from './theme';
import { I18n } from './i18n/i18n';

const cleanup = () => {
  TestBed.resetTestingModule();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-preference');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
};
afterEach(cleanup);

it('renders a labelled native group with the stored active value and applies selection', async () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  TestBed.inject(I18n).setLanguage('de');
  const fixture = TestBed.createComponent(ThemePicker);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('legend')?.textContent).toBe('Darstellung');
  const radios = [
    ...root.querySelectorAll<HTMLInputElement>('input[type=radio]'),
  ];
  expect(
    radios.map((radio) => radio.parentElement?.textContent?.trim()),
  ).toEqual(['System', 'Hell', 'Dunkel']);
  expect(radios.map((radio) => radio.checked)).toEqual([false, false, true]);
  radios[1]!.click();
  await fixture.whenStable();
  expect(TestBed.inject(ThemeState).current()).toBe('light');
  expect(document.documentElement.dataset['theme']).toBe('light');
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: THEME_STORAGE_KEY,
      newValue: 'dark',
      storageArea: window.localStorage,
    }),
  );
  await fixture.whenStable();
  expect(radios[2]!.checked).toBe(true);
});

for (const initial of ['system', 'light', 'dark'] as const) {
  it(`reconciles the native group after a rejected write from ${initial} and accepts the next selection`, async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, initial);
    vi.stubGlobal('matchMedia', () =>
      Object.assign(new EventTarget(), { matches: true }),
    );
    const fixture = TestBed.createComponent(ThemePicker);
    await fixture.whenStable();
    const radios = [
      ...(
        fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLInputElement>('input[type=radio]'),
    ];
    const state = TestBed.inject(ThemeState);
    expect(radios.map((radio) => radio.checked)).toEqual(
      ['system', 'light', 'dark'].map((value) => value === initial),
    );
    const write = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
    radios[initial === 'light' ? 2 : 1]!.click();
    await fixture.whenStable();
    expect(state.current()).toBe('system');
    expect(state.effective()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(radios.map((radio) => radio.checked)).toEqual([true, false, false]);

    write.mockRestore();
    radios[1]!.click();
    await fixture.whenStable();
    expect(state.current()).toBe('light');
    expect(state.effective()).toBe('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
  });
}

it('removes the app-lifetime controller listeners when Angular destroys the service', () => {
  const remove = vi.spyOn(window, 'removeEventListener');
  TestBed.inject(ThemeState);
  TestBed.resetTestingModule();
  expect(remove).toHaveBeenCalledWith('storage', expect.any(Function));
  const before = document.documentElement.dataset['theme'];
  window.dispatchEvent(
    new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }),
  );
  expect(document.documentElement.dataset['theme']).toBe(before);
});

it('#352: shows the English labels and follows a language switch at render time', async () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  TestBed.inject(I18n).setLanguage('en');
  const fixture = TestBed.createComponent(ThemePicker);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('legend')?.textContent).toBe('Appearance');
  const radios = [
    ...root.querySelectorAll<HTMLInputElement>('input[type=radio]'),
  ];
  expect(
    radios.map((radio) => radio.parentElement?.textContent?.trim()),
  ).toEqual(['System', 'Light', 'Dark']);
  TestBed.inject(I18n).setLanguage('de');
  await fixture.whenStable();
  expect(root.querySelector('legend')?.textContent).toBe('Darstellung');
});
