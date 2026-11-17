import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  isValidDue,
  utcToZonedLocal,
  zonedLocalToUtc,
  type Due,
  type Entry,
  type OnlineCommand,
  type OnlineMutationRequest,
  type Price,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import { clockAt, deviceTimeZone } from './due-display';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * #125 (ADR-32 §4/§6): the editor's due fields, and every place that
 * rebuilds item content field by field keeps the due date.
 */

const DAY: Due = { date: '2026-11-17' };
const TIMED: Due = { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' };
const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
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

// --- Keeping the due in every field-by-field builder ----------------------

it('keeps the due when only the text is edited (draft copied from the entry)', async () => {
  const entry = item('e1', 'Arzt', { due: TIMED });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Arzt Dr. B');
  await state.saveDraft();
  expect(sent()).toMatchObject({ content: { text: 'Arzt Dr. B', due: TIMED } });
});

it('keeps the due when the price field changes (setDraftPrice)', async () => {
  const entry = item('e1', 'Milch', { due: DAY });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setPriceText('1,99');
  expect(state.draft()?.content).toEqual({
    text: 'Milch',
    checked: false,
    price: eur(199),
    due: DAY,
  });
  state.setPriceText('');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Milch', checked: false, due: DAY },
  });
  expect((sent() as { content: object }).content).not.toHaveProperty('price');
});

it('keeps the price when the due field changes', async () => {
  const entry = item('e1', 'Milch', { price: eur(199) });
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('17.11.2026');
  expect(state.draft()?.content).toEqual({
    text: 'Milch',
    checked: false,
    price: eur(199),
    due: DAY,
  });
});

it('keeps the due on a tick (online toggle)', async () => {
  const entry = item('e1', 'Arzt', { due: TIMED, price: eur(500) });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  await state.toggle(entry);
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: { text: 'Arzt', checked: true, price: eur(500), due: TIMED },
  });
});

it('keeps the checkbox extras of a composer item across a switch to heading and back', async () => {
  const { state } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Milch');
  state.draft.set({
    kind: 'create',
    type: 'item',
    content: { text: 'Milch', checked: true, due: DAY },
  });
  state.switchCreateType();
  expect(state.draft()?.content).toEqual({ text: 'Milch' });
  state.switchCreateType();
  expect(state.draft()?.content).toEqual({
    text: 'Milch',
    checked: true,
    due: DAY,
  });
});

it('keeps a due stored in another zone unchanged when the due fields are not touched', async () => {
  const foreign: Due = {
    at: '2026-11-17T13:30:00Z',
    zone: 'Pacific/Kiritimati',
  };
  const entry = item('e1', 'Anruf', { due: foreign });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftChecked(true);
  await state.saveDraft();
  expect(sent()).toMatchObject({ content: { due: foreign } });
});

it('keeps a foreign-zone due unchanged when its prefilled date is retyped as itself (UTC device)', async () => {
  const foreign: Due = {
    at: '2026-11-17T13:30:00Z',
    zone: 'Pacific/Kiritimati',
  };
  const entry = item('e1', 'Anruf', { due: foreign });
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  const { dateText } = state.dueField();
  state.setDueDateText(dateText.slice(0, -1));
  state.setDueDateText(dateText);
  state.setDraftText('Anruf Oma');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Anruf Oma', due: foreign },
  });
});

it('keeps the second 02:30 of the fall-back night when the time is retyped as itself (Berlin device)', async () => {
  const base = new Intl.DateTimeFormat().resolvedOptions();
  const spy = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...base, timeZone: 'Europe/Berlin' });
  try {
    // 01:30Z is the second 02:30 (CET) of 25.10.2026 in Berlin.
    const second: Due = { at: '2026-10-25T01:30:00Z', zone: 'Europe/Berlin' };
    const entry = item('e1', 'Umstellung', { due: second });
    const { state, sent } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    expect(state.dueField().timeText).toBe('02:30');
    state.setDueTimeText('02:3');
    state.setDueTimeText('02:30');
    state.setDraftText('Umstellung!');
    await state.saveDraft();
    expect(sent()).toMatchObject({ content: { due: second } });
  } finally {
    spy.mockRestore();
  }
});

it('builds a new device-zone instant once the prefilled date or time really changes', async () => {
  const foreign: Due = {
    at: '2026-11-17T13:30:00Z',
    zone: 'Pacific/Kiritimati',
  };
  const entry = item('e1', 'Anruf', { due: foreign });
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  // The fields are prefilled in the device zone, which differs between hosts
  // (UTC locally, Europe/Berlin on the CI runner).
  const zone = deviceTimeZone();
  const prefilled = utcToZonedLocal(foreign.at, zone)!;
  const changed = prefilled.time === '13:31' ? '13:32' : '13:31';
  state.setDueTimeText(changed);
  expect(state.draft()?.content).toMatchObject({
    due: { at: zonedLocalToUtc(prefilled.date, changed, zone), zone },
  });
  state.setDueTimeText(prefilled.time);
  expect(state.draft()?.content).toMatchObject({ due: foreign });
});

// --- The editor's due fields ------------------------------------------------

