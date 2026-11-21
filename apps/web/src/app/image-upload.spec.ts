import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImageUploadBatch } from './image-upload';

const revokeUrl = vi.fn();
beforeEach(() => {
  revokeUrl.mockClear();
  vi.stubGlobal('navigator', { onLine: true });
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = revokeUrl;
});
afterEach(() => vi.unstubAllGlobals());
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
it('retains partial success, never resends an unclear PUT, and never calls it confirmed', async () => {
  const put = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('ACK lost'));
  const batch = new ImageUploadBatch({
    put,
    check: vi.fn(),
    rejected: () => false,
    conflict: () => false,
    absent: () => false,
  });
  batch.add(new Blob(['one']));
  batch.add(new Blob(['two']));
  await expect(batch.send()).rejects.toThrow('ACK lost');
  expect(batch.files().map((file) => file.phase)).toEqual([
    'uploaded',
    'unclear',
  ]);
  await batch.send();
  expect(put).toHaveBeenCalledTimes(2);
  expect(batch.message()).toContain('unklar');
  expect(batch.files()).toHaveLength(2);
});
it('only confirms an uncertain upload after GET succeeds; 404 cannot prove absence', async () => {
  const check = vi
    .fn()
    .mockRejectedValueOnce(new Error('404'))
    .mockResolvedValueOnce(undefined);
  const put = vi.fn().mockRejectedValue(new Error('lost'));
  const batch = new ImageUploadBatch({
    put,
    check,
    rejected: () => false,
    conflict: () => false,
    absent: () => false,
  });
  batch.add(new Blob(['photo']));
  await expect(batch.send()).rejects.toThrow();
  await expect(batch.check()).rejects.toThrow('404');
  expect(batch.files()[0]?.phase).toBe('unclear');
  await batch.check();
  expect(batch.files()[0]?.phase).toBe('uploaded');
  expect(put).toHaveBeenCalledOnce();
});
it('revokes URLs on logout and ignores a late PUT success', async () => {
  const pending = deferred();
  const batch = new ImageUploadBatch({
    put: () => pending.promise,
    check: vi.fn(),
    rejected: () => false,
    conflict: () => false,
    absent: () => false,
  });
  batch.add(new Blob(['private']));
  const sending = batch.send();
  batch.clear();
  pending.resolve();
  await sending;
  expect(batch.files()).toEqual([]);
  expect(batch.message()).toBe('');
  expect(revokeUrl).toHaveBeenCalledWith('blob:test');
});
it('never queues or uploads offline', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  const put = vi.fn();
  const batch = new ImageUploadBatch({
    put,
    check: vi.fn(),
    rejected: () => false,
    conflict: () => false,
    absent: () => false,
  });
  batch.add(new Blob(['photo']));
  await batch.send();
  expect(put).not.toHaveBeenCalled();
  expect(batch.files()[0]?.phase).toBe('ready');
});

it('a 404 check marks a never-landed upload for an explicit resend with the same imageId', async () => {
  const put = vi
    .fn<(id: string, blob: Blob) => Promise<void>>()
    .mockRejectedValueOnce(new Error('503'))
    .mockResolvedValueOnce(undefined);
  const check = vi.fn().mockRejectedValue(new Error('404'));
  const batch = new ImageUploadBatch({
    put,
    check,
    rejected: () => false,
    conflict: () => false,
    absent: (error) => error instanceof Error && error.message === '404',
  });
  batch.add(new Blob(['photo']));
  const id = batch.files()[0]!.id;
  await expect(batch.send()).rejects.toThrow('503');
  await batch.check();
  expect(batch.files()[0]?.phase).toBe('missing');
  expect(batch.message()).toContain('Erneut senden');
  expect(batch.message()).not.toContain('prüfen');
  // „Uploads senden“ never resends implicitly; only the explicit resend does.
  await batch.send();
  expect(put).toHaveBeenCalledOnce();
  await batch.resend();
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls.map(([sent]) => sent)).toEqual([id, id]);
  expect(batch.files()).toHaveLength(1);
  expect(batch.files()[0]).toMatchObject({ id, phase: 'uploaded' });
});
it('a non-404 check failure keeps the upload unclear (no resend offered)', async () => {
  const batch = new ImageUploadBatch({
    put: vi.fn().mockRejectedValue(new Error('lost')),
    check: vi.fn().mockRejectedValue(new Error('503')),
    rejected: () => false,
    conflict: () => false,
    absent: () => false,
  });
  batch.add(new Blob(['photo']));
  await expect(batch.send()).rejects.toThrow();
  await expect(batch.check()).rejects.toThrow('503');
  expect(batch.files()[0]?.phase).toBe('unclear');
});
it('a 409 ID conflict gets a new imageId for the next send; an unclear PUT keeps its ID', async () => {
  const put = vi
    .fn<(id: string, blob: Blob) => Promise<void>>()
    .mockRejectedValueOnce(new Error('409'))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('lost'));
  const batch = new ImageUploadBatch({
    put,
    check: vi.fn(),
    rejected: (error) => error instanceof Error && error.message === '409',
    conflict: (error) => error instanceof Error && error.message === '409',
    absent: () => false,
  });
  batch.add(new Blob(['photo']));
  const first = batch.files()[0]!.id;
  await expect(batch.send()).rejects.toThrow('409');
  const second = batch.files()[0]!.id;
  expect(batch.files()[0]?.phase).toBe('rejected');
  expect(second).not.toBe(first);
  await batch.send();
  expect(put.mock.calls[1]?.[0]).toBe(second);
  batch.add(new Blob(['other']));
  const third = batch.files()[1]!.id;
  await expect(batch.send()).rejects.toThrow('lost');
  expect(batch.files()[1]).toMatchObject({ id: third, phase: 'unclear' });
});
