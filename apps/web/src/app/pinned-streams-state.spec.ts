import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { PinnedStreamsState } from './pinned-streams-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  const savePinnedStreams = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readPinnedStreams: vi.fn().mockResolvedValue(null),
          savePinnedStreams,
          ...cache,
        },
      },
    ],
  });
  return { state: TestBed.inject(PinnedStreamsState), savePinnedStreams };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
type Response = { streamIds: string[] };
const ids = (state: PinnedStreamsState) => [...state.pinnedIds()];

describe('ADR-44: PinnedStreamsState', () => {
  it('loads the live list on refresh and saves it to the cache', async () => {
    const t = setup({
      pinnedStreams: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    expect(ids(t.state)).toEqual([]);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.savePinnedStreams).toHaveBeenCalledWith('a', ['s1']);
  });

  it('keeps the same set when a refresh brings the same IDs', async () => {
    const t = setup({
      pinnedStreams: vi
        .fn()
        .mockResolvedValueOnce({ streamIds: ['s1', 's2'] })
        .mockResolvedValueOnce({ streamIds: ['s2', 's1'] })
        .mockResolvedValueOnce({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    await t.state.refresh('a');
    const first = t.state.pinnedIds();
    await t.state.refresh('a');
    expect(t.state.pinnedIds()).toBe(first);
    expect(t.savePinnedStreams).toHaveBeenCalledTimes(2);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });

  it('shows the cached list until the server answers', async () => {
    const t = setup(
      {},
      {
        readPinnedStreams: vi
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
      { pinnedStreams: vi.fn().mockResolvedValue({ streamIds: [] }) },
      { readPinnedStreams: vi.fn().mockReturnValue(cached.promise) },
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
    const putPinnedStream = vi.fn().mockReturnValue(answer.promise);
    const t = setup({ putPinnedStream });
    t.state.setAccount('a');
    const writing = t.state.setPinned('a', 's1', true);
    await Promise.resolve();
    expect(putPinnedStream).toHaveBeenCalledWith('s1', true);
    expect(ids(t.state)).toEqual([]);
    answer.resolve({ streamIds: ['s1'] });
    await writing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.savePinnedStreams).toHaveBeenCalledWith('a', ['s1']);
  });

  it.each([new ApiFailure(409), new NetworkFailure(new Error('down'))])(
    'keeps the state and reports the failure of a write (%s)',
    async (failure) => {
      const t = setup({
        putPinnedStream: vi.fn().mockRejectedValue(failure),
      });
      t.state.setAccount('a');
      await expect(t.state.setPinned('a', 's1', true)).rejects.toBe(failure);
      expect(ids(t.state)).toEqual([]);
      expect(t.savePinnedStreams).not.toHaveBeenCalled();
    },
  );

  it('does not let a refresh that started before a write overwrite it', async () => {
    const stale = deferred<Response>();
    const t = setup({
      pinnedStreams: vi.fn().mockReturnValue(stale.promise),
      putPinnedStream: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    await t.state.setPinned('a', 's1', true);
    stale.resolve({ streamIds: [] });
    await refreshing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.savePinnedStreams).toHaveBeenCalledTimes(1);
  });

  it('sends writes one after another so an older answer cannot win', async () => {
    const first = deferred<Response>();
    const putPinnedStream = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ streamIds: ['s1', 's2'] });
    const t = setup({ putPinnedStream });
    t.state.setAccount('a');
    const one = t.state.setPinned('a', 's1', true);
    const two = t.state.setPinned('a', 's2', true);
    await Promise.resolve();
    expect(putPinnedStream).toHaveBeenCalledTimes(1);
    first.resolve({ streamIds: ['s1'] });
    await Promise.all([one, two]);
    expect(ids(t.state)).toEqual(['s1', 's2']);
  });

  it('drops answers and queued writes of an account that is no longer current', async () => {
    const listed = deferred<Response>();
    const written = deferred<Response>();
    const putPinnedStream = vi.fn().mockReturnValue(written.promise);
    const t = setup({
      pinnedStreams: vi.fn().mockReturnValue(listed.promise),
      putPinnedStream,
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    const writing = t.state.setPinned('a', 's1', true);
    const queued = t.state.setPinned('a', 's2', true);
    await Promise.resolve();
    t.state.setAccount('b');
    listed.resolve({ streamIds: ['s0'] });
    written.resolve({ streamIds: ['s1'] });
    await Promise.all([refreshing, writing, queued]);
    expect(ids(t.state)).toEqual([]);
    expect(t.savePinnedStreams).not.toHaveBeenCalled();
    // The queued write would have gone out with account b's session.
    expect(putPinnedStream).toHaveBeenCalledTimes(1);
  });

  it('keeps the state when a refresh fails or answers something else', async () => {
    const pinnedStreams = vi
      .fn()
      .mockResolvedValueOnce({ streamIds: ['s1'] })
      .mockRejectedValueOnce(new ApiFailure(500))
      .mockResolvedValueOnce({});
    const t = setup({ pinnedStreams });
    t.state.setAccount('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });
});
