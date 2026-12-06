import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  zonedLocalToUtc,
  type Due,
  type Entry,
  type ImageMutationRequest,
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
 * composer and queued creates only; #250: never in the editor. "Now" is injected (DUE_NOW) and the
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

// --- #292: a time without a date in the composer text ---------------------------
// Device-zone wall clock 12:00: 15:00 is still today, 03:15 already past.

const timeCases: [string, Due][] = [
  ['Termin 15 Uhr', timed('2026-11-17', '15:00')],
  ['Termin 3:15 Uhr', timed('2026-11-18', '03:15')],
];

it.each(timeCases)(
  'lifts the time out of %j in the composer (#292)',
  async (input, due) => {
    const { state, sent } = setup(pageOf());
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(input);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'create',
      type: 'item',
      content: { text: 'Termin', checked: false, due },
    });
  },
);

/** Composer with images: confirmed uploads (`writeImages`) or the non-blocking post (#286). */
function setupImages() {
  const posted: ImageMutationRequest[] = [];
  const mutateImages = vi.fn((_stream: string, input: ImageMutationRequest) => {
    posted.push(input);
    return Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    });
  });
  const scopedPage = {
    ...pageOf(),
    epoch: 'epoch1',
    orderPrecondition: 'order1',
    entryPreconditions: {},
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue(scopedPage),
          mutate: vi.fn(),
          mutateImages,
          uploadImage: vi.fn().mockResolvedValue(undefined),
        },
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
  state.streams.set([
    {
      streamId: 's',
      name: 's',
      role: 'owner',
      revision: '0',
      orderRevision: '0',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
    },
  ]);
  return { state, posted };
}

it.each(timeCases)(
  'lifts the time out of %j for a composer entry with confirmed images (#292)',
  async (input, due) => {
    const { state, posted } = setupImages();
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(input);
    state.composerImageIds.set(['11111111-1111-4111-8111-111111111111']);
    await state.saveDraft();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.command).toEqual({
      kind: 'createWithImages',
      type: 'item',
      content: { text: 'Termin', checked: false, due },
      imageIds: ['11111111-1111-4111-8111-111111111111'],
    });
  },
);

it.each(timeCases)(
  'lifts the time out of %j when posting with selected images (#286, #292)',
  async (input, due) => {
    const { state, posted } = setupImages();
    // jsdom has no object URLs; like the other image specs, stub them.
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(input);
    state.imageOperations.stage('s').add(new Blob(['photo']));
    await state.saveDraft();
    // #286: the composer is free at once; the post runs on its own.
    expect(state.draft()).toBeNull();
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.command).toMatchObject({
      kind: 'createWithImages',
      type: 'item',
      content: { text: 'Termin', checked: false, due },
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
    // #292: a time alone stays the entry's text (an entry needs text).
    '15 Uhr',
    '3:15 Uhr',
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

// --- Editor (#250: never detects) ------------------------------------------------

it('saves „Kapitel morgen 14 Uhr 20 €“ in the editor exactly as typed, due and price from the fields (#250)', async () => {
  const due: Due = { date: '2026-12-01' };
  const entry = item('e1', 'Kapitel', { due, price: eur(500) });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Kapitel morgen 14 Uhr 20 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: {
      text: 'Kapitel morgen 14 Uhr 20 €',
      checked: false,
      due,
      price: eur(500),
    },
  });
});

it('saves „Kapitel morgen 14 Uhr 20 €“ in the editor of an entry without extras unchanged (#250)', async () => {
  const entry = item('e1', 'Kapitel');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Kapitel morgen 14 Uhr 20 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: { text: 'Kapitel morgen 14 Uhr 20 €', checked: false },
  });
});

// Formerly #247 editor detection (start-text comparison): superseded by #250.
// Every date in the text stays text; the due comes only from the fields.
it.each<[string, string, Due | undefined]>([
  ['Zahnarzt', 'Zahnarzt Freitag um 9:30', undefined],
  ['Zahnarzt', 'Zahnarzt morgen', { date: '2026-12-01' }],
  ['Zahnarzt übermorgen', 'Zahnarzt morgen', { date: '2026-11-10' }],
  ['Arzt 14 Uhr', 'Arzt 4 Uhr', { date: '2026-11-10' }],
  ['Treffen 11.12.', 'Treffen 1.12.', { date: '2026-11-10' }],
  ['Morgenmantel kaufen', 'Morgenmantel kaufen morgen', undefined],
  ['Friseur', 'morgen um 10 Friseur', undefined],
  ['Zahnarzt 14 Uhr', 'Zahnarzt um 14 Uhr', { date: '2026-11-10' }],
])(
  'keeps %j → %j as typed and the due of the fields in the editor (#250)',
  async (before, after, due) => {
    const entry = item('e1', before, due ? { due } : {});
    const { state, sent } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    state.setDraftText(after);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'edit',
      entryId: 'e1',
      type: 'item',
      content: { text: after, checked: false, ...(due ? { due } : {}) },
    });
  },
);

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

it('the due fields win; a date in the text stays text (#250)', async () => {
  const entry = item('e1', 'Zahnarzt');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('01.12.2026');
  state.setDraftText('Zahnarzt übermorgen');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Zahnarzt übermorgen', due: { date: '2026-12-01' } },
  });
});

it('removes the due via the fields while a date stays in the text (#250)', async () => {
  const entry = item('e1', 'Kapitel morgen', { due: { date: '2026-11-18' } });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: { text: 'Kapitel morgen', checked: false },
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
