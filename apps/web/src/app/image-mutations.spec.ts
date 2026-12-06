import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import type { ImageMutationRequest } from '@dream-stream/contracts';

const page = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  epoch: 'epoch1',
  orderPrecondition: 'order1',
  entryPreconditions: {},
  order: [],
  entries: [],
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
  const resolveMutation = vi.fn();
  const mutate = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue(page),
          mutateImages,
          resolveMutation,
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
  state.beginCreate('item');
  state.setDraftText('Photo 12 €');
  state.composerImageIds.set(['11111111-1111-4111-8111-111111111111']);
  return { state, resolveMutation, mutate };
}
it('one Posten detaches images synchronously, permits navigation, and never clears a newer composer on late success', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const put = vi.fn((_stream: string, input: ImageMutationRequest) =>
    Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  const { state } = await setup(put);
  const api = TestBed.inject(ReadApi);
  api.uploadImage = vi.fn(() => pending);
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  state.streams.set(
    ['s', 'other'].map((streamId) => ({
      streamId,
      name: streamId,
      role: 'owner',
      revision: '0',
      orderRevision: '0',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
    })),
  );
  state.composerImageIds.set([]);
  state.imageOperations.stage('s').add(new Blob(['photo']));
  const sending = state.saveDraft();
  expect(state.draft()).toBeNull();
  expect(state.saving()).toBe(false);
  expect(state.canSwitch()).toBe(true);
  await state.select('other');
  state.beginCreate('item');
  state.setDraftText('newer');
  finish();
  await sending;
  await vi.waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(put.mock.calls[0]?.[0]).toBe('s');
  expect(state.selected()).toBe('other');
  expect(state.draft()?.content.text).toBe('newer');
  expect(state.needsReview()).toBe(false);
});
it('keeps image creates out of the text queue and seals unknown outcomes by operation identity', async () => {
  let sent: ImageMutationRequest | undefined;
  const put = vi.fn((_stream: string, input: ImageMutationRequest) => {
    sent = input;
    return Promise.reject(new Error('ACK lost'));
  });
  const { state, mutate, resolveMutation } = await setup(put);
  await state.saveDraft();
  expect(sent?.command.kind).toBe('createWithImages');
  expect(sent?.precondition).toEqual({ scope: 'epoch', epoch: 'epoch1' });
  expect(state.uncertain()?.operationId).toBe(sent?.operationId);
  expect(state.draft()?.content.text).toBe('Photo 12 €');
  expect(state.composerImageIds()).toHaveLength(1);
  expect(state.outbox.count()).toBe(0);
  await state.saveDraft();
  expect(put).toHaveBeenCalledOnce();
  expect(mutate).not.toHaveBeenCalled();
  resolveMutation.mockResolvedValue({
    operationId: 'wrong',
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  await state.resolveMutation();
  expect(state.uncertain()).not.toBeNull();
  resolveMutation.mockResolvedValue({
    operationId: sent!.operationId,
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  await state.resolveMutation();
  expect(state.uncertain()).toBeNull();
  expect(state.draft()).toBeNull();
  expect(state.composerImageIds()).toHaveLength(0);
});
it('retains files and text on definite rejection and requires explicit review', async () => {
  const put = vi.fn().mockRejectedValue(new ApiFailure(409));
  const { state } = await setup(put);
  await state.saveDraft();
  expect(state.needsReview()).toBe(true);
  expect(state.uncertain()).toBeNull();
  expect(state.draft()?.content.text).toBe('Photo 12 €');
  expect(state.composerImageIds()).toHaveLength(1);
  await state.saveDraft();
  expect(put).toHaveBeenCalledOnce();
});
it('never queues a selected image while offline or before the uploads are confirmed', async () => {
  const put = vi.fn();
  const { state } = await setup(put);
  state.composerImagesPending.set(true);
  await state.saveDraft();
  state.composerImagesPending.set(false);
  vi.stubGlobal('navigator', { onLine: false });
  await state.saveDraft();
  expect(put).not.toHaveBeenCalled();
  expect(state.outbox.count()).toBe(0);
  expect(state.draft()).not.toBeNull();
});

it.each([false, true])(
  'only detects user-edited dates, not generated image captions (edited=%s)',
  async (edited) => {
    let sent: ImageMutationRequest | undefined;
    const put = vi.fn((_stream: string, input: ImageMutationRequest) => {
      sent = input;
      return Promise.reject(new Error('ACK lost'));
    });
    const { state } = await setup(put);
    state.setDraftText('Bild vom 21.11.2030', 'image-caption');
    if (edited) state.setDraftText('Termin 21.11.2030');
    await state.saveDraft();
    expect(sent?.command.kind).toBe('createWithImages');
    if (sent?.command.kind !== 'createWithImages')
      throw new Error('No image create');
    expect(sent.command.content.text).toBe(
      edited ? 'Termin' : 'Bild vom 21.11.2030',
    );
    expect(sent.command.content.due).toEqual(
      edited ? { date: '2030-11-21' } : undefined,
    );
  },
);

it('treats an HTTP 408 as uncertain, not as a sealed image rejection', async () => {
  const put = vi.fn().mockRejectedValue(new ApiFailure(408));
  const { state } = await setup(put);
  await state.saveDraft();
  expect(state.uncertain()?.command.kind).toBe('createWithImages');
  expect(state.needsReview()).toBe(false);
  await state.saveDraft();
  expect(put).toHaveBeenCalledOnce();
  expect(state.composerImageIds()).toHaveLength(1);
});

it.each([
  ['send', 'Uploads senden'],
  ['check', 'Uploads prüfen'],
  ['resend', 'Erneut senden'],
] as const)(
  'Enter with unconfirmed images names the next step (%s)',
  async (next, label) => {
    const put = vi.fn();
    const { state } = await setup(put);
    state.composerImagesPending.set(true);
    state.composerImagesNext.set(next);
    await state.saveDraft();
    expect(state.writeMessage()).toContain(label);
    expect(put).not.toHaveBeenCalled();
  },
);
