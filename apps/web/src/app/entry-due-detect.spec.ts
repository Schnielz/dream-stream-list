import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  zonedLocalToUtc,
  type Due,
  type Entry,
  type OnlineCommand,
  type OnlineMutationRequest,
  type Price,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import { DUE_NOW } from './due-clock';
import { deviceTimeZone } from './due-display';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * #247: due date detected in the text at save time, like the price (#202):
 * composer, editor and queued creates. "Now" is injected (DUE_NOW) and the
 * expected instants are built in the device zone, so the suite holds in
 * any process zone (TZ=UTC, Europe/Berlin, Pacific/Kiritimati, …).
 */

// Tuesday 17.11.2026, 12:00 on the wall clock of the device zone.
const NOW = new Date(zonedLocalToUtc('2026-11-17', '12:00', deviceTimeZone())!);
const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
const timed = (date: string, time: string): Due => {
  const zone = deviceTimeZone();
  return { at: zonedLocalToUtc(date, time, zone)!, zone };
};
const item = (
  entryId: string,
  text: string,
  extras: { due?: Due; price?: Price } = {},
  checked = false,
): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-01-01',
  content: { text, checked, ...extras },
});
const pageOf = (...entries: Entry[]): StreamEntriesResponse => ({
  precondition: 'p1',
  revision: '1',
  orderRevision: '1',
  order: entries.map((entry) => entry.entryId),
  entries,
});

function setup(page: StreamEntriesResponse) {
  const mutate = vi.fn((_stream: string, input: OnlineMutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied',
      precondition: 'p2',
      undo: null,
    }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { entries: vi.fn().mockResolvedValue(page), mutate },
      },
      { provide: DUE_NOW, useValue: () => new Date(NOW) },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  const sent = (): OnlineCommand => mutate.mock.calls[0]![1].command;
  return { state, mutate, sent };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

// --- Composer (AC 1) ---------------------------------------------------------

it('lifts the due out of the composer text at add time, not while typing', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Zahnarzt morgen 14 Uhr');
  expect(state.draft()?.content.text).toBe('Zahnarzt morgen 14 Uhr');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'item',
    content: {
      text: 'Zahnarzt',
      checked: false,
      due: timed('2026-11-18', '14:00'),
    },
  });
});

it('sends a date-only due for a day without time', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Kuchen backen am Sonntag');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'item',
    content: {
      text: 'Kuchen backen',
      checked: false,
      due: { date: '2026-11-22' },
    },
  });
});

it('detects price and due together (AC 3)', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Arzt morgen 14 Uhr 20 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'item',
    content: {
      text: 'Arzt',
      checked: false,
      price: eur(2000),
      due: timed('2026-11-18', '14:00'),
    },
  });
});

it.each<[string, string, Due]>([
  ['morgen um 10 Friseur', 'Friseur', timed('2026-11-18', '10:00')],
  ['Montag 9:30 Arzt', 'Arzt', timed('2026-11-23', '09:30')],
  ['Arzt 9:30 Montag', 'Arzt', timed('2026-11-23', '09:30')],
  ['Treffen um 18 Café', 'Treffen Café', timed('2026-11-17', '18:00')],
])(
  'lifts date and time together from %j (Re-Review #247)',
  async (input, text, due) => {
    const { state, sent } = setup(pageOf());
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(input);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'create',
      type: 'item',
      content: { text, checked: false, due },
    });
  },
);

it('keeps text unchanged and sends no due without a clear date (AC 2)', async () => {
  for (const text of [
    'Milch',
    'Treffen 14.30',
    'Version 1.2.3',
    'morgen',
    'Abo um 1 Monat verlängern',
    'Rezept um 2 Eier ergänzen',
    'Miete um 5 Prozent erhöhen',
    'morgen um 2 Eier kaufen',
  ]) {
    const { state, sent } = setup(pageOf());
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(text);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
  }
});

it('never detects a due in a heading (AC 2)', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('heading');
  state.setDraftText('Termine morgen');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'heading',
    content: { text: 'Termine morgen' },
  });
});

it('keeps the typed text in the draft when the save is rejected', async () => {
  const { state, mutate } = setup(pageOf());
  mutate.mockRejectedValueOnce(new Error('boom'));
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Zahnarzt morgen');
  await state.saveDraft();
  expect(mutate.mock.calls[0]![1].command).toMatchObject({
    content: { text: 'Zahnarzt', due: { date: '2026-11-18' } },
  });
  expect(state.draft()?.content).toEqual({
    text: 'Zahnarzt morgen',
    checked: false,
  });
});

// --- Queue (offline / waiting creates) ----------------------------------------