it('prefills the fields with year and local time, and shows the resolved value', async () => {
  const entry = item('e1', 'Arzt', { due: DAY });
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  expect(state.dueField()).toEqual({
    dateText: '17.11.2026',
    timeText: '',
    error: null,
    errorField: null,
    resolved: 'Dienstag, 17.11.2026',
  });
});

it('turns a typed day and time into the device-zone instant and shows it resolved', async () => {
  const entry = item('e1', 'Arzt');
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('17112026');
  expect(state.draft()?.content).toMatchObject({ due: DAY });
  state.setDueTimeText('930');
  const zone = deviceTimeZone();
  expect(state.draft()?.content).toMatchObject({
    due: { at: zonedLocalToUtc('2026-11-17', '09:30', zone), zone },
  });
  expect(state.dueField().resolved).toBe('Dienstag, 17.11.2026, 09:30 Uhr');
  expect(state.dueField().error).toBeNull();
});

it('shows the resolved time of a DST gap before saving and takes the earlier offset on fall-back (device in Europe/Berlin)', async () => {
  // Only the device zone is read through resolvedOptions().
  const base = new Intl.DateTimeFormat().resolvedOptions();
  const spy = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...base, timeZone: 'Europe/Berlin' });
  try {
    const entry = item('e1', 'Umstellung');
    const { state } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    state.setDueDateText('28.03.2027');
    state.setDueTimeText('02:30');
    expect(state.dueField().resolved).toBe(
      'Sonntag, 28.03.2027, 03:30 Uhr (Zeitumstellung)',
    );
    expect(state.draft()?.content).toMatchObject({
      due: { at: '2027-03-28T01:30:00Z', zone: 'Europe/Berlin' },
    });
    state.setDueDateText('25.10.2026');
    expect(state.dueField().resolved).toBe('Sonntag, 25.10.2026, 02:30 Uhr');
    expect(state.draft()?.content).toMatchObject({
      due: { at: '2026-10-25T00:30:00Z', zone: 'Europe/Berlin' },
    });
  } finally {
    spy.mockRestore();
  }
});

it('resolves a year-less day to its next occurrence and says so before saving', async () => {
  const entry = item('e1', 'Arzt');
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  const today = clockAt(new Date()).today;
  state.setDueDateText(`${today.slice(8, 10)}.${today.slice(5, 7)}.`);
  expect(state.draft()?.content).toMatchObject({ due: { date: today } });
  expect(state.dueField().resolved).toContain(
    `${today.slice(8, 10)}.${today.slice(5, 7)}.${today.slice(0, 4)}`,
  );
});

it.each([
  ['31.02.2026', '', 'Dieses Datum gibt es nicht.'],
  ['morgen', '', 'Das Datum ist ungültig.'],
  ['17.11.1999', '', 'zwischen 2000 und 2099'],
  ['17.11.2026', '24:00', 'Diese Uhrzeit gibt es nicht'],
  ['17.11.2026', 'abc', 'Die Uhrzeit ist ungültig.'],
  ['', '14:30', 'eine Uhrzeit allein'],
])(
  'refuses %j / %j with a message, keeps the editor open and sends nothing',
  async (date, time, message) => {
    const entry = item('e1', 'Arzt', { due: DAY });
    const { state, mutate } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    state.setDueDateText(date);
    state.setDueTimeText(time);
    expect(state.dueField().error).toContain(message);
    // The draft only ever holds a valid due (or none), never the input.
    const due = (state.draft()?.content as { due?: unknown }).due;
    expect(due === undefined || isValidDue(due)).toBe(true);
    await state.saveDraft();
    expect(mutate).not.toHaveBeenCalled();
    expect(state.draft()).not.toBeNull();
    expect(state.writeMessage()).toContain('Nicht gespeichert.');
  },
);

it('removes the due (both fields empty, or „Datum entfernen“): the edit has no due', async () => {
  for (const remove of [
    (state: SessionState) => {
      state.setDueTimeText('');
      state.setDueDateText('');
    },
    (state: SessionState) => state.clearDue(),
  ]) {
    const entry = item('e1', 'Arzt', { due: TIMED });
    const { state, sent } = setup(pageOf(entry));
    await state.select('s');
    state.beginEdit(entry);
    remove(state);
    expect(state.dueField()).toEqual({
      dateText: '',
      timeText: '',
      error: null,
      errorField: null,
      resolved: null,
    });
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'edit',
      entryId: 'e1',
      type: 'item',
      content: { text: 'Arzt', checked: false },
    });
  }
});

it('removing only the time keeps a pure day', async () => {
  const entry = item('e1', 'Arzt');
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDueDateText('17.11.2026');
  state.setDueTimeText('14:30');
  state.setDueTimeText('');
  expect(state.draft()?.content).toMatchObject({ due: DAY });
});

it('has no due fields for a create draft and resets them per edit', async () => {
  const dated = item('e1', 'Arzt', { due: DAY });
  const plain = item('e2', 'Brot');
  const { state } = setup(pageOf(dated, plain));
  await state.select('s');
  state.beginCreate('item');
  state.setDueDateText('17.11.2026');
  expect(state.draft()?.content).toEqual({ text: '', checked: false });
  state.discardDraft();
  state.beginEdit(dated);
  state.discardDraft();
  state.beginEdit(plain);
  expect(state.dueField().dateText).toBe('');
});
