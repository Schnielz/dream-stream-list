import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const iconA: StreamIcon = { streamId: 's1', emoji: '🛒', color: 'blue' };
const iconB: StreamIcon = { streamId: 's2', emoji: null, color: 'gray' };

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
    expect(saveStreamIcons).toHaveBeenCalledWith('a1', [iconA]);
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
});
