import { TestBed } from '@angular/core/testing';
import type {
  ImageIndexEntry,
  ImageMutationRequest,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ImageOperations,
  confirmationDisplayed,
  heldBackEntries,
  type ConfirmedImages,
  type ImageScope,
} from './image-operations';
import { ApiFailure, ReadApi } from './read-api';

/**
 * #286 AC6: a confirmed image write keeps its placeholder until the stream
 * actually shows the entry with its images; failures stay on the operation.
 */
const tokens = {
  epoch: 'epoch1',
  orderPrecondition: 'o1',
  entryPreconditions: { entry: 'e1' } as Record<string, string>,
};
const scope: ImageScope = {
  accountId: 'a',
  generation: 1,
  stream: 's',
  tokens,
};
const page = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  ...tokens,
  entryPreconditions: {},
  order: [],
  entries: [],
};
const create: ImageMutationRequest['command'] = {
  kind: 'createWithImages',
  type: 'item',
  content: { text: 'Foto', checked: false },
  imageIds: [],
};
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
  URL.createObjectURL = vi.fn(() => 'blob:private');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
function setup(mutate?: () => Promise<unknown>) {
  const changed = vi.fn();
  const api = {
    uploadImage: vi.fn().mockResolvedValue(undefined),
    imageBlob: vi.fn(),
    entries: vi.fn<ReadApi['entries']>().mockResolvedValue(page),
    mutateImages: vi.fn(
      mutate ??
        ((_stream: string, input: ImageMutationRequest) =>
          Promise.resolve({
            operationId: input.operationId,
            outcome: 'applied',
            precondition: 'p2',
            undo: null,
          })),
    ),
    resolveMutation: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: api }],
  });
  const owner = TestBed.inject(ImageOperations);
  owner.bind({
    capture: (stream) => ({ ...scope, stream }),
    current: () => true,
    changed,
    expired: vi.fn(),
  });
  return { owner, api, changed };
}
const indexed = (entryId: string, imageId: string): ImageIndexEntry => ({
  entryId,
  imageId,
  position: 0,
  width: 4,
  height: 3,
});

it('keeps a confirmed create as a non-blocking placeholder until entry and images are displayed', async () => {
  const { owner, changed } = setup();
  const batch = owner.stage('s');
  batch.add(new Blob(['one']));
  const imageId = batch.files()[0]!.id;
  expect(owner.start('s', create)).toBe(true);
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(owner.operations()).toHaveLength(0);
  const [confirmed] = owner.confirmed();
  expect(confirmed).toMatchObject({
    scope: { accountId: 'a', stream: 's' },
    entryId: null,
    text: 'Foto',
    imageIds: [imageId],
  });
  // Confirmed work is neither retained data nor a fence.
  expect(owner.hasRetained()).toBe(false);
  expect(owner.hasForStream('s')).toBe(false);
  expect(owner.blocksTransfer('x', [], ['s'])).toBe(false);
  expect(owner.notice()).toBe('');
  // The entry is listed, but its images are not indexed yet: keep waiting.
  owner.settle({
    accountId: 'a',
    stream: 's',
    entryIds: new Set(['new']),
    index: [],
    indexReadAt: null,
  });
  expect(owner.confirmed()).toHaveLength(1);
  // Another stream or account never settles it.
  for (const view of [
    { accountId: 'a', stream: 'other' },
    { accountId: 'b', stream: 's' },
  ])
    owner.settle({
      ...view,
      entryIds: new Set(['new']),
      index: [indexed('new', imageId)],
      indexReadAt: null,
    });
  expect(owner.confirmed()).toHaveLength(1);
  owner.settle({
    accountId: 'a',
    stream: 's',
    entryIds: new Set(['new']),
    index: [indexed('new', imageId)],
    indexReadAt: null,
  });
  expect(owner.confirmed()).toHaveLength(0);
});

