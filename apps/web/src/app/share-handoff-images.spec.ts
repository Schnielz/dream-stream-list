import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OnlineMutationRequest,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { ReadApi, type Stream } from './read-api';
import { SessionState, imageCaption } from './session-state';
import { SHARE_STORAGE_KEY, ShareHandoff } from './share-handoff';
import {
  SHARE_INBOX,
  type ShareInbox,
  type ShareInboxRecord,
} from './share-inbox';
import { StreamIconState } from './stream-icon-state';
import { StreamNav } from './stream-nav';
import type { ImageOperation } from './image-operations';
import { I18n } from './i18n/i18n';
import type { ImageUploadBatch } from './image-upload';

const page: StreamEntriesResponse = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
};
const stream = (streamId: string, name: string): Stream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const account = (accountId: string) => ({
  accountId,
  defaultStreamId: 'one',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01',
});
const applied = (_stream: string, input: OnlineMutationRequest) =>
  Promise.resolve({
    operationId: input.operationId,
    outcome: 'applied' as const,
    precondition: 'p2',
    undo: null,
  });

function pngBytes(): Uint8Array<ArrayBuffer> {
  // A valid 1×1 PNG signature/IHDR; decoding is stubbed in this unit spec.
  const bytes = new Uint8Array(new ArrayBuffer(24));
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 1);
  view.setUint32(20, 1);
  return bytes;
}

function record(
  id: string,
  count: number,
  extra: Partial<ShareInboxRecord> = {},
): ShareInboxRecord {
  return {
    id,
    createdAt: Date.now(),
    files: Array.from({ length: count }, () => {
      const blob = new Blob([pngBytes()], { type: 'image/png' });
      return { blob, type: 'image/png', size: blob.size };
    }),
    dropped: 0,
    skipped: false,
    ...extra,
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  TestBed.tick();
}

function setup(
  options: {
    url?: string | null;
    record?: ShareInboxRecord | null;
    loggedIn?: boolean;
    streams?: number;
  } = {},
) {
  if (options.url !== null)
    history.replaceState(null, '', options.url ?? '/share?text=Kaffee');
  TestBed.resetTestingModule();
  const records = new Map<string, ShareInboxRecord>();
  if (options.record) records.set(options.record.id, options.record);
  const readShare = vi.fn((id: string) =>
    Promise.resolve(records.get(id) ?? null),
  );
  const deleteShare = vi.fn((id: string) => {
    records.delete(id);
    return Promise.resolve();
  });
  const pruneShares = vi.fn(() => Promise.resolve());
  const inbox: ShareInbox = { readShare, deleteShare, pruneShares };
  const mutate = vi.fn(applied);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue(page),
          mutate,
          putStreamIcon: vi.fn(),
        },
      },
      { provide: SHARE_INBOX, useValue: inbox },
    ],
  });
  const session = TestBed.inject(SessionState);
  if (options.loggedIn !== false) session.account.set(account('a'));
  session.streams.set(
    [stream('one', 'Einkauf'), stream('two', 'Arbeit')].slice(
      0,
      options.streams ?? 1,
    ),
  );
  const share = TestBed.inject(ShareHandoff);
  const nav = TestBed.inject(StreamNav);
  TestBed.inject(I18n).setLanguage('de');
  TestBed.inject(StreamIconState);
  TestBed.tick();
  return {
    share,
    session,
    nav,
    inbox,
    readShare,
    deleteShare,
    pruneShares,
    records,
    mutate,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() => Promise.resolve({ width: 1, height: 1, close: vi.fn() })),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (callback) => callback(new Blob([pngBytes()], { type: 'image/webp' })),
  );
  let urlId = 0;
  const NativeURL = URL;
  vi.stubGlobal(
    'URL',
    class extends NativeURL {
      static override createObjectURL = vi.fn(() => `blob:share-${++urlId}`);
      static override revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  // Spec files share one jsdom: a stored share would open the share view
  // in the next file (seen in app.spec.ts).
  sessionStorage.clear();
});

