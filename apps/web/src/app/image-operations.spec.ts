import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImageOperations, type ImageScope } from './image-operations';
import { ApiFailure, ReadApi } from './read-api';
import type { ImageMutationRequest } from '@dream-stream/contracts';

const revokeUrl = vi.fn();
const tokens = {
  epoch: 'epoch1',
  orderPrecondition: 'o1',
  entryPreconditions: {} as Record<string, string>,
};
const scope: ImageScope = {
  accountId: 'a',
  generation: 1,
  stream: 's',
  tokens: { ...tokens, entryPreconditions: { entry: 'e1' } },
};
const page = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  ...tokens,
  order: [],
  entries: [],
};
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
  URL.createObjectURL = vi.fn(() => 'blob:private');
  revokeUrl.mockClear();
  URL.revokeObjectURL = revokeUrl;
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
function setup(upload = vi.fn().mockResolvedValue(undefined)) {
  const changed = vi.fn();
  const current = vi.fn(() => true);
  const api = {
    uploadImage: upload,
    imageBlob: vi.fn(),
    entries: vi.fn<ReadApi['entries']>().mockResolvedValue(page),
    mutateImages: vi.fn((_stream: string, input: ImageMutationRequest) =>
      Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      }),
    ),
    resolveMutation: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: api }],
  });
  const owner = TestBed.inject(ImageOperations);
  owner.bind({
    capture: () => scope,
    current,
    changed,
    expired: vi.fn(),
  });
  return { owner, api, changed, current };
}
it('detaches one immutable operation, preserving the next selection while upload is running', async () => {
  const pending = deferred();
  const { owner, api } = setup(vi.fn(() => pending.promise));
  const staged = owner.stage('s');
  staged.add(new Blob(['one']));
  const imageId = staged.files()[0]!.id;
  const command: ImageMutationRequest['command'] = {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'old', checked: false },
    imageIds: [],
  };
  expect(owner.start('s', command)).toBe(true);
  expect(owner.operations()).toHaveLength(1);
  expect(owner.start('s', command)).toBe(false);
  const next = owner.stage('s');
  expect(next).not.toBe(staged);
  next.add(new Blob(['new']));
  pending.resolve();
  await vi.waitFor(() => expect(api.mutateImages).toHaveBeenCalledOnce());
  expect(api.mutateImages.mock.calls[0]?.[0]).toBe('s');
  expect(api.mutateImages.mock.calls[0]?.[1].command).toMatchObject({
    content: { text: 'old' },
    imageIds: [imageId],
  });
  expect(next.files()).toHaveLength(1);
});

