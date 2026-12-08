import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import type { MutationRequest } from './scoped-writes';
import { SessionState } from './session-state';
const page: StreamEntriesResponse = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
};
function setup(api: Partial<ReadApi>) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { entries: vi.fn().mockResolvedValue(page), ...api },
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
  return state;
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
it('keeps a draft and blocks writes when reloading entries times out', async () => {
  const entries = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
    .mockResolvedValueOnce(page);
  const mutate = vi.fn();
  const state = setup({ entries, mutate });
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Keep this');
  await state.reloadEntries();
  expect(state.message()).toBe('Einträge konnten nicht geladen werden.');
  expect(state.ready()).toBe(false);
  expect(state.draft()?.content.text).toBe('Keep this');
  await state.saveDraft();
  expect(mutate).not.toHaveBeenCalled();
  await state.reloadEntries();
  expect(state.ready()).toBe(true);
  expect(state.needsReview()).toBe(true);
  expect(state.draft()?.content.text).toBe('Keep this');
});
it('keeps an unconfirmed draft and blocks colliding writes until identity resolution', async () => {
  const mutate = vi.fn().mockRejectedValue(new Error('ACK lost'));
  const resolveMutation = vi.fn().mockResolvedValue({
    operationId: 'wrong',
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  const state = setup({ mutate, resolveMutation });
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Unconfirmed');
  await state.saveDraft();
  expect(state.writeMessage()).toContain('Ausgang unklar');
  expect(state.draft()?.content.text).toBe('Unconfirmed');
  await state.saveDraft();
  expect(mutate).toHaveBeenCalledOnce();
  await state.resolveMutation();
  expect(state.uncertain()).not.toBeNull();
  resolveMutation.mockImplementation((_stream: string, operationId: string) =>
    Promise.resolve({
      operationId,
      outcome: 'cancelled',
      precondition: 'p1',
      undo: null,
    }),
  );
  await state.resolveMutation();
  expect(state.uncertain()).toBeNull();
  expect(state.draft()?.content.text).toBe('Unconfirmed');
  expect(state.writeMessage()).toContain('nicht ausgeführt');
});
it('reloads after stale rejection while preserving a draft for explicit review', async () => {
  const state = setup({
    mutate: vi.fn().mockRejectedValue(new ApiFailure(409)),
  });
  await state.select('s');
  state.beginCreate('heading');
  state.setDraftText('Keep draft');
  await state.saveDraft();
  expect(state.draft()?.content.text).toBe('Keep draft');
  expect(state.needsReview()).toBe(true);
  expect(state.writeMessage()).toContain('abgelehnt');
});
it('blocks a stale draft after manual reload until explicit review of text and checkbox', async () => {
  const original: StreamEntriesResponse = {
    ...page,
    order: ['i'],
    entries: [
      {
        entryId: 'i',
        streamId: 's',
        type: 'item',
        createdAt: '2026-01-01',
        content: { text: 'Original', checked: false },
      },
    ],
  };
  const external: StreamEntriesResponse = {
    ...original,
    precondition: 'p2',
    revision: '1',
    entries: [
      {
        ...original.entries[0]!,
        type: 'item',
        content: { text: 'Other client', checked: true },
      },
    ],
  };
  const entries = vi.fn().mockResolvedValue(original);
  const mutate = vi.fn((_stream: string, input: MutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p3',
      undo: null,
    }),
  );
  const state = setup({ entries, mutate });
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  const draft = state.draft();
  entries.mockResolvedValue(external);
  await state.reloadEntries();
  expect(state.entries()[0]?.content).toEqual({
    text: 'Other client',
    checked: true,
  });
  expect(state.draft()).toEqual(draft);
  await state.saveDraft();
  expect(mutate).not.toHaveBeenCalled();
  expect(state.needsReview()).toBe(true);
  // Another reload must not implicitly acknowledge the preserved draft.
  await state.reloadEntries();
  expect(state.needsReview()).toBe(true);
  state.reviewDraft();
  await state.saveDraft();
  expect(mutate).toHaveBeenCalledOnce();
  const [stream, input] = mutate.mock.calls[0]!;
  expect(stream).toBe('s');
  expect(input.operationId).toBeTypeOf('string');
  expect(input.precondition).toBe('p2');
  expect(input.command).toEqual(draft);
  expect(state.draft()).toBeNull();
  expect(state.needsReview()).toBe(false);
  expect(state.writeMessage()).toContain('Gespeichert');
});
it('#304: clears `saving` no later than the moment it shows „Gespeichert“, so a next create is never silently dropped', async () => {
  // Real-E2E flake (#304): the composer discards typed text while
  // `saving()` is true (`composerBlocked()` in stream-editor.ts). If the
  // UI announces the save ("Gespeichert") one tick before `saving()`
  // actually clears, a next entry typed in that window is silently lost
  // and the „Eintrag hinzufügen“ button stays disabled on an empty draft
  // (createEntry's `locator.click` then times out in item-transfer.spec.ts).
  const mutate = vi.fn((_stream: string, input: MutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  const state = setup({ mutate });
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Milch');
  let savingWhenSaved: boolean | undefined;
  const writeMessage = state.writeMessage;
  const originalSet = writeMessage.set.bind(writeMessage);
  writeMessage.set = ((value: string) => {
    // Snapshot `saving()` at the exact call that announces the save,
    // before any later microtask/finally can still change it.
    if (value.includes('Gespeichert')) savingWhenSaved = state.saving();
    return originalSet(value);
  }) as typeof writeMessage.set;
  await state.saveDraft();
  expect(state.writeMessage()).toContain('Gespeichert');
  expect(savingWhenSaved).toBe(false);
});
it('blocks logout while a save is pending and preserves its unknown outcome', async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise((_, reject) => {
    fail = reject;
  });
  const logout = vi.fn().mockResolvedValue({ loggedOut: true });
  const state = setup({ mutate: vi.fn().mockReturnValue(pending), logout });
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Private');
  const saving = state.saveDraft();
  await state.logout();
  expect(logout).not.toHaveBeenCalled();
  expect(state.draft()?.content.text).toBe('Private');
  fail(new Error('ACK lost'));
  await saving;
  expect(state.uncertain()).not.toBeNull();
  expect(state.writeMessage()).toContain('Ausgang unklar');
  expect(state.draft()?.content.text).toBe('Private');
  await state.logout();
  expect(logout).not.toHaveBeenCalled();
  expect(state.draft()?.content.text).toBe('Private');
  expect(state.uncertain()).not.toBeNull();
});

it('preserves a rejected order intent across reloads and only resends after explicit review', async () => {
  const original: StreamEntriesResponse = {
    ...page,
    order: ['a', 'b'],
    entries: ['a', 'b'].map((entryId) => ({
      entryId,
      streamId: 's',
      type: 'item',
      createdAt: '2026-01-01',
      content: { text: entryId, checked: false },
    })),
  };
  const external = { ...original, precondition: 'p2', order: ['b', 'a'] };
  const entries = vi.fn().mockResolvedValue(original);
  const mutate = vi
    .fn<ReadApi['mutate']>()
    .mockRejectedValue(new ApiFailure(409));
  const state = setup({ entries, mutate });
  await state.select('s');
  entries.mockResolvedValue(external);
  await state.reorder(['b', 'a']);
  expect(state.actionDraft()).toEqual({ kind: 'reorder', order: ['b', 'a'] });
  expect(state.needsReview()).toBe(true);
  await state.reloadEntries();
  await state.saveAction();
  expect(mutate).toHaveBeenCalledOnce();
  state.reviewDraft();
  mutate.mockImplementation((_s: string, input: MutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied',
      precondition: 'p3',
      undo: null,
    }),
  );
  await state.saveAction();
  expect(mutate).toHaveBeenCalledTimes(2);
  expect(mutate.mock.calls[1]![1].precondition).toBe('p2');
  expect(state.actionDraft()).toBeNull();
});
it('keeps confirmed order under ACK loss and blocks other actions until resolution', async () => {
  const original: StreamEntriesResponse = {
    ...page,
    order: ['a', 'b'],
    entries: ['a', 'b'].map((entryId) => ({
      entryId,
      streamId: 's',
      type: 'item',
      createdAt: '2026-01-01',
      content: { text: entryId, checked: false },
    })),
  };
  const mutate = vi.fn().mockRejectedValue(new Error('ACK lost'));
  const state = setup({ entries: vi.fn().mockResolvedValue(original), mutate });
  await state.select('s');
  await state.reorder(['b', 'a']);
  expect(state.entries().map((e) => e.entryId)).toEqual(['a', 'b']);
  expect(state.uncertain()?.command).toEqual({
    kind: 'reorder',
    order: ['b', 'a'],
  });
  state.beginCreate('item');
  expect(state.draft()).toBeNull();
  await state.deleteEntries(['a']);
  await state.saveAction();
  expect(mutate).toHaveBeenCalledOnce();
  await state.logout();
  expect(state.actionDraft()).toEqual({ kind: 'reorder', order: ['b', 'a'] });
  expect(state.uncertain()).not.toBeNull();
});
