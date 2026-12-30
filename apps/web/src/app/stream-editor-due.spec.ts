import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import {
  zonedLocalToUtc,
  type AuthResponse,
  type Due,
  type Entry,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DUE_NOW, DueClock } from './due-clock';
import { deviceTimeZone } from './due-display';
import { OfflineCache } from './offline-cache';
import { NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';

/** #125: due badge in the rows, the editor's fields and native pickers. */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (
  entryId: string,
  text: string,
  due?: Due,
  checked = false,
): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked, ...(due ? { due } : {}) },
});

class FakeCache extends TransferCacheDouble {
  readImageIndex = vi.fn(() => Promise.resolve(null));
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
}

let now: Date;
let fixture: ComponentFixture<StreamEditor>;
let state: SessionState;
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function setup(entries: Entry[]): Promise<HTMLElement> {
  const page = () => ({
    precondition: 'p1',
    revision: '1',
    orderRevision: '1',
    entries: entries.map((entry) => structuredClone(entry)),
    order: entries.map((entry) => entry.entryId),
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() => Promise.resolve(page())),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
      { provide: DUE_NOW, useValue: () => now },
    ],
  });
  state = TestBed.inject(SessionState);
  state.account.set(account);
  await state.select('s');
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  return fixture.nativeElement as HTMLElement;
}

const row = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!;
const badge = (host: HTMLElement, id: string) =>
  row(host, id).querySelector<HTMLElement>('[data-testid="due-badge"]');

