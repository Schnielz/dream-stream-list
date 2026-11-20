import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  Due,
  Entry,
  OnlineCommand,
  OnlineMutationRequest,
  Remind,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * #262 (ADR-33 §1, §7): every place that rebuilds item content field by
 * field keeps the shared reminder; the composer, its text detection and
 * the create path never produce one.
 */

const DAY: Due = { date: '2026-11-20' };
const REMIND: Remind = {
  before: { value: 30, unit: 'minutes' },
  zone: 'America/Los_Angeles',
};
const item = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-01-01',
  content: { text, checked: false, due: DAY, remind: REMIND },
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
  const sent = (index = 0): OnlineCommand =>
    mutate.mock.calls[index]![1].command;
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

it('keeps the shared reminder (with its zone) on a text edit', async () => {
  const entry = item('e1', 'Arzt');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setDraftText('Arzt Dr. B');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Arzt Dr. B', due: DAY, remind: REMIND },
  });
});

it('keeps it when the price or the due changes', async () => {
  const entry = item('e1', 'Arzt');
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setPriceText('1,99');
  expect(state.draft()?.content).toMatchObject({ remind: REMIND });
  state.setDueDateText('21.11.2026');
  expect(state.draft()?.content).toMatchObject({
    due: { date: '2026-11-21' },
    remind: REMIND,
  });
});

it('keeps it on a tick (online toggle)', async () => {
  const entry = item('e1', 'Arzt');
  const { state, sent } = setup(pageOf(entry));
  await state.select('s');
  await state.toggle(entry);
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'e1',
    type: 'item',
    content: { text: 'Arzt', checked: true, due: DAY, remind: REMIND },
  });
});

it('a changed span takes the device zone; „Keine“ removes it', async () => {
  const entry = item('e1', 'Arzt');
  const { state } = setup(pageOf(entry));
  await state.select('s');
  state.beginEdit(entry);
  state.setRemindValueText('45');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(state.draft()?.content).toMatchObject({
    remind: { before: { value: 45, unit: 'minutes' }, zone },
  });
  // Back to the stored span: the stored zone again (no needless change).
  state.setRemindValueText('30');
  expect(state.draft()?.content).toMatchObject({ remind: REMIND });
  state.setRemindUnit('none');
  expect(state.draft()?.content).not.toHaveProperty('remind');
});

it('the composer and its due detection never create a reminder', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Zahnarzt morgen 14:30');
  // The reminder setters do nothing for create drafts.
  state.setRemindUnit('days');
  state.setRemindValueText('1');
  await state.saveDraft();
  const command = sent();
  expect(command.kind).toBe('create');
  expect((command as { content: object }).content).toHaveProperty('due');
  expect((command as { content: object }).content).not.toHaveProperty('remind');
});