it('uploads then attaches every image with target-scoped tokens, not a create', async () => {
  const { owner, api } = setup();
  const batch = owner.stage('s', 'entry');
  batch.add(new Blob(['one']));
  batch.add(new Blob(['two']));
  api.entries.mockResolvedValue({
    ...page,
    entryPreconditions: { entry: 'e1' },
    order: ['entry'],
    entries: [
      {
        entryId: 'entry',
        streamId: 's',
        type: 'item',
        createdAt: '2030-01-01T00:00:00.000Z',
        content: { text: 'existing', checked: false },
      },
    ],
  });
  owner.start('s', { kind: 'attach', entryId: 'entry', imageId: '' });
  await vi.waitFor(() => expect(api.mutateImages).toHaveBeenCalledTimes(2));
  expect(
    api.mutateImages.mock.calls.map(([, input]) => input.command.kind),
  ).toEqual(['attach', 'attach']);
  expect(api.mutateImages.mock.calls[0]?.[1].precondition).toEqual({
    scope: 'entries',
    entries: { entry: 'e1' },
  });
  expect(
    new Set(api.mutateImages.mock.calls.map(([, input]) => input.operationId))
      .size,
  ).toBe(2);
});
it('retains partial PUTs and requires GET then explicit same-ID/blob resend before commit', async () => {
  const upload = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValue(undefined);
  const { owner, api } = setup(upload);
  const batch = owner.stage('s');
  batch.add(new Blob(['one']));
  batch.add(new Blob(['two']));
  const second = batch.files()[1]!;
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  expect(api.mutateImages).not.toHaveBeenCalled();
  api.imageBlob.mockRejectedValue(new ApiFailure(404));
  await owner.recover(op, 'check');
  expect(batch.files()[1]?.phase).toBe('missing');
  expect(upload).toHaveBeenCalledTimes(2);
  await owner.recover(op, 'resend');
  expect(upload).toHaveBeenCalledTimes(3);
  expect(upload.mock.calls[2]).toEqual(['s', second.id, second.blob]);
  expect(api.mutateImages).toHaveBeenCalledOnce();
});
it('seals an uncertain create by its original identity, even after selection changes', async () => {
  const { owner, api, changed } = setup();
  api.mutateImages.mockRejectedValue(new Error('lost'));
  const batch = owner.stage('s');
  batch.add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(op.uncertain()).not.toBeNull());
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  await owner.recover(op, 'send');
  expect(api.mutateImages).toHaveBeenCalledOnce();
  api.resolveMutation.mockResolvedValue({
    operationId: 'wrong',
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  await owner.recover(op, 'resolve');
  expect(op.uncertain()).not.toBeNull();
  api.resolveMutation.mockResolvedValue({
    operationId: op.uncertain()!.operationId,
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  await owner.recover(op, 'resolve');
  expect(api.resolveMutation).toHaveBeenLastCalledWith('s', op.id);
  expect(owner.operations()).toHaveLength(0);
  expect(changed).toHaveBeenCalledWith(scope);
  expect(revokeUrl).toHaveBeenCalledWith('blob:private');
});
it('ignores late upload completion after logout and never writes into a new session', async () => {
  const pending = deferred();
  const { owner, api } = setup(vi.fn(() => pending.promise));
  owner.stage('s').add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  owner.clear();
  pending.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(api.mutateImages).not.toHaveBeenCalled();
  expect(owner.operations()).toHaveLength(0);
  expect(revokeUrl).toHaveBeenCalled();
});
it('fences only conflicting targets and retains a refused second attachment selection', () => {
  const pending = deferred();
  const { owner } = setup(vi.fn(() => pending.promise));
  owner.stage('s', 'entry').add(new Blob(['photo']));
  const command = { kind: 'attach', entryId: 'entry', imageId: '' } as const;
  owner.start('s', command);
  expect(
    owner.conflicts('s', {
      kind: 'edit',
      entryId: 'entry',
      type: 'item',
      content: { text: 'x', checked: false },
    }),
  ).toBe(true);
  expect(owner.conflicts('other', command)).toBe(false);
  expect(owner.conflicts('s', { ...command, entryId: 'other' })).toBe(false);
  const next = owner.stage('s', 'entry');
  next.add(new Blob(['new']));
  expect(owner.start('s', command)).toBe(false);
  expect(next.files()).toHaveLength(1);
  owner.clear();
  pending.resolve();
});
it('serializes byte transfers across detached operations without locking the UI or silently retrying', async () => {
  const pending = deferred();
  const upload = vi
    .fn()
    .mockImplementationOnce(() => pending.promise)
    .mockResolvedValue(undefined);
  const { owner, api } = setup(upload);
  const command = {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  } as ImageMutationRequest['command'];
  owner.stage('s').add(new Blob(['one']));
  owner.start('s', command);
  owner.stage('s').add(new Blob(['two']));
  owner.start('s', command);
  await Promise.resolve();
  await Promise.resolve();
  expect(upload).toHaveBeenCalledOnce();
  expect(owner.operations()).toHaveLength(2);
  pending.resolve();
  await vi.waitFor(() => expect(api.mutateImages).toHaveBeenCalledTimes(2));
  expect(upload).toHaveBeenCalledTimes(2);
});
it('bounds retained memory visibly without dropping previous files', () => {
  const { owner } = setup();
  const batch = owner.stage('s');
  for (let i = 0; i < 4; i++)
    expect(owner.addPrepared(batch, new Blob(['photo']))).toBe(true);
  expect(owner.addPrepared(batch, new Blob(['fifth']))).toBe(false);
  expect(batch.files()).toHaveLength(4);
  expect(owner.notice()).toContain('vier');
});
it('does not silently rebase an attachment after a concurrent edit; explicit review can proceed', async () => {
  const { owner, api } = setup();
  owner.stage('s', 'entry').add(new Blob(['photo']));
  api.entries.mockResolvedValue({
    ...page,
    order: ['entry'],
    entryPreconditions: { entry: 'e2' },
    entries: [
      {
        entryId: 'entry',
        streamId: 's',
        type: 'item',
        createdAt: '2030-01-01T00:00:00Z',
        content: { text: 'changed', checked: true },
      },
    ],
  });
  owner.start('s', { kind: 'attach', entryId: 'entry', imageId: '' });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  expect(api.mutateImages).not.toHaveBeenCalled();
  expect(op.status()).toContain('geändert');
  await owner.recover(op, 'send');
  expect(api.mutateImages).toHaveBeenCalledOnce();
});
it.each(['upload-retry', 'review-changed-again'] as const)(
  'never adopts an unseen attachment token during %s',
  async (mode) => {
    const { owner, api } = setup(
      mode === 'upload-retry'
        ? vi
            .fn()
            .mockRejectedValueOnce(new ApiFailure(413))
            .mockResolvedValue(undefined)
        : undefined,
    );
    const fresh = (token: string) => ({
      ...page,
      order: ['entry'],
      entryPreconditions: { entry: token },
      entries: [
        {
          entryId: 'entry',
          streamId: 's',
          type: 'item' as const,
          createdAt: '2030-01-01T00:00:00Z',
          content: { text: token, checked: false },
        },
      ],
    });
    api.entries.mockResolvedValue(fresh('e2'));
    owner.stage('s', 'entry').add(new Blob(['photo']));
    owner.start('s', { kind: 'attach', entryId: 'entry', imageId: '' });
    const op = owner.operations()[0]!;
    await vi.waitFor(() => expect(op.busy()).toBe(false));
    expect(api.mutateImages).not.toHaveBeenCalled();
    if (mode === 'review-changed-again')
      api.entries.mockResolvedValue(fresh('e3'));
    await owner.recover(op, 'send');
    expect(api.mutateImages).not.toHaveBeenCalled();
    expect(op.reviewText()).toBe(mode === 'upload-retry' ? 'e2' : 'e3');
    await owner.recover(op, 'send');
    expect(api.mutateImages).toHaveBeenCalledOnce();
  },
);
it('revalidates membership before each PUT and retains an operation stopped by access loss', async () => {
  const pending = deferred();
  const { owner, api, current } = setup(vi.fn(() => pending.promise));
  const batch = owner.stage('s');
  batch.add(new Blob(['one']));
  batch.add(new Blob(['two']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(api.uploadImage).toHaveBeenCalledOnce());
  current.mockReturnValue(false);
  pending.resolve();
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  expect(api.uploadImage).toHaveBeenCalledOnce();
  expect(api.mutateImages).not.toHaveBeenCalled();
  expect(owner.operations()).toHaveLength(1);
  expect(batch.files()).toHaveLength(2);
  expect(op.status()).toContain('keinen Zugriff');
});
it('drops a late commit result after logout without notice or refresh effects', async () => {
  const { owner, api, changed } = setup();
  let reply!: (value: {
    operationId: string;
    outcome: string;
    precondition: string;
    undo: null;
  }) => void;
  api.mutateImages.mockImplementation(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  owner.stage('s').add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  await vi.waitFor(() => expect(api.mutateImages).toHaveBeenCalledOnce());
  const input = api.mutateImages.mock.calls[0]![1];
  owner.clear();
  reply({
    operationId: input.operationId,
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(owner.operations()).toHaveLength(0);
  expect(owner.notice()).toBe('');
  expect(changed).not.toHaveBeenCalled();
});
it('warns on reload for detached operations and permits deliberate discard only when not running', async () => {
  const { owner, api } = setup();
  api.mutateImages.mockRejectedValue(new Error('lost'));
  owner.stage('s').add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  owner.discard(op);
  expect(owner.operations()).toHaveLength(1);
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  owner.discard(op);
  expect(owner.operations()).toHaveLength(0);
  expect(revokeUrl).toHaveBeenCalled();
});
it.each([
  [415, 'Dieses Dateiformat wird nicht unterstützt.'],
  [413, 'Das Bild ist zu groß.'],
  [422, 'Das Bild kann nicht verwendet werden. Bitte ein anderes wählen.'],
  [429, 'Gerade zu viele Bilder auf einmal. Bitte später erneut speichern.'],
  [400, 'Die Bilder wurden nicht gespeichert. Bitte erneut speichern.'],
])(
  '#293: a rejected upload (%i) explains itself in everyday words',
  async (status, message) => {
    const { owner } = setup(vi.fn().mockRejectedValue(new ApiFailure(status)));
    owner.stage('s').add(new Blob(['photo']));
    owner.start('s', {
      kind: 'createWithImages',
      type: 'item',
      content: { text: 'photo', checked: false },
      imageIds: [],
    });
    const op = owner.operations()[0]!;
    await vi.waitFor(() => expect(op.busy()).toBe(false));
    expect(op.status()).toBe(message);
    expect(op.status()).not.toMatch(/JPEG|PNG|WebP|HTTP|ID|Upload|MiB/u);
  },
);
it.each([
  [401, 'Sitzung abgelaufen. Bitte erneut anmelden.'],
  [500, 'Das hat gerade nicht geklappt. Bitte später erneut versuchen.'],
])(
  '#297: checking uploads answered with %i says what to do',
  async (status, message) => {
    const { owner, api } = setup(vi.fn().mockRejectedValue(new Error('lost')));
    owner.stage('s').add(new Blob(['photo']));
    owner.start('s', {
      kind: 'createWithImages',
      type: 'item',
      content: { text: 'photo', checked: false },
      imageIds: [],
    });
    const op = owner.operations()[0]!;
    await vi.waitFor(() => expect(op.busy()).toBe(false));
    api.imageBlob.mockRejectedValue(new ApiFailure(status));
    await owner.recover(op, 'check');
    expect(op.status()).toBe(message);
  },
);
it('#297: an upload answered with 401 asks to sign in again', async () => {
  const { owner } = setup(vi.fn().mockRejectedValue(new ApiFailure(401)));
  owner.stage('s').add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  expect(op.status()).toBe('Sitzung abgelaufen. Bitte erneut anmelden.');
});
it.each([
  [
    'QUOTA_EXCEEDED',
    'Der Speicherplatz für Bilder ist voll. Die Bilder wurden nicht gespeichert.',
  ],
  [
    'IMAGE_ID_CONFLICT',
    'Die Bilder konnten nicht gespeichert werden. Bitte erneut speichern.',
  ],
  [
    null,
    'Die Bilder konnten nicht gespeichert werden. Bitte erneut speichern.',
  ],
])(
  '#297: a 409 with code %s names a full storage only when it is one',
  async (code, message) => {
    const failure = new ApiFailure(
      409,
      new Response(JSON.stringify(code ? { error: { code } } : {})),
    );
    const { owner } = setup(vi.fn().mockRejectedValue(failure));
    owner.stage('s').add(new Blob(['photo']));
    owner.start('s', {
      kind: 'createWithImages',
      type: 'item',
      content: { text: 'photo', checked: false },
      imageIds: [],
    });
    const op = owner.operations()[0]!;
    await vi.waitFor(() => expect(op.busy()).toBe(false));
    expect(op.status()).toBe(message);
  },
);
it('#297: a 409 code arriving after a session change does not replace the notice', async () => {
  const failure = new ApiFailure(409);
  let resolve!: (code: string) => void;
  const code = vi.spyOn(failure, 'code').mockReturnValue(
    new Promise<string>((r) => {
      resolve = r;
    }),
  );
  const { owner, current } = setup(vi.fn().mockRejectedValue(failure));
  owner.stage('s').add(new Blob(['photo']));
  owner.start('s', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  const op = owner.operations()[0]!;
  await vi.waitFor(() => expect(code).toHaveBeenCalled());
  current.mockReturnValue(false);
  resolve('QUOTA_EXCEEDED');
  await vi.waitFor(() => expect(op.busy()).toBe(false));
  expect(op.status()).toContain('Du bist abgemeldet');
});
