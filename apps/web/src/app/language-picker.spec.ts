import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguagePicker } from './language-picker';
import { I18n } from './i18n/i18n';
import { LanguagePreferenceService } from './i18n/language-preference';
import { ReadApi } from './read-api';

const cleanup = () => {
  TestBed.resetTestingModule();
  window.localStorage.clear();
  document.documentElement.removeAttribute('lang');
};
afterEach(cleanup);

function setup() {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          putPreference: vi.fn().mockResolvedValue({ language: 'en' }),
        },
      },
    ],
  });
  return TestBed.createComponent(LanguagePicker);
}

it('shows Deutsch/English and marks the current language', async () => {
  const fixture = setup();
  TestBed.inject(I18n).setLanguage('de');
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('legend')?.textContent).toBe('Sprache');
  const radios = [
    ...root.querySelectorAll<HTMLInputElement>('input[type=radio]'),
  ];
  expect(
    radios.map((radio) => radio.parentElement?.textContent?.trim()),
  ).toEqual(['Deutsch', 'English']);
  expect(radios.map((radio) => radio.checked)).toEqual([true, false]);
});

it('selecting English switches the legend immediately and calls the preference service', async () => {
  const fixture = setup();
  TestBed.inject(I18n).setLanguage('de');
  TestBed.inject(LanguagePreferenceService).setAccount('a1');
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const radios = [
    ...root.querySelectorAll<HTMLInputElement>('input[type=radio]'),
  ];
  radios[1]!.click();
  await fixture.whenStable();
  expect(root.querySelector('legend')?.textContent).toBe('Language');
  expect(TestBed.inject(I18n).language()).toBe('en');
  const api = TestBed.inject(ReadApi);
  // eslint-disable-next-line @typescript-eslint/unbound-method -- mock fn, never bound to `this`
  const putPreference = api.putPreference;
  await vi.waitFor(() => expect(putPreference).toHaveBeenCalledWith('en'));
});
