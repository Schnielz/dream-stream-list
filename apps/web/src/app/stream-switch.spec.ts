import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

function page(streamId: string, precondition: string) {
  return {
    precondition,
    revision: '0',
    orderRevision: '0',
    entries: [
      {
        entryId: `${streamId}-e1`,
        streamId,
        type: 'item' as const,
        content: { text: `Eintrag ${streamId}`, checked: false },
        createdAt: '2030-01-01T00:00:00Z',
      },
    ],
    order: [`${streamId}-e1`],
  };
}
function setup(api: Partial<ReadApi>) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn((id: string) => Promise.resolve(page(id, `p-${id}`))),
          ...api,
        },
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
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('stream switching (MVP-S2 step 1, #138 / flake #134)', () => {
  it('locks switching synchronously as soon as a composer draft exists', async () => {
    const state = setup({});
    await state.select('s');
    expect(state.canSwitch()).toBe(true);
    state.beginCreate('item');
    state.setDraftText('Entwurf');
    expect(state.canSwitch()).toBe(false);
    await state.select('t');
    expect(state.selected()).toBe('s');
    expect(state.draft()?.content.text).toBe('Entwurf');
    expect(state.entries()[0]?.streamId).toBe('s');
  });

  it('keeps an unresolved write in its origin stream and resolves against it', async () => {
    const resolveMutation = vi.fn((_stream: string, operationId: string) =>
      Promise.resolve({
        operationId,
        outcome: 'applied' as const,
        precondition: 'p-next',
        undo: null,
      }),
    );
    const state = setup({
      mutate: vi.fn().mockRejectedValue(new DOMException('x', 'TimeoutError')),
      resolveMutation,
    });
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText('Neu');
    await state.saveDraft();
    expect(state.uncertain()).not.toBeNull();
    expect(state.canSwitch()).toBe(false);
    await state.select('t');
    expect(state.selected()).toBe('s');
    await state.resolveMutation();
    expect(resolveMutation).toHaveBeenCalledWith('s', expect.any(String));
    expect(state.uncertain()).toBeNull();
    expect(state.canSwitch()).toBe(true);
  });

  it('blocks switching while a rejected write still needs review', async () => {
    const state = setup({});
    await state.select('s');
    state.needsReview.set(true);
    expect(state.canSwitch()).toBe(false);
    await state.select('t');
    expect(state.selected()).toBe('s');
  });

  it('does not let a late entry page of the old stream fill the new stream', async () => {
    let releaseS: (value: ReturnType<typeof page>) => void = () => undefined;
    const entries = vi.fn((id: string) =>
      id === 's'
        ? new Promise<ReturnType<typeof page>>((resolve) => {
            releaseS = resolve;
          })
        : Promise.resolve(page(id, `p-${id}`)),
    );
    const state = setup({ entries });
    const first = state.select('s');
    await state.select('t');
    releaseS(page('s', 'p-s'));
    await first;
    expect(state.selected()).toBe('t');
    expect(state.entries().map((e) => e.streamId)).toEqual(['t']);
    state.beginCreate('item');
    expect(state.draft()).not.toBeNull();
  });

  it('starts every stream with its own clean write state', async () => {
    const state = setup({});
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText('Entwurf in s');
    state.discardDraft();
    await state.select('t');
    expect(state.draft()).toBeNull();
    expect(state.writeMessage()).toBe('');
    expect(state.ready()).toBe(true);
  });
});
