import { TestBed } from '@angular/core/testing';
import type { ImageMutationRequest } from '@dream-stream/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

/** #321 part B 5b: detaching a saved image while an unchanged edit draft is open. */
const entry = {
  entryId: 'e1',
  streamId: 's',
  type: 'item' as const,
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: 'Milch', checked: false },
};
const page = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  epoch: 'epoch1',
  orderPrecondition: 'order1',
  entryPreconditions: { e1: 'tok1' },
  order: [entry.entryId],
  entries: [entry],
};
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
async function setup(mutateImages: ReadApi['mutateImages']) {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue(page),
          mutateImages,
          resolveMutation: vi.fn(),
          mutate: vi.fn(),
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
  await state.select('s');
  state.beginEdit(entry);
  return { state };
}

it('detaches an image while the edit draft of the same entry stays open', async () => {
  const put = vi.fn((_stream: string, input: ImageMutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  const { state } = await setup(put);
  const draftBefore = state.draft();
  const ok = await state.detachImageInEdit('e1', 'img1');
  expect(ok).toBe(true);
  expect(put).toHaveBeenCalledWith(
    's',
    expect.objectContaining({
      command: { kind: 'detach', entryId: 'e1', imageId: 'img1' },
    }),
  );
  expect(state.draft()).toEqual(draftBefore);
  // No progress message for this detach inside the dialog.
  expect(state.writeMessage()).not.toContain('Bilder werden gespeichert');
});

it('refuses when the draft changed meanwhile, without any request', async () => {
  const put = vi.fn();
  const { state } = await setup(put);
  state.setDraftText('Milch, viel');
  const ok = await state.detachImageInEdit('e1', 'img1');
  expect(ok).toBe(false);
  expect(put).not.toHaveBeenCalled();
});

it("refuses for a different entry's draft, without any request", async () => {
  const put = vi.fn();
  const { state } = await setup(put);
  const ok = await state.detachImageInEdit('other', 'img1');
  expect(ok).toBe(false);
  expect(put).not.toHaveBeenCalled();
});

it('drops the edit draft when the server answers with a non-applied outcome', async () => {
  const put = vi.fn((_stream: string, input: ImageMutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'cancelled' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  const { state } = await setup(put);
  const ok = await state.detachImageInEdit('e1', 'img1');
  expect(ok).toBe(false);
  expect(state.draft()).toBeNull();
  expect(state.needsReview()).toBe(true);
});

it('drops the edit draft and sets needsReview on a 409/4xx rejection', async () => {
  const put = vi.fn().mockRejectedValue(new ApiFailure(409));
  const { state } = await setup(put);
  const ok = await state.detachImageInEdit('e1', 'img1');
  expect(ok).toBe(false);
  expect(state.draft()).toBeNull();
  expect(state.needsReview()).toBe(true);
});

it('drops the edit draft and marks the outcome uncertain on a network error', async () => {
  const put = vi.fn().mockRejectedValue(new Error('lost'));
  const { state } = await setup(put);
  const ok = await state.detachImageInEdit('e1', 'img1');
  expect(ok).toBe(false);
  expect(state.draft()).toBeNull();
  expect(state.uncertain()).not.toBeNull();
});

it('a subsequent text save after the detach sends with the fresh precondition', async () => {
  const put = vi.fn((_stream: string, input: ImageMutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  const mutate = vi.fn((_stream: string, input: unknown) =>
    Promise.resolve({
      operationId: (input as { operationId: string }).operationId,
      outcome: 'applied' as const,
      precondition: 'p3',
      undo: null,
    }),
  );
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue({
            ...page,
            entryPreconditions: { e1: 'tok2' },
          }),
          mutateImages: put,
          resolveMutation: vi.fn(),
          mutate,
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
  await state.select('s');
  state.beginEdit(entry);
  await state.detachImageInEdit('e1', 'img1');
  state.setDraftText('Milch, viel');
  await state.saveDraft();
  expect(mutate).toHaveBeenCalledOnce();
  const [, input] = mutate.mock.calls[0]!;
  expect(input).toMatchObject({
    precondition: { scope: 'entries', entries: { e1: 'tok2' } },
  });
});