it('keeps a failed create on its operation with recovery, never as confirmed', async () => {
  const { owner, changed } = setup(() => Promise.reject(new ApiFailure(422)));
  const batch = owner.stage('s');
  batch.add(new Blob(['one']));
  owner.start('s', create);
  const [op] = owner.operations();
  await vi.waitFor(() => expect(op!.busy()).toBe(false));
  expect(op!.status()).toContain('kann nicht verwendet werden');
  expect(owner.confirmed()).toHaveLength(0);
  expect(changed).not.toHaveBeenCalled();
  expect(op!.batch.files()).toHaveLength(1);
});

it('drops confirmed placeholders on logout (clear)', async () => {
  const { owner, changed } = setup();
  owner.stage('s').add(new Blob(['one']));
  owner.start('s', create);
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(owner.confirmed()).toHaveLength(1);
  owner.clear();
  expect(owner.confirmed()).toHaveLength(0);
});

it('prunes selections, operations and placeholders of streams no longer listed', () => {
  const pending = new Promise<unknown>(() => undefined);
  const { owner } = setup(() => pending);
  owner.stage('gone').add(new Blob(['a']));
  owner.stage('gone', 'entry').add(new Blob(['b']));
  owner.stage('kept').add(new Blob(['c']));
  owner.start('gone', create);
  expect(owner.retainStreams(['kept'])).toBe(true);
  expect(owner.operations()).toHaveLength(0);
  expect(owner.hasForStream('gone')).toBe(false);
  expect(owner.hasSelection('kept')).toBe(true);
  expect(owner.retainStreams(['kept'])).toBe(false);
});

const confirmedAt = (at: number): ConfirmedImages => ({
  id: 'c',
  scope,
  entryId: 'entry',
  text: null,
  imageIds: ['i1', 'i2'],
  known: null,
  at,
});
it('settles an attach only with all images on the displayed entry', () => {
  const view = {
    accountId: 'a',
    stream: 's',
    entryIds: new Set(['entry']),
    indexReadAt: null,
  };
  expect(
    confirmationDisplayed(confirmedAt(5), {
      ...view,
      index: [indexed('entry', 'i1')],
    }),
  ).toBe(false);
  expect(
    confirmationDisplayed(confirmedAt(5), {
      ...view,
      index: [indexed('entry', 'i1'), indexed('entry', 'i2')],
    }),
  ).toBe(true);
  expect(
    confirmationDisplayed(confirmedAt(5), {
      ...view,
      entryIds: new Set(),
      index: [indexed('entry', 'i1'), indexed('entry', 'i2')],
    }),
  ).toBe(false);
});
it('releases a placeholder whose images a fresh read no longer has (deleted meanwhile), not one read before', () => {
  const view = {
    accountId: 'a',
    stream: 's',
    entryIds: new Set<string>(),
    index: [],
  };
  expect(
    confirmationDisplayed(confirmedAt(5), { ...view, indexReadAt: 4 }),
  ).toBe(false);
  expect(
    confirmationDisplayed(confirmedAt(5), { ...view, indexReadAt: 6 }),
  ).toBe(true);
});
it('releases a waiting placeholder after a failed or offline index read started later (#286 review P2)', () => {
  const view = {
    accountId: 'a',
    stream: 's',
    entryIds: new Set(['entry']),
    index: [],
    indexReadAt: null,
  };
  expect(
    confirmationDisplayed(confirmedAt(5), { ...view, indexFailedAt: 4 }),
  ).toBe(false);
  expect(
    confirmationDisplayed(confirmedAt(5), { ...view, indexFailedAt: 6 }),
  ).toBe(true);
});
it('holds back only new rows with the created text of a waiting create (#286 review P2)', () => {
  const created: ConfirmedImages = {
    ...confirmedAt(5),
    entryId: null,
    text: 'Markt',
    known: new Set(['old']),
  };
  const entry = (entryId: string, text: string, type = 'item') => ({
    entryId,
    type,
    content: { text },
  });
  const entries = [
    entry('old', 'Markt'),
    entry('new', 'Markt'),
    entry('other', 'Brot'),
    entry('heading', 'Markt', 'heading'),
  ];
  expect([...heldBackEntries([created], entries)]).toEqual(['new']);
  // An attach holds nothing back; its row is already shown.
  expect(heldBackEntries([confirmedAt(5)], entries).size).toBe(0);
  expect(heldBackEntries([], entries).size).toBe(0);
});