describe('ShareHandoff photo shares (#230 phase 3a)', () => {
  it('opens two photos without text with the image caption', async () => {
    const { share } = setup({
      url: '/share?inbox=inbox-1',
      record: record('inbox-1', 2),
    });
    await flush();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toBe(imageCaption());
    expect(share.content()).toMatchObject({
      images: [
        {
          id: expect.any(String) as string,
          blob: expect.any(Blob) as Blob,
          url: expect.any(String) as string,
        },
        {
          id: expect.any(String) as string,
          blob: expect.any(Blob) as Blob,
          url: expect.any(String) as string,
        },
      ],
    });
    expect(location.pathname + location.search).toBe('/');
  });

  it('keeps shared text and removes the inbox parameter from the address', async () => {
    const { share } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    expect(share.text()).toBe('Kaffee');
    expect(share.content()).toMatchObject({ images: [{}] });
    expect(location.pathname + location.search).toBe('/');
  });

  it('shows size and failed hints as share metadata, including text shares', async () => {
    const empty = setup({ url: '/share?shareError=size' });
    await flush();
    expect(empty.share.state()).toEqual({ kind: 'empty' });
    expect(empty.share.content()).toMatchObject({ shareError: 'size' });
    const withText = setup({ url: '/share?text=x&shareError=size' });
    await flush();
    expect(withText.share.state()).toEqual({ kind: 'edit' });
    expect(withText.share.content()).toMatchObject({ shareError: 'size' });
    const failed = setup({ url: '/share?failed=1' });
    await flush();
    expect(failed.share.state()).toEqual({ kind: 'empty' });
    expect(failed.share.content()).toMatchObject({ failed: true });
  });

  it('ignores an unknown inbox id without losing a text share', async () => {
    const { share, readShare } = setup({
      url: '/share?text=Kaffee&inbox=missing',
    });
    await flush();
    expect(readShare).toHaveBeenCalledWith('missing');
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toBe('Kaffee');
  });

  it('removes photos locally and keeps the text after the last removal', async () => {
    const { share } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 2),
    });
    await flush();
    const images = (share.content() as unknown as { images: { id: string }[] })
      .images;
    const removable = share as unknown as { removeImage(id: string): void };
    removable.removeImage(images[0]!.id);
    expect(share.content()).toMatchObject({ images: [{}] });
    removable.removeImage(images[1]!.id);
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toBe('Kaffee');
    expect(share.content()).toMatchObject({ images: [] });
  });

  it('deletes the inbox record on dismiss', async () => {
    const { share, deleteShare } = setup({
      url: '/share?inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    share.dismiss();
    expect(deleteShare).toHaveBeenCalledWith('inbox-1');
  });

  it('restores photos from the inbox id in sessionStorage', async () => {
    sessionStorage.setItem(
      SHARE_STORAGE_KEY,
      JSON.stringify({
        url: null,
        text: '',
        truncated: false,
        inboxId: 'inbox-1',
      }),
    );
    const { share } = setup({ url: null, record: record('inbox-1', 2) });
    await flush();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toBe(imageCaption());
    expect(share.content()).toMatchObject({ images: [{}, {}] });
  });

  it('adopts a logged-out photo share without losing its photos', async () => {
    const { share, session } = setup({
      url: '/share?inbox=inbox-1',
      record: record('inbox-1', 1),
      loggedIn: false,
    });
    await flush();
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.content()).toMatchObject({ images: [{}] });
  });

  it('shows dropped and skipped hints and keeps only four photos', async () => {
    const { share } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 6, { dropped: 2, skipped: true }),
    });
    await flush();
    expect(share.content()?.images).toHaveLength(4);
    expect(share.hints()).toContain(
      'Nur die ersten vier Fotos wurden übernommen.',
    );
    expect(share.hints()).toContain(
      'Nicht alle Dateien konnten übernommen werden.',
    );
  });

  it('deletes the inbox when an adopted share is logged out', async () => {
    const { share, session, deleteShare } = setup({
      url: '/share?inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    expect(share.state()).toEqual({ kind: 'edit' });
    session.account.set(null);
    TestBed.tick();
    expect(deleteShare).toHaveBeenCalledWith('inbox-1');
    expect(share.state()).toBeNull();
  });

  it('stages and prepares every photo before saving and cleans up', async () => {
    const { share, session, nav, deleteShare } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 2),
    });
    await flush();
    const batch = {} as ImageUploadBatch;
    const stage = vi
      .spyOn(session.imageOperations, 'stage')
      .mockReturnValue(batch);
    const addPrepared = vi
      .spyOn(session.imageOperations, 'addPrepared')
      .mockReturnValue(true);
    const saveDraft = vi.spyOn(session, 'saveDraft').mockImplementation(() => {
      session.draft.set(null);
      return Promise.resolve();
    });
    await share.confirm();
    expect(stage).toHaveBeenCalledWith('one', '');
    expect(addPrepared).toHaveBeenCalledTimes(2);
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(deleteShare).toHaveBeenCalledWith('inbox-1');
    expect(share.state()).toBeNull();
    expect(nav.view()).toBe('stream');
  });

  it('keeps the inbox and discards the selection when preparation is refused', async () => {
    const { share, session, deleteShare } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    const batch = {} as ImageUploadBatch;
    vi.spyOn(session.imageOperations, 'stage').mockReturnValue(batch);
    vi.spyOn(session.imageOperations, 'addPrepared').mockReturnValue(false);
    session.imageOperations.notice.set('Bild konnte nicht übernommen werden.');
    const discard = vi.spyOn(session.imageOperations, 'discardSelection');
    const saveDraft = vi.spyOn(session, 'saveDraft');
    await share.confirm();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.message()).toContain('Bild konnte nicht übernommen werden.');
    expect(discard).toHaveBeenCalledWith('one');
    expect(saveDraft).not.toHaveBeenCalled();
    expect(deleteShare).not.toHaveBeenCalled();
  });

  it('drops its own selection when the save is refused, so a retry works (Review)', async () => {
    const { share, session, deleteShare } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    const batch = {} as ImageUploadBatch;
    vi.spyOn(session.imageOperations, 'stage').mockReturnValue(batch);
    vi.spyOn(session.imageOperations, 'addPrepared').mockReturnValue(true);
    const discard = vi.spyOn(session.imageOperations, 'discardSelection');
    // start() refused: the draft stays.
    vi.spyOn(session, 'saveDraft').mockResolvedValue();
    await share.confirm();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(discard).toHaveBeenCalledWith('one');
    expect(session.composerImagesPending()).toBe(false);
    expect(session.draft()).toBeNull();
    expect(deleteShare).not.toHaveBeenCalled();
    expect(share.content()?.images).toHaveLength(1);
  });

  it('saves photos into two streams and keeps the inbox until both are done (#404)', async () => {
    const { share, session, nav, deleteShare } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 2),
      streams: 2,
    });
    await flush();
    const stage = vi
      .spyOn(session.imageOperations, 'stage')
      .mockReturnValue({} as ImageUploadBatch);
    const addPrepared = vi
      .spyOn(session.imageOperations, 'addPrepared')
      .mockReturnValue(true);
    const deletedAtSave: number[] = [];
    vi.spyOn(session, 'saveDraft').mockImplementation(() => {
      deletedAtSave.push(deleteShare.mock.calls.length);
      session.draft.set(null);
      return Promise.resolve();
    });
    share.choose('one');
    share.choose('two');
    await share.confirm();
    expect(stage.mock.calls.map(([id]) => id)).toEqual(['one', 'two']);
    expect(addPrepared).toHaveBeenCalledTimes(4);
    expect(deletedAtSave).toEqual([0, 0]);
    expect(deleteShare).toHaveBeenCalledWith('inbox-1');
    expect(share.state()).toBeNull();
    expect(nav.view()).toBe('list');
  });

  it('does not report success for several targets when an upload fails (#404)', async () => {
    const { share, session, nav, deleteShare } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 1),
      streams: 2,
    });
    await flush();
    vi.spyOn(session.imageOperations, 'stage').mockReturnValue(
      {} as ImageUploadBatch,
    );
    vi.spyOn(session.imageOperations, 'addPrepared').mockReturnValue(true);
    const busy = signal(true);
    const status = signal('Upload fehlgeschlagen.');
    vi.spyOn(session, 'saveDraft').mockImplementation(() => {
      session.draft.set(null);
      session.imageOperations.operations.set([
        { id: 'op-1', scope: { stream: 'one' }, busy, status },
      ] as unknown as ImageOperation[]);
      return Promise.resolve();
    });
    share.choose('one');
    share.choose('two');
    const pending = share.confirm();
    await vi.waitFor(() =>
      expect(session.imageOperations.operations()).toHaveLength(1),
    );
    busy.set(false);
    TestBed.tick();
    await pending;
    expect(share.state()).toEqual({ kind: 'problem', streamId: 'one' });
    expect(share.message()).toContain('Einkauf: Upload fehlgeschlagen.');
    expect(share.message()).toContain('Noch nicht versucht: Arbeit.');
    expect(deleteShare).not.toHaveBeenCalled();
    expect(nav.view()).toBe('list');
    session.imageOperations.operations.set([]);
  });

  it('blocks a target stream that already has an open composer selection', async () => {
    const { share, session } = setup({
      url: '/share?text=Kaffee&inbox=inbox-1',
      record: record('inbox-1', 1),
    });
    await flush();
    vi.spyOn(session.imageOperations, 'selection').mockReturnValue(
      {} as ImageUploadBatch,
    );
    const stage = vi.spyOn(session.imageOperations, 'stage');
    const saveDraft = vi.spyOn(session, 'saveDraft');
    TestBed.tick();
    expect(share.blocker()).toContain('Bilder offen');
    await share.confirm();
    expect(stage).not.toHaveBeenCalled();
    expect(saveDraft).not.toHaveBeenCalled();
  });
});
