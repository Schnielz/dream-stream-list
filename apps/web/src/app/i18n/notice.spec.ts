import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Language } from '@dream-stream/contracts';
import { de, en, type MessageKey } from './catalog';
import { I18n } from './i18n';
import { localizeNotice, noticeSignal, translateNotice } from './notice';

const CATALOGS = { de, en };

describe('translateNotice (#355)', () => {
  it.each<[Language, Language]>([
    ['de', 'en'],
    ['en', 'de'],
  ])('maps every catalog text from %s to a text of %s', (from, to) => {
    const known = new Set(Object.values(CATALOGS[to]));
    const lost = Object.entries(CATALOGS[from])
      .filter(([, text]) => !known.has(translateNotice(text, from, to)))
      .map(([key]) => key);
    expect(lost).toEqual([]);
  });

  it('keeps names and translates a nested notice', () => {
    expect(
      translateNotice(
        'Gespeichert in „Erledigt“ – vom Server bestätigt.',
        'de',
        'en',
      ),
    ).toBe('Saved in "Erledigt" – confirmed by the server.');
    expect(
      translateNotice(
        'Nicht gespeichert. Einträge konnten nicht geladen werden. Der Text bleibt im Stream als Entwurf erhalten.',
        'de',
        'en',
      ),
    ).toBe(
      "Not saved. Couldn't load the entries. The text stays in the stream as a draft.",
    );
  });

  it('leaves text that is not from the catalog alone', () => {
    expect(translateNotice('Serverdetail 42', 'de', 'en')).toBe(
      'Serverdetail 42',
    );
  });

  it('localizes a stored notice from either language', () => {
    for (const text of ['Entry no longer exists', 'Eintrag gibt es nicht mehr'])
      expect(localizeNotice(text, 'de')).toBe('Eintrag gibt es nicht mehr');
    expect(localizeNotice('Milch', 'de')).toBe('Milch');
  });
});

describe('noticeSignal (#355)', () => {
  let i18n: I18n;
  beforeEach(() => {
    i18n = TestBed.inject(I18n);
    i18n.setLanguage('de');
  });

  it('follows every switch, also unread ones, and stays comparable', () => {
    const key: MessageKey = 'shell.entriesLoadFailed';
    const notice = noticeSignal(i18n);
    expect(notice()).toBe('');
    notice.set(i18n.t(key));
    i18n.setLanguage('en');
    expect(notice()).toBe("Couldn't load the entries.");
    expect(notice()).toBe(i18n.t(key));
    i18n.setLanguage('de');
    i18n.setLanguage('en');
    i18n.setLanguage('de');
    expect(notice()).toBe('Einträge konnten nicht geladen werden.');
  });

  it('takes a text set right after a switch as the new language', () => {
    const notice = noticeSignal(i18n);
    notice.set(i18n.t('shell.entriesLoadFailed'));
    i18n.setLanguage('en');
    notice.set(i18n.t('shell.streamsLoadFailed'));
    expect(notice()).toBe(en['shell.streamsLoadFailed']);
    i18n.setLanguage('de');
    expect(notice()).toBe(de['shell.streamsLoadFailed']);
  });

  it('keeps null', () => {
    const notice = noticeSignal(i18n, null);
    i18n.setLanguage('en');
    expect(notice()).toBeNull();
  });
});