beforeEach(() => {
  localStorage.clear();
  now = new Date(2026, 10, 16, 10, 0, 0);
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('due badge', () => {
  it('shows Morgen, a short date or an overdue warning; nothing without a due', async () => {
    const host = await setup([
      item('tomorrow', 'Arzt', { date: '2026-11-17' }),
      item('later', 'Zahnarzt', { date: '2026-11-24' }),
      item('late', 'Steuer', { date: '2026-11-15' }),
      item('lateDone', 'Erledigt', { date: '2026-11-15' }, true),
      item('plain', 'Brot'),
    ]);
    expect(badge(host, 'tomorrow')?.textContent).toContain('Morgen');
    expect(badge(host, 'later')?.textContent).toContain('Di 24.11.');
    const late = badge(host, 'late')!;
    expect(late.classList).toContain('overdue');
    expect(late.querySelector('.sr-only')?.textContent).toBe(
      'Überfällig, fällig Sonntag, 15. November',
    );
    // Warning icon (circle with !) instead of the calendar.
    expect(late.querySelector('rect')).toBeNull();
    expect(badge(host, 'tomorrow')!.querySelector('rect')).not.toBeNull();
    expect(badge(host, 'lateDone')!.classList).not.toContain('overdue');
    expect(badge(host, 'plain')).toBeNull();
    // #420: the badge has its own place below the text; nothing is kept
    // free at the end of the text any more.
    expect(
      row(host, 'tomorrow').querySelector('.entry-text [data-testid]'),
    ).toBeNull();
    expect(
      row(host, 'tomorrow')
        .querySelector('.entry-text')
        ?.hasAttribute('data-due'),
    ).toBe(false);
  });

  it('relabels Morgen → Heute after midnight on resume, without new entries', async () => {
    now = new Date(2026, 10, 16, 23, 59, 0);
    const host = await setup([item('e1', 'Arzt', { date: '2026-11-17' })]);
    expect(badge(host, 'e1')?.textContent).toContain('Morgen');
    now = new Date(2026, 10, 17, 0, 1, 0);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(badge(host, 'e1')?.textContent).toContain('Heute');
  });
});

describe('due editor', () => {
  async function editing(due?: Due) {
    const entry = item('e1', 'Arzt', due);
    const host = await setup([entry]);
    state.beginEdit(state.entries()[0]!);
    await settle();
    // #329: the due fields sit in the collapsible „Termin“ row, which starts
    // collapsed (hidden inputs cannot take focus); open it like a user.
    const termin = host.querySelector<HTMLButtonElement>(
      'button.edit-row[aria-controls="edit-row-due-body"]',
    )!;
    if (termin.getAttribute('aria-expanded') === 'false') termin.click();
    await settle();
    const field = (id: string) =>
      host.querySelector<HTMLInputElement>(`#${id}`)!;
    const picker = (kind: 'date' | 'time') =>
      host.querySelector<HTMLInputElement>(
        `[data-testid="due-picker-${kind}"]`,
      )!;
    const button = (label: string): HTMLButtonElement =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    return { host, field, picker, button };
  }

  it('prefills the date field with the year and keeps the pickers rendered, hidden from AT and tab order', async () => {
    const { field, picker } = await editing({ date: '2026-11-17' });
    expect(field('due-date-input').value).toBe('17.11.2026');
    for (const kind of ['date', 'time'] as const) {
      const input = picker(kind);
      expect(input.getAttribute('tabindex')).toBe('-1');
      expect(input.getAttribute('aria-hidden')).toBe('true');
      expect(input.hidden).toBe(false);
      expect(input.readOnly).toBe(false);
    }
    expect(picker('date').min).toBe('2000-01-01');
    expect(picker('date').max).toBe('2099-12-31');
  });

  it('opens the native picker prefilled with the current value', async () => {
    const { picker, button } = await editing({ date: '2026-11-17' });
    const showPicker = vi.fn();
    Object.defineProperty(picker('date'), 'showPicker', { value: showPicker });
    button('Datum im Kalender wählen').click();
    expect(showPicker).toHaveBeenCalledOnce();
    expect(picker('date').value).toBe('2026-11-17');
  });

  it.each([14, 23, 0])(
    'seeds an empty time picker at the current device-local hour %i:00 without changing the date-only draft',
    async (hour) => {
      const { picker, button, field } = await editing({ date: '2026-11-17' });
      // The date-only view ticks at midnight, not hourly: read fresh on open.
      now = new Date(2026, 10, 17, hour, 37, 48);
      const draft = state.draft();
      const dueField = state.dueField();
      const showPicker = vi.fn();
      Object.defineProperty(picker('time'), 'showPicker', {
        value: showPicker,
      });
      button('Uhrzeit wählen').click();
      expect(showPicker).toHaveBeenCalledOnce();
      expect(picker('time').value).toBe(`${String(hour).padStart(2, '0')}:00`);
      picker('time').dispatchEvent(new Event('cancel'));
      picker('time').dispatchEvent(new Event('blur'));
      await settle();
      expect(field('due-time-input').value).toBe('');
      expect(state.dueField()).toEqual(dueField);
      expect(state.draft()).toEqual(draft);
    },
  );

  it('preserves stored 14:35 and its original zone on opening and cancelling the time picker', async () => {
    const at = zonedLocalToUtc('2026-11-17', '14:35', deviceTimeZone())!;
    const { picker, button, field } = await editing({
      at,
      zone: 'Pacific/Honolulu',
    });
    const draft = state.draft();
    const dueField = state.dueField();
    const showPicker = vi.fn();
    Object.defineProperty(picker('time'), 'showPicker', { value: showPicker });
    button('Uhrzeit wählen').click();
    expect(picker('time').value).toBe('14:35');
    expect(showPicker).toHaveBeenCalledOnce();
    picker('time').dispatchEvent(new Event('cancel'));
    picker('time').dispatchEvent(new Event('blur'));
    await settle();
    expect(field('due-time-input').value).toBe('14:35');
    expect(state.dueField()).toEqual(dueField);
    expect(state.draft()).toEqual(draft);
    // A typed time is also intentional, never rounded to the hour.
    state.setDueTimeText('19:47');
    await settle();
    button('Uhrzeit wählen').click();
    expect(picker('time').value).toBe('19:47');
  });

  it('only a picker change applies the seeded hour to a date-only draft', async () => {
    now = new Date(2026, 10, 17, 14, 37, 48);
    const { picker, button } = await editing({ date: '2026-11-17' });
    Object.defineProperty(picker('time'), 'showPicker', { value: vi.fn() });
    button('Uhrzeit wählen').click();
    expect(state.draft()?.content).toMatchObject({
      due: { date: '2026-11-17' },
    });
    picker('time').dispatchEvent(new Event('change'));
    await settle();
    expect(state.draft()?.content).toMatchObject({
      due: {
        at: zonedLocalToUtc('2026-11-17', '14:00', deviceTimeZone()),
        zone: deviceTimeZone(),
      },
    });
  });

  it('focuses invalid nonempty time text instead of silently offering a replacement', async () => {
    const { picker, button, field } = await editing({ date: '2026-11-17' });
    state.setDueTimeText('not a time');
    await settle();
    const draft = state.draft();
    const dueField = state.dueField();
    const showPicker = vi.fn();
    Object.defineProperty(picker('time'), 'showPicker', { value: showPicker });
    button('Uhrzeit wählen').click();
    await settle();
    expect(showPicker).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field('due-time-input'));
    expect(field('due-time-input').value).toBe('not a time');
    expect(state.dueField()).toEqual(dueField);
    expect(state.draft()).toEqual(draft);
  });

  it('falls back to the text field when showPicker is missing or throws', async () => {
    const { field, picker, button } = await editing();
    button('Datum im Kalender wählen').click();
    expect(document.activeElement).toBe(field('due-date-input'));
    Object.defineProperty(picker('time'), 'showPicker', {
      value: () => {
        throw new DOMException('no gesture', 'NotAllowedError');
      },
    });
    button('Uhrzeit wählen').click();
    expect(document.activeElement).toBe(field('due-time-input'));
  });

  it('writes a picked day into the text field (read via .value) and returns focus there', async () => {
    const { field, picker } = await editing();
    picker('date').value = '2026-12-24';
    picker('date').dispatchEvent(new Event('change'));
    await settle();
    expect(field('due-date-input').value).toBe('24.12.2026');
    expect(state.draft()?.content).toMatchObject({
      due: { date: '2026-12-24' },
    });
    expect(document.activeElement).toBe(field('due-date-input'));
    picker('time').value = '14:30';
    picker('time').dispatchEvent(new Event('change'));
    await settle();
    expect(field('due-time-input').value).toBe('14:30');
  });

  it('„Löschen“ in the date picker (empty value) removes the due like „Datum entfernen“', async () => {
    const { field, picker, host } = await editing({ date: '2026-11-17' });
    picker('date').value = '';
    picker('date').dispatchEvent(new Event('change'));
    await settle();
    expect(field('due-date-input').value).toBe('');
    expect(state.draft()?.content).toEqual({ text: 'Arzt', checked: false });
    expect(host.textContent).toContain('Datum entfernt.');
  });

  it('the × „Fälligkeit entfernen“ in the date field empties both fields (#271)', async () => {
    const { field, host } = await editing({
      at: '2026-11-17T13:30:00Z',
      zone: 'Europe/Berlin',
    });
    // No separate „Datum entfernen“ button below the fields any more.
    expect(
      [...host.querySelectorAll('button')].some(
        (button) => button.textContent?.trim() === 'Datum entfernen',
      ),
    ).toBe(false);
    const remove = host.querySelector<HTMLButtonElement>(
      '.due-input-row button[aria-label="Fälligkeit entfernen"]',
    )!;
    expect(
      remove.closest('.due-input-row')?.contains(field('due-date-input')),
    ).toBe(true);
    remove.click();
    await settle();
    expect(field('due-date-input').value).toBe('');
    expect(field('due-time-input').value).toBe('');
    expect(state.draft()?.content).toEqual({ text: 'Arzt', checked: false });
    expect(host.textContent).toContain('Datum entfernt.');
    expect(document.activeElement).toBe(field('due-date-input'));
    // Only shown while a date or time is set.
    expect(
      host.querySelector('button[aria-label="Fälligkeit entfernen"]'),
    ).toBeNull();
  });

  it('shows the resolved day with weekday and year before saving', async () => {
    const { field, host } = await editing();
    const input = field('due-date-input');
    input.value = '1711';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(
      host.querySelector('[data-testid="due-resolved"]')?.textContent?.trim(),
    ).toBe('Dienstag, 17.11.2026');
  });

  it('marks only the field with the error as invalid (aria-invalid)', async () => {
    const { field } = await editing();
    const type = async (id: string, value: string) => {
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
      await settle();
    };
    await type('due-date-input', '17.11.2026');
    await type('due-time-input', 'abc');
    expect(field('due-time-input').getAttribute('aria-invalid')).toBe('true');
    expect(field('due-date-input').hasAttribute('aria-invalid')).toBe(false);
    await type('due-time-input', '14:30');
    await type('due-date-input', '31.02.2026');
    expect(field('due-date-input').getAttribute('aria-invalid')).toBe('true');
    expect(field('due-time-input').hasAttribute('aria-invalid')).toBe(false);
    await type('due-date-input', '17.11.2026');
    expect(field('due-date-input').hasAttribute('aria-invalid')).toBe(false);
  });

  it('limits the length of both due fields', async () => {
    const { field } = await editing();
    expect(field('due-date-input').maxLength).toBe(12);
    expect(field('due-time-input').maxLength).toBe(9);
  });

  it('returns focus to the text field when the hidden picker loses focus', async () => {
    const { field, picker } = await editing();
    for (const kind of ['date', 'time'] as const) {
      picker(kind).focus();
      picker(kind).blur();
      expect(document.activeElement).toBe(field(`due-${kind}-input`));
    }
  });

  it('names the original zone in human form in the badge and the editor preview', async () => {
    const base = new Intl.DateTimeFormat().resolvedOptions();
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...base, timeZone: 'America/New_York' });
    try {
      const { host } = await editing({
        at: '2026-11-17T13:30:00Z',
        zone: 'Europe/Berlin',
      });
      expect(badge(host, 'e1')?.querySelector('.sr-only')?.textContent).toBe(
        'Fällig morgen, 08:30 Uhr, 14:30 Uhr Berlin-Zeit',
      );
      // The badge itself stays compact: device time only.
      expect(
        badge(host, 'e1')?.querySelector('span[aria-hidden="true"]')
          ?.textContent,
      ).toBe('Morgen 08:30');
      expect(
        host.querySelector('[data-testid="due-resolved"]')?.textContent?.trim(),
      ).toBe('Dienstag, 17.11.2026, 08:30 Uhr, 14:30 Uhr Berlin-Zeit');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('due editor – English field input (#353)', () => {
  async function editingEn(due?: Due) {
    const entry = item('e1', 'Dentist', due);
    const page = () => ({
      precondition: 'p1',
      revision: '1',
      orderRevision: '1',
      entries: [structuredClone(entry)],
      order: ['e1'],
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ReadApi,
          useValue: {
            entries: vi.fn(() => Promise.resolve(page())),
            linkPreview: vi.fn(() => new Promise(() => undefined)),
          },
        },
        { provide: OfflineCache, useValue: new FakeCache() },
        { provide: DUE_NOW, useValue: () => now },
      ],
    });
    state = TestBed.inject(SessionState);
    state.account.set(account);
    await state.select('s');
    TestBed.inject(I18n).setLanguage('en');
    fixture = TestBed.createComponent(StreamEditor);
    fixture.autoDetectChanges();
    await settle();
    const host = fixture.nativeElement as HTMLElement;
    state.beginEdit(state.entries()[0]!);
    await settle();
    const termin = host.querySelector<HTMLButtonElement>(
      'button.edit-row[aria-controls="edit-row-due-body"]',
    )!;
    if (termin.getAttribute('aria-expanded') === 'false') termin.click();
    await settle();
    const field = (id: string) =>
      host.querySelector<HTMLInputElement>(`#${id}`)!;
    const picker = (kind: 'date' | 'time') =>
      host.querySelector<HTMLInputElement>(
        `[data-testid="due-picker-${kind}"]`,
      )!;
    const type = async (id: string, value: string) => {
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
      await settle();
    };
    const button = (label: string): HTMLButtonElement =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    return { host, field, picker, button, type };
  }

  it('parses a britisch day/month date (20/11/2026 = 20 November)', async () => {
    const { host, type } = await editingEn();
    await type('due-date-input', '20/11/2026');
    expect(
      host.querySelector('[data-testid="due-resolved"]')?.textContent?.trim(),
    ).toBe('Friday, 20 November 2026');
    expect(state.draft()?.content).toMatchObject({
      due: { date: '2026-11-20' },
    });
  });

  it('rejects the US month/day order (11/20 has no month 20)', async () => {
    const { field, type } = await editingEn();
    await type('due-date-input', '11/20');
    expect(field('due-date-input').getAttribute('aria-invalid')).toBe('true');
    expect(state.draft()?.content).toEqual({
      text: 'Dentist',
      checked: false,
    });
  });

  it('accepts a 12-hour time (3pm)', async () => {
    const { host, type } = await editingEn();
    await type('due-date-input', '20/11/2026');
    await type('due-time-input', '3pm');
    expect(
      host.querySelector('[data-testid="due-resolved"]')?.textContent?.trim(),
    ).toContain('15:00');
    expect(state.draft()?.content).toMatchObject({
      due: { zone: expect.any(String) as string },
    });
  });

  it('prefills the britisch date in the native picker and shows the EN placeholder', async () => {
    const { field, picker, button } = await editingEn({ date: '2026-11-20' });
    expect(field('due-date-input').value).toBe('20/11/2026');
    const showPicker = vi.fn();
    Object.defineProperty(picker('date'), 'showPicker', { value: showPicker });
    button('Pick date in calendar').click();
    expect(showPicker).toHaveBeenCalledOnce();
    expect(picker('date').value).toBe('2026-11-20');
    expect(field('due-date-input').placeholder).toBe('e.g. 20/11/2026');
  });
});

describe('due clock and offline cache', () => {
  it('releases minute ticks when the editor is destroyed', async () => {
    const at = zonedLocalToUtc('2026-11-16', '14:30', deviceTimeZone())!;
    await setup([item('e1', 'Arzt', { at, zone: deviceTimeZone() })]);
    const clock = TestBed.inject(DueClock);
    expect(clock.minuteTicks()).toBe(true);
    fixture.destroy();
    expect(clock.minuteTicks()).toBe(false);
  });

  it('renders the badge of an entry from the offline read cache', async () => {
    const offline = () =>
      Promise.reject(new NetworkFailure(new TypeError('Failed to fetch')));
    const cached = item('e1', 'Arzt', { date: '2026-11-17' });
    const cache = {
      ...new TransferCacheDouble(),
      owner: vi.fn(() => Promise.resolve(account)),
      claim: vi.fn(() => Promise.resolve()),
      readStreams: vi.fn(() =>
        Promise.resolve({
          streams: [
            {
              streamId: 's',
              name: 's',
              createdAt: '2030-01-01T00:00:00Z',
              role: 'owner',
              revision: '0',
              orderRevision: '0',
            },
          ],
          savedAt: '2030-01-01T09:00:00Z',
        }),
      ),
      readEntries: vi.fn(() =>
        Promise.resolve({
          entries: [structuredClone(cached)],
          savedAt: '2030-01-01T09:30:00Z',
        }),
      ),
      saveEntries: vi.fn(() => Promise.resolve()),
      saveStreams: vi.fn(() => Promise.resolve()),
      outboxList: vi.fn(() => Promise.resolve([])),
      noticeList: vi.fn(() => Promise.resolve([])),
      foreignQueued: vi.fn(() => Promise.resolve(0)),
      readImageIndex: vi.fn(() => Promise.resolve(null)),
      queuedCount: vi.fn(() => Promise.resolve(0)),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ReadApi,
          useValue: {
            session: vi.fn(offline),
            entries: vi.fn(offline),
            streams: vi.fn(offline),
            linkPreview: vi.fn(() => new Promise(() => undefined)),
          },
        },
        { provide: OfflineCache, useValue: cache },
        { provide: DUE_NOW, useValue: () => now },
      ],
    });
    state = TestBed.inject(SessionState);
    await state.restore();
    expect(state.offlineUnconfirmed()).toBe(true);
    TestBed.inject(I18n).setLanguage('de');
    fixture = TestBed.createComponent(StreamEditor);
    fixture.autoDetectChanges();
    await settle();
    const host = fixture.nativeElement as HTMLElement;
    expect(badge(host, 'e1')?.textContent).toContain('Morgen');
    expect(badge(host, 'e1')?.querySelector('.sr-only')?.textContent).toBe(
      'Fällig morgen',
    );
  });
});
