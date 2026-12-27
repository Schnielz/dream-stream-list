import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamIcon, StreamIconsResponse } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { StreamIconState } from './stream-icon-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readStreamIcons: vi.fn().mockResolvedValue(null),
          saveStreamIcons: vi.fn().mockResolvedValue(undefined),
          ...cache,
        },
      },
    ],
  });
  return TestBed.inject(StreamIconState);
}

const iconA: StreamIcon = {
  streamId: 's1',
  emoji: '🛒',
  color: 'blue',
  imageId: null,
};
const iconB: StreamIcon = {
  streamId: 's2',
  emoji: null,
  color: 'gray',
  imageId: null,
};

describe('ADR-38: StreamIconState', () => {
  beforeEach(() => localStorage.clear());

  it('starts empty and loads the live icons on refresh', async () => {
    const response: StreamIconsResponse = { icons: [iconA, iconB] };
    const streamIcons = vi.fn().mockResolvedValue(response);
    const service = setup({ streamIcons });
    service.setAccount('a1');
    expect(service.icons()).toEqual(new Map());
    await service.refresh('a1');
    expect(service.icons()).toEqual(
      new Map([
        ['s1', iconA],
        ['s2', iconB],
      ]),
    );
  });

  it('loads the cached icons before the live ones, from the right account', async () => {
    const readStreamIcons = vi
      .fn()
      .mockResolvedValue({ icons: [iconA], savedAt: 't' });
    const service = setup({}, { readStreamIcons });
    service.setAccount('a1');
    await service.loadFromCache('a1');
    expect(service.icons()).toEqual(new Map([['s1', iconA]]));
    expect(service.loadedFromCache()).toBe(true);
  });

  it('sets an icon and reflects it immediately, saving it to the cache', async () => {
    const putStreamIcon = vi.fn().mockResolvedValue(iconA);
    const saveStreamIcons = vi.fn().mockResolvedValue(undefined);
    const service = setup({ putStreamIcon }, { saveStreamIcons });
    service.setAccount('a1');
    const result = await service.set('a1', 's1', '🛒', 'blue');
    expect(result).toEqual({ ok: true });
    expect(service.icons()).toEqual(new Map([['s1', iconA]]));
    expect(saveStreamIcons).toHaveBeenCalledWith('a1', [iconA], []);
  });

  it('removes an icon and reflects it immediately', async () => {
    const putStreamIcon = vi.fn().mockResolvedValue(iconA);
    const deleteStreamIcon = vi.fn().mockResolvedValue(undefined);
    const service = setup({ putStreamIcon, deleteStreamIcon });
    service.setAccount('a1');
    await service.set('a1', 's1', '🛒', 'blue');
    const result = await service.remove('a1', 's1');
    expect(result).toEqual({ ok: true });
    expect(service.icons()).toEqual(new Map());
  });

  it('maps network, 403, 404 and 400 failures to a short reason, without touching the state', async () => {
    const offline = setup({
      putStreamIcon: vi.fn().mockRejectedValue(new NetworkFailure(new Error())),
    });
    offline.setAccount('a1');
    expect(await offline.set('a1', 's1', '🛒', 'blue')).toEqual({
      ok: false,
      reason: 'offline',
    });

    const forbidden = setup({
      putStreamIcon: vi.fn().mockRejectedValue(new ApiFailure(403)),
    });
    forbidden.setAccount('a1');
    expect(await forbidden.set('a1', 's1', '🛒', 'blue')).toEqual({
      ok: false,
      reason: 'forbidden',
    });

    const notFound = setup({
      deleteStreamIcon: vi.fn().mockRejectedValue(new ApiFailure(404)),
    });
    notFound.setAccount('a1');
    expect(await notFound.remove('a1', 's1')).toEqual({
      ok: false,
      reason: 'notFound',
    });

    const invalid = setup({
      putStreamIcon: vi.fn().mockRejectedValue(new ApiFailure(400)),
    });
    invalid.setAccount('a1');
    expect(await invalid.set('a1', 's1', 'A', 'blue')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(invalid.icons()).toEqual(new Map());
  });

  it('drops a mutation result after an account switch', async () => {
    let resolve!: (value: StreamIcon) => void;
    const pending = new Promise<StreamIcon>((r) => {
      resolve = r;
    });
    const putStreamIcon = vi.fn().mockReturnValue(pending);
    const service = setup({ putStreamIcon });
    service.setAccount('a1');
    const setting = service.set('a1', 's1', '🛒', 'blue');
    service.setAccount('a2');
    resolve(iconA);
    await setting;
    expect(service.icons()).toEqual(new Map());
  });

  it('ignores network and API failures on a background refresh', async () => {
    const service = setup({
      streamIcons: vi.fn().mockRejectedValue(new NetworkFailure(new Error())),
    });
    service.setAccount('a1');
    await expect(service.refresh('a1')).resolves.toBeUndefined();
    const service2 = setup({
      streamIcons: vi.fn().mockRejectedValue(new ApiFailure(401)),
    });
    service2.setAccount('a1');
    await expect(service2.refresh('a1')).resolves.toBeUndefined();
  });

  it.each([
    ['QUOTA_EXCEEDED', 'quota'],
    ['IMAGE_ID_CONFLICT', 'conflict'],
    [null, 'conflict'],
  ])('#297: a 409 with code %s maps to %s', async (code, reason) => {
    const failure = () =>
      new ApiFailure(
        409,
        new Response(JSON.stringify(code ? { error: { code } } : {})),
      );
    const service = setup({
      uploadImage: vi.fn().mockRejectedValue(failure()),
      putStreamIcon: vi.fn().mockRejectedValue(failure()),
    });
    service.setAccount('a1');
    expect(await service.setImage('a1', 's1', new Blob(['x']), 'blue')).toEqual(
      { ok: false, reason },
    );
    expect(await service.set('a1', 's1', '🛒', 'blue')).toEqual({
      ok: false,
      reason,
    });
  });

  describe('ADR-38 §7: own icon images', () => {
    const withImage: StreamIcon = {
      streamId: 's1',
      emoji: null,
      color: 'blue',
      imageId: 'image-1',
    };
    const imageResponse = (contentType = 'image/webp') =>
      new Response(new Blob(['x']), {
        status: 200,
        headers: { 'content-type': contentType },
      });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('uploads then PUTs with the fresh imageId; PUT is skipped when the upload fails', async () => {
      const uploadImage = vi
        .fn<ReadApi['uploadImage']>()
        .mockResolvedValue(undefined);
      const putStreamIcon = vi
        .fn<ReadApi['putStreamIcon']>()
        .mockResolvedValue(withImage);
      const service = setup({ uploadImage, putStreamIcon });
      service.setAccount('a1');
      const file = new Blob(['photo']);
      const result = await service.setImage('a1', 's1', file, 'blue');
      expect(result).toEqual({ ok: true });
      expect(uploadImage.mock.invocationCallOrder[0]!).toBeLessThan(
        putStreamIcon.mock.invocationCallOrder[0]!,
      );
      const [streamId, imageId, body] = uploadImage.mock.calls[0]!;
      expect(streamId).toBe('s1');
      expect(body).toBe(file);
      expect(putStreamIcon).toHaveBeenCalledWith('s1', null, 'blue', imageId);
      expect(service.icons()).toEqual(new Map([['s1', withImage]]));

      const uploadFails = vi.fn().mockRejectedValue(new ApiFailure(400));
      const putNotCalled = vi.fn();
      const failing = setup({
        uploadImage: uploadFails,
        putStreamIcon: putNotCalled,
      });
      failing.setAccount('a1');
      const failed = await failing.setImage('a1', 's1', file, 'blue');
      expect(failed).toEqual({ ok: false, reason: 'invalid' });
      expect(putNotCalled).not.toHaveBeenCalled();
    });

    it('fetches the thumb only for imageIds not already cached, and drops unreferenced ones', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(imageResponse());
      vi.stubGlobal('fetch', fetchMock);
      const saveStreamIcons = vi
        .fn<OfflineCache['saveStreamIcons']>()
        .mockResolvedValue(undefined);
      const streamIcons = vi
        .fn<ReadApi['streamIcons']>()
        .mockResolvedValueOnce({ icons: [withImage] })
        .mockResolvedValueOnce({ icons: [withImage] })
        .mockResolvedValueOnce({ icons: [] });
      const service = setup({ streamIcons }, { saveStreamIcons });
      service.setAccount('a1');

      await service.refresh('a1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![0]).toContain(
        '/v1/streams/s1/images/image-1?variant=thumb',
      );
      const firstThumbs: unknown = saveStreamIcons.mock.calls[0]![2];
      expect(firstThumbs).toEqual([
        {
          streamId: 's1',
          imageId: 'image-1',
          blob: expect.any(Blob) as Blob,
        },
      ]);

      // Same imageId again: no refetch.
      await service.refresh('a1');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Icon gone: the cached thumb is dropped.
      await service.refresh('a1');
      expect(saveStreamIcons.mock.calls[2]![2]).toEqual([]);
    });

    it('skips a thumb whose response is not an image', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(imageResponse('text/html')),
      );
      const saveStreamIcons = vi.fn().mockResolvedValue(undefined);
      const streamIcons = vi.fn().mockResolvedValue({ icons: [withImage] });
      const service = setup({ streamIcons }, { saveStreamIcons });
      service.setAccount('a1');
      await service.refresh('a1');
      expect(saveStreamIcons.mock.calls[0]![2]).toEqual([]);
    });

    it('prefers the cached blob (online or offline) over the live route when the imageId matches', async () => {
      const blob = new Blob(['thumb-bytes']);
      const readStreamIcons = vi.fn().mockResolvedValue({
        icons: [withImage],
        savedAt: 't',
        thumbs: [{ streamId: 's1', imageId: 'image-1', blob }],
      });
      const service = setup({}, { readStreamIcons });
      service.setAccount('a1');
      await service.loadFromCache('a1');

      // No `navigator.onLine` branch any more: the cached blob wins even
      // while online (avoids a repeated network load, ADR-38 §7).
      Object.defineProperty(navigator, 'onLine', {
        value: true,
        configurable: true,
      });
      expect(service.iconImageUrl('s1')).toMatch(/^blob:/);
      expect(service.iconImageUrl('nope')).toBeNull();

      Object.defineProperty(navigator, 'onLine', {
        value: false,
        configurable: true,
      });
      expect(service.iconImageUrl('s1')).toMatch(/^blob:/);

      Object.defineProperty(navigator, 'onLine', {
        value: true,
        configurable: true,
      });
    });

    it('falls back to the online thumb route when no cached blob matches the current imageId', () => {
      const service = setup({});
      service.setAccount('a1');
      // Directly set the live icon without going through loadFromCache, so
      // there is no cached blob at all.
      service['adopt']('a1', withImage, 's1');
      expect(service.iconImageUrl('s1')).toBe(
        '/v1/streams/s1/images/image-1?variant=thumb',
      );
    });

    it('updates reactively (signal) the moment a thumb is adopted, without a manual re-read trigger', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(imageResponse());
      vi.stubGlobal('fetch', fetchMock);
      const streamIcons = vi
        .fn<ReadApi['streamIcons']>()
        .mockResolvedValue({ icons: [withImage] });
      const service = setup({ streamIcons });
      service.setAccount('a1');

      let seen = 0;
      TestBed.runInInjectionContext(() => {
        effect(() => {
          service.thumbSignal();
          seen++;
        });
      });
      TestBed.flushEffects();
      const before = seen;
      await service.refresh('a1');
      TestBed.flushEffects();
      expect(seen).toBeGreaterThan(before);
    });

    it('discards cached thumbs on an account switch', async () => {
      const blob = new Blob(['thumb-bytes']);
      const readStreamIcons = vi.fn().mockResolvedValue({
        icons: [withImage],
        savedAt: 't',
        thumbs: [{ streamId: 's1', imageId: 'image-1', blob }],
      });
      const service = setup({}, { readStreamIcons });
      service.setAccount('a1');
      await service.loadFromCache('a1');
      Object.defineProperty(navigator, 'onLine', {
        value: false,
        configurable: true,
      });
      expect(service.iconImageUrl('s1')).toMatch(/^blob:/);

      service.setAccount('a2');
      expect(service.iconImageUrl('s1')).toBeNull();
      Object.defineProperty(navigator, 'onLine', {
        value: true,
        configurable: true,
      });
    });
  });
});
