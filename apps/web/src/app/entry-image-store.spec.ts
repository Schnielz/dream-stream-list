import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, expect, it, vi } from 'vitest';
import { EntryImageStore, imageReadError } from './entry-image-store';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
it('does not publish or persist a late thumbnail after logout, even before effects flush', async () => {
  let done!: (blob: Blob) => void;
  let generation = 1;
  const account = signal<{ accountId: string } | null>({ accountId: 'a' });
  const session = {
    account,
    selected: signal('s'),
    entries: signal([]),
    ready: signal(true),
    offlineSince: signal(null),
    offlineUnconfirmed: signal(false),
    streams: signal([{ streamId: 's' }]),
    sessionGeneration: () => generation,
  };
  const cache = {
    ...new TransferCacheDouble(),
    readThumbnail: vi.fn().mockResolvedValue(null),
    saveThumbnail: vi.fn(),
    readImageIndex: vi.fn().mockResolvedValue(null),
    saveImageIndex: vi.fn(),
  };
  const api = {
    imageIndex: vi.fn().mockResolvedValue({ revision: '1', images: [] }),
    imageBlob: vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          done = resolve;
        }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: SessionState, useValue: session },
      { provide: OfflineCache, useValue: cache },
      { provide: ReadApi, useValue: api },
    ],
  });
  const createUrl = vi.fn(() => 'blob:private');
  URL.createObjectURL = createUrl;
  const store = TestBed.inject(EntryImageStore);
  const state = store.thumbnail('image');
  await vi.waitFor(() => expect(api.imageBlob).toHaveBeenCalled());
  generation++;
  account.set(null);
  done(new Blob(['private']));
  await Promise.resolve();
  await Promise.resolve();
  expect(state()).toBeNull();
  expect(cache.saveThumbnail).not.toHaveBeenCalled();
  expect(createUrl).not.toHaveBeenCalled();
});
it('distinguishes missing from unavailable reads', () => {
  expect(imageReadError(new ApiFailure(404))).toBe('Bild nicht verfügbar');
  expect(imageReadError(new ApiFailure(503))).toBe(
    'Bild gerade nicht verfügbar',
  );
});