it('queues a create with the detected due while offline', async () => {
  const { state, mutate } = setup(pageOf());
  await state.select('s');
  const enqueue = vi
    .spyOn(state.outbox, 'enqueueCreate')
    .mockResolvedValue(true);
  state.online.set(false);
  state.beginCreate('item');
  state.setDraftText('Müll rausbringen übermorgen');
  await state.saveDraft();
  expect(mutate).not.toHaveBeenCalled();
  expect(enqueue).toHaveBeenCalledWith('s', {
    kind: 'create',
    type: 'item',
    content: {
      text: 'Müll rausbringen',
      checked: false,
      due: { date: '2026-11-19' },
    },
  });
});

// --- Editor (AC 1, 2) -----------------------------------------------------------

it('detects a newly typed date when editing an entry without due', async () => {
  const entry = item('e1', 'Zahnarzt');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Zahnarzt Freitag um 9:30');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: {
      text: 'Zahnarzt',
      checked: false,
      due: timed('2026-11-20', '09:30'),
    },
  });
});

it('replaces an existing due with a date newly typed in the text', async () => {
  const entry = item('e1', 'Zahnarzt', { due: { date: '2026-12-01' } });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Zahnarzt morgen');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt', due: { date: '2026-11-18' } },
  });
});

it('keeps the existing due when the text has no date', async () => {
  const due = timed('2026-12-01', '08:00');
  const entry = item('e1', 'Zahnarzt', { due });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Zahnarzt Dr. Weber');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt Dr. Weber', due },
  });
});

it('keeps the due of the fields when the date in the text was already there before the edit', async () => {
  // E.g. an agent set the due and left „morgen“ in the text: fixing a typo
  // must not move the date to the day after the edit.
  const due: Due = { date: '2026-11-10' };
  const entry = item('e1', 'Zahnarzt morgen anrufn', { due });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Zahnarzt morgen anrufen');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt morgen anrufen', due },
  });
});

// Review #247 P2-1: a changed date is new even when it is a substring of
// the old one; the detections at edit start and at save are compared.
it.each<[string, string, string, Due]>([
  [
    'Zahnarzt übermorgen',
    'Zahnarzt morgen',
    'Zahnarzt',
    { date: '2026-11-18' },
  ],
  ['Arzt 14 Uhr', 'Arzt 4 Uhr', 'Arzt', timed('2026-11-18', '04:00')],
  ['Treffen 11.12.', 'Treffen 1.12.', 'Treffen', { date: '2026-12-01' }],
  [
    'Termin 12:30 Uhr',
    'Termin 2:30 Uhr',
    'Termin',
    timed('2026-11-18', '02:30'),
  ],
  [
    'Morgenmantel kaufen',
    'Morgenmantel kaufen morgen',
    'Morgenmantel kaufen',
    { date: '2026-11-18' },
  ],
])(
  'detects the changed date when %j becomes %j',
  async (before, after, text, due) => {
    const entry = item('e1', before, { due: { date: '2026-11-10' } });
    const { state, sent } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    state.setDraftText(after);
    await state.saveDraft();
    expect(sent()).toMatchObject({ content: { text, due } });
  },
);

it('keeps the due when only the spelling of an old date changes', async () => {
  const due: Due = { date: '2026-11-10' };
  const entry = item('e1', 'Zahnarzt morgen  14 Uhr', { due });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Zahnarzt Morgen 14 uhr anrufen');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt Morgen 14 uhr anrufen', due },
  });
});

// Re-Review #247: only the resulting due counts, not its wording. The same
// result in other words keeps text as typed and the due of the fields.
it.each<[string, string]>([
  ['Zahnarzt 24.12.', 'Zahnarzt 24.12.2026'],
  ['Zahnarzt 14 Uhr', 'Zahnarzt um 14 Uhr'],
  ['Zahnarzt Mo', 'Zahnarzt Montag'],
  ['Zahnarzt morgen 14 Uhr', 'Zahnarzt 14:00 Uhr morgen anrufen'],
])(
  'keeps text and due when %j becomes %j with the same result',
  async (before, after) => {
    const due: Due = { date: '2026-11-10' };
    const entry = item('e1', before, { due });
    const { state, sent } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    state.setDraftText(after);
    await state.saveDraft();
    expect(sent()).toMatchObject({ content: { text: after, due } });
  },
);

it('detects a time newly typed next to a date (no half detection)', async () => {
  const entry = item('e1', 'Friseur');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('morgen um 10 Friseur');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Friseur', due: timed('2026-11-18', '10:00') },
  });
});

it('a date typed in the text wins over the due fields', async () => {
  const entry = item('e1', 'Zahnarzt');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('01.12.2026');
  state.setDraftText('Zahnarzt übermorgen');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt', due: { date: '2026-11-19' } },
  });
});

it('ticks an entry without detecting a due in its text', async () => {
  const entry = item('e1', 'Zahnarzt morgen');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  await state.toggle(entry);
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: { text: 'Zahnarzt morgen', checked: true },
  });
});
