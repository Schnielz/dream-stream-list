import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { HiddenOpenCountsState } from './hidden-open-counts-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  const saveHiddenOpenCounts = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readHiddenOpenCounts: vi.fn().mockResolvedValue(null),
          saveHiddenOpenCounts,
          ...cache,
        },
      },
    ],
  });
  return { state: TestBed.inject(HiddenOpenCountsState), saveHiddenOpenCounts };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
type Response = { streamIds: string[] };
const ids = (state: HiddenOpenCountsState) => [...state.hiddenIds()];

describe('ADR-46: HiddenOpenCountsState', () => {
  it('loads the live list on refresh and saves it to the cache', async () => {
    const t = setup({
      hiddenOpenCounts: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    expect(ids(t.state)).toEqual([]);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveHiddenOpenCounts).toHaveBeenCalledWith('a', ['s1']);
  });

  it('keeps the same set when a refresh brings the same IDs', async () => {
    const t = setup({
      hiddenOpenCounts: vi
        .fn()
        .mockResolvedValueOnce({ streamIds: ['s1', 's2'] })
        .mockResolvedValueOnce({ streamIds: ['s2', 's1'] })
        .mockResolvedValueOnce({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    await t.state.refresh('a');
    const first = t.state.hiddenIds();
    await t.state.refresh('a');
    expect(t.state.hiddenIds()).toBe(first);
    expect(t.saveHiddenOpenCounts).toHaveBeenCalledTimes(2);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });

  it('shows the cached list until the server answers', async () => {
    const t = setup(
      {},
      {
        readHiddenOpenCounts: vi
          .fn()
          .mockResolvedValue({ streamIds: ['s1'], savedAt: 't' }),
      },
    );
    t.state.setAccount('a');
    await t.state.loadFromCache('a');
    expect(ids(t.state)).toEqual(['s1']);
  });

  it('ignores a cache read that finishes after a server answer', async () => {
    const cached = deferred<{ streamIds: string[]; savedAt: string }>();
    const t = setup(
      { hiddenOpenCounts: vi.fn().mockResolvedValue({ streamIds: [] }) },
      { readHiddenOpenCounts: vi.fn().mockReturnValue(cached.promise) },
    );
    t.state.setAccount('a');
    const loading = t.state.loadFromCache('a');
    await t.state.refresh('a');
    cached.resolve({ streamIds: ['old'], savedAt: 't' });
    await loading;
    expect(ids(t.state)).toEqual([]);
  });

  it('changes the state only after the server confirmed', async () => {
    const answer = deferred<Response>();
    const putHiddenOpenCount = vi.fn().mockReturnValue(answer.promise);
    const t = setup({ putHiddenOpenCount });
    t.state.setAccount('a');
    const writing = t.state.setHidden('a', 's1', true);
    await Promise.resolve();
    expect(putHiddenOpenCount).toHaveBeenCalledWith('s1', true);
    expect(ids(t.state)).toEqual([]);
    answer.resolve({ streamIds: ['s1'] });
    await writing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveHiddenOpenCounts).toHaveBeenCalledWith('a', ['s1']);
  });

  it.each([new ApiFailure(404), new NetworkFailure(new Error('down'))])(
    'keeps the state and reports the failure of a write (%s)',
    async (failure) => {
      const t = setup({
        putHiddenOpenCount: vi.fn().mockRejectedValue(failure),
      });
      t.state.setAccount('a');
      await expect(t.state.setHidden('a', 's1', true)).rejects.toBe(failure);
      expect(ids(t.state)).toEqual([]);
      expect(t.saveHiddenOpenCounts).not.toHaveBeenCalled();
    },
  );

  it('does not let a refresh that started before a write overwrite it', async () => {
    const stale = deferred<Response>();
    const t = setup({
      hiddenOpenCounts: vi.fn().mockReturnValue(stale.promise),
      putHiddenOpenCount: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    await t.state.setHidden('a', 's1', true);
    stale.resolve({ streamIds: [] });
    await refreshing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveHiddenOpenCounts).toHaveBeenCalledTimes(1);
  });

  it('sends writes one after another so an older answer cannot win', async () => {
    const first = deferred<Response>();
    const putHiddenOpenCount = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ streamIds: ['s1', 's2'] });
    const t = setup({ putHiddenOpenCount });
    t.state.setAccount('a');
    const one = t.state.setHidden('a', 's1', true);
    const two = t.state.setHidden('a', 's2', true);
    await Promise.resolve();
    expect(putHiddenOpenCount).toHaveBeenCalledTimes(1);
    first.resolve({ streamIds: ['s1'] });
    await Promise.all([one, two]);
    expect(ids(t.state)).toEqual(['s1', 's2']);
  });

  it('drops answers and queued writes of an account that is no longer current', async () => {
    const listed = deferred<Response>();
    const written = deferred<Response>();
    const putHiddenOpenCount = vi.fn().mockReturnValue(written.promise);
    const t = setup({
      hiddenOpenCounts: vi.fn().mockReturnValue(listed.promise),
      putHiddenOpenCount,
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    const writing = t.state.setHidden('a', 's1', true);
    const queued = t.state.setHidden('a', 's2', true);
    await Promise.resolve();
    t.state.setAccount('b');
    listed.resolve({ streamIds: ['s0'] });
    written.resolve({ streamIds: ['s1'] });
    await Promise.all([refreshing, writing, queued]);
    expect(ids(t.state)).toEqual([]);
    expect(t.saveHiddenOpenCounts).not.toHaveBeenCalled();
    // The queued write would have gone out with account b's session.
    expect(putHiddenOpenCount).toHaveBeenCalledTimes(1);
  });

  it('keeps the state when a refresh fails or answers something else', async () => {
    const hiddenOpenCounts = vi
      .fn()
      .mockResolvedValueOnce({ streamIds: ['s1'] })
      .mockRejectedValueOnce(new ApiFailure(500))
      .mockResolvedValueOnce({});
    const t = setup({ hiddenOpenCounts });
    t.state.setAccount('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });

  it.each([new ApiFailure(500), new NetworkFailure(new Error('down'))])(
    'asks for a catch-up after a failed read until one succeeds (%s)',
    async (failure) => {
      const t = setup({
        hiddenOpenCounts: vi
          .fn()
          .mockRejectedValueOnce(failure)
          .mockResolvedValueOnce({ streamIds: ['s1'] }),
      });
      t.state.setAccount('a');
      expect(t.state.needsRetry).toBe(false);
      await t.state.refresh('a');
      expect(t.state.needsRetry).toBe(true);
      await t.state.refresh('a');
      expect(t.state.needsRetry).toBe(false);
      expect(ids(t.state)).toEqual(['s1']);
    },
  );

  it('forgets a failed read on an account switch', async () => {
    const t = setup({
      hiddenOpenCounts: vi.fn().mockRejectedValue(new ApiFailure(500)),
    });
    t.state.setAccount('a');
    await t.state.refresh('a');
    t.state.setAccount('b');
    expect(t.state.needsRetry).toBe(false);
  });
});
