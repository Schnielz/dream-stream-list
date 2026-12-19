import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { ApiFailure, ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { StreamAdmin } from './stream-admin';
import { I18n } from './i18n/i18n';

const page = (precondition: string): StreamEntriesResponse => ({
  precondition,
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
});
const stream = (streamId: string, name: string): Stream => ({
  streamId,
  name,
  createdAt: '2026-11-08T00:00:00Z',
  lastActivityAt: '2026-11-08T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const home = stream('home', 'Standardstream');
const other = stream('other', 'Filme');

async function setup(api: Partial<ReadApi>) {
  TestBed.resetTestingModule();
  const entries = vi
    .fn()
    .mockImplementation((id: string) => Promise.resolve(page(`p-${id}`)));
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: { entries, ...api } }],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([home, other]);
  await session.select('home');
  return { session, admin: TestBed.inject(StreamAdmin), entries };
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

it('creates a stream, lists it and switches to it', async () => {
  const fresh = stream('fresh', 'Neu');
  const createStream = vi.fn().mockResolvedValue({ stream: fresh });
  const { session, admin } = await setup({ createStream });
  expect(await admin.create('  Neu  ')).toBe(true);
  expect(createStream).toHaveBeenCalledWith('Neu');
  expect(session.streams().map((s) => s.streamId)).toEqual([
    'home',
    'other',
    'fresh',
  ]);
  expect(session.selected()).toBe('fresh');
});

it('rejects invalid names locally without a request', async () => {
  const createStream = vi.fn();
  const { admin } = await setup({ createStream });
  expect(await admin.create('   ')).toBe(false);
  expect(await admin.create('a\nb')).toBe(false);
  expect(await admin.create('x'.repeat(81))).toBe(false);
  expect(createStream).not.toHaveBeenCalled();
});

it('never repeats a create with unclear outcome until the list is re-read', async () => {
  const createStream = vi.fn().mockRejectedValue(new TypeError('network'));
  const streams = vi.fn().mockResolvedValue({ streams: [home, other] });
  const { admin } = await setup({ createStream, streams });
  expect(await admin.create('Neu')).toBe(false);
  expect(admin.needsRefresh()).toBe(true);
  expect(await admin.create('Neu')).toBe(false);
  expect(createStream).toHaveBeenCalledTimes(1);
  await admin.refresh();
  expect(admin.needsRefresh()).toBe(false);
});

it('treats a rejected create as definite and allows a retry', async () => {
  const createStream = vi.fn().mockRejectedValue(new ApiFailure(400));
  const { admin } = await setup({ createStream });
  expect(await admin.create('Neu')).toBe(false);
  expect(admin.needsRefresh()).toBe(false);
});

it('blocks management while a draft is open', async () => {
  const createStream = vi.fn();
  const { session, admin } = await setup({ createStream });
  session.beginCreate('item');
  expect(await admin.create('Neu')).toBe(false);
  expect(createStream).not.toHaveBeenCalled();
});

it('renames a stream and updates the list entry', async () => {
  const renamed = stream('other', 'Serien');
  const renameStream = vi.fn().mockResolvedValue({ stream: renamed });
  const { session, admin } = await setup({ renameStream });
  expect(await admin.rename('other', 'Serien')).toBe(true);
  expect(renameStream).toHaveBeenCalledWith('other', 'Serien');
  expect(session.streams()[1]?.name).toBe('Serien');
});

it('refuses deleting a stream with a retained image operation but leaves other stream management usable', async () => {
  const deleteStream = vi
    .fn()
    .mockResolvedValue({ streamId: 'other', deleted: true });
  const createStream = vi
    .fn()
    .mockResolvedValue({ stream: stream('fresh', 'Neu') });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { session, admin } = await setup({
    deleteStream,
    createStream,
    uploadImage: vi.fn(() => pending),
    entries: vi.fn((id) =>
      Promise.resolve({
        ...page(`p-${id}`),
        epoch: 'epoch1',
        orderPrecondition: 'order1',
        entryPreconditions: {},
      }),
    ),
  });
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  await session.select('other');
  session.imageOperations.stage('other').add(new Blob(['photo']));
  session.imageOperations.start('other', {
    kind: 'createWithImages',
    type: 'item',
    content: { text: 'photo', checked: false },
    imageIds: [],
  });
  expect(await admin.deleteSelected('p-other')).toBe(false);
  expect(deleteStream).not.toHaveBeenCalled();
  expect(await admin.create('Neu')).toBe(true);
  session.imageOperations.clear();
  finish();
});
it('never deletes the default stream', async () => {
  const deleteStream = vi.fn();
  const { admin } = await setup({ deleteStream });
  expect(await admin.deleteSelected('p-home')).toBe(false);
  expect(deleteStream).not.toHaveBeenCalled();
});

it('deletes with the precondition last read and returns to the default stream', async () => {
  const deleteStream = vi
    .fn()
    .mockResolvedValue({ deleted: true, streamId: 'other' });
  const { session, admin } = await setup({ deleteStream });
  await session.select('other');
  expect(await admin.deleteSelected('p-other')).toBe(true);
  expect(deleteStream).toHaveBeenCalledWith('other', 'p-other');
  expect(session.streams().map((s) => s.streamId)).toEqual(['home']);
  expect(session.selected()).toBe('home');
});

it('reloads and asks again when the stream changed since confirmation (409)', async () => {
  const deleteStream = vi.fn().mockRejectedValue(new ApiFailure(409));
  const { session, admin, entries } = await setup({ deleteStream });
  await session.select('other');
  entries.mockClear();
  expect(await admin.deleteSelected('p-other')).toBe(false);
  expect(entries).toHaveBeenCalledWith('other');
  expect(session.streams().map((s) => s.streamId)).toEqual(['home', 'other']);
  expect(session.selected()).toBe('other');
  expect(admin.needsRefresh()).toBe(false);
});

it('keeps the stream and asks for a list refresh after an unclear delete', async () => {
  const deleteStream = vi.fn().mockRejectedValue(new TypeError('network'));
  const { session, admin } = await setup({ deleteStream });
  await session.select('other');
  expect(await admin.deleteSelected('p-other')).toBe(false);
  expect(admin.needsRefresh()).toBe(true);
  expect(session.streams().map((s) => s.streamId)).toEqual(['home', 'other']);
});

it('ignores a late create response after the session was cleared', async () => {
  let resolve!: (value: unknown) => void;
  const createStream = vi.fn().mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  const { session, admin } = await setup({ createStream });
  const pending = admin.create('Neu');
  session.account.set(null);
  session.streams.set([]);
  resolve({ stream: stream('late', 'Neu') });
  expect(await pending).toBe(false);
  expect(session.streams()).toEqual([]);
});

it('re-reads the list after a 403 on delete and leaves the vanished stream', async () => {
  const deleteStream = vi.fn().mockRejectedValue(new ApiFailure(403));
  const streams = vi.fn().mockResolvedValue({ streams: [home] });
  const { session, admin } = await setup({ deleteStream, streams });
  await session.select('other');
  expect(await admin.deleteSelected('p-other')).toBe(false);
  expect(streams).toHaveBeenCalledTimes(1);
  expect(session.streams().map((s) => s.streamId)).toEqual(['home']);
  expect(session.selected()).toBe('home');
  expect(admin.pending()).toBe(false);
});

it('asks for a new confirmation when the stream was reloaded after confirming', async () => {
  const deleteStream = vi.fn();
  const { session, admin, entries } = await setup({ deleteStream });
  await session.select('other');
  entries.mockResolvedValue(page('p-newer'));
  await session.reloadEntries();
  expect(await admin.deleteSelected('p-other')).toBe(false);
  expect(deleteStream).not.toHaveBeenCalled();
  expect(admin.message()).toContain('erneut bestätigen');
});

it('releases the pending flag and drops stale state when the session was cleared mid-request', async () => {
  let reject!: (error: unknown) => void;
  const createStream = vi.fn().mockReturnValue(
    new Promise((_resolve, r) => {
      reject = r;
    }),
  );
  const { session, admin } = await setup({ createStream });
  const pending = admin.create('Neu');
  expect(admin.pending()).toBe(true);
  (session as unknown as { clear(): void }).clear();
  reject(new TypeError('network'));
  expect(await pending).toBe(false);
  expect(admin.pending()).toBe(false);
  // New login of the same account: no state of the old session may remain.
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([home]);
  await session.select('home');
  expect(await admin.create('Neu')).toBe(false);
  expect(createStream).toHaveBeenCalledTimes(2);
  expect(admin.needsRefresh()).toBe(true);
});

it('does not let a late response of an old session touch a re-login of the same account', async () => {
  let resolve!: (value: unknown) => void;
  const createStream = vi.fn().mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  const { session, admin } = await setup({ createStream });
  const pending = admin.create('Neu');
  (session as unknown as { clear(): void }).clear();
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([home]);
  resolve({ stream: stream('late', 'Neu') });
  expect(await pending).toBe(false);
  expect(session.streams().map((s) => s.streamId)).toEqual(['home']);
});
