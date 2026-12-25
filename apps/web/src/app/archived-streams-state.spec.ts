import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { ArchivedStreamsState } from './archived-streams-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  const saveArchivedStreams = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readArchivedStreams: vi.fn().mockResolvedValue(null),
          saveArchivedStreams,
          ...cache,
        },
      },
    ],
  });
  return { state: TestBed.inject(ArchivedStreamsState), saveArchivedStreams };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
type Response = { streamIds: string[] };
const ids = (state: ArchivedStreamsState) => [...state.archivedIds()];

describe('ADR-40: ArchivedStreamsState', () => {
  it('loads the live list on refresh and saves it to the cache', async () => {
    const t = setup({
      archivedStreams: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    expect(ids(t.state)).toEqual([]);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveArchivedStreams).toHaveBeenCalledWith('a', ['s1']);
  });

  it('keeps the same set when a refresh brings the same IDs', async () => {
    const t = setup({
      archivedStreams: vi
        .fn()
        .mockResolvedValueOnce({ streamIds: ['s1', 's2'] })
        .mockResolvedValueOnce({ streamIds: ['s2', 's1'] })
        .mockResolvedValueOnce({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    await t.state.refresh('a');
    const first = t.state.archivedIds();
    await t.state.refresh('a');
    expect(t.state.archivedIds()).toBe(first);
    expect(t.saveArchivedStreams).toHaveBeenCalledTimes(2);
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });

  it('shows the cached list until the server answers', async () => {
    const t = setup(
      {},
      {
        readArchivedStreams: vi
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
      { archivedStreams: vi.fn().mockResolvedValue({ streamIds: [] }) },
      { readArchivedStreams: vi.fn().mockReturnValue(cached.promise) },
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
    const putArchivedStream = vi.fn().mockReturnValue(answer.promise);
    const t = setup({ putArchivedStream });
    t.state.setAccount('a');
    const writing = t.state.setArchived('a', 's1', true);
    await Promise.resolve();
    expect(putArchivedStream).toHaveBeenCalledWith('s1', true);
    expect(ids(t.state)).toEqual([]);
    answer.resolve({ streamIds: ['s1'] });
    await writing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveArchivedStreams).toHaveBeenCalledWith('a', ['s1']);
  });

  it.each([new ApiFailure(409), new NetworkFailure(new Error('down'))])(
    'keeps the state and reports the failure of a write (%s)',
    async (failure) => {
      const t = setup({
        putArchivedStream: vi.fn().mockRejectedValue(failure),
      });
      t.state.setAccount('a');
      await expect(t.state.setArchived('a', 's1', true)).rejects.toBe(failure);
      expect(ids(t.state)).toEqual([]);
      expect(t.saveArchivedStreams).not.toHaveBeenCalled();
    },
  );

  it('does not let a refresh that started before a write overwrite it', async () => {
    const stale = deferred<Response>();
    const t = setup({
      archivedStreams: vi.fn().mockReturnValue(stale.promise),
      putArchivedStream: vi.fn().mockResolvedValue({ streamIds: ['s1'] }),
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    await t.state.setArchived('a', 's1', true);
    stale.resolve({ streamIds: [] });
    await refreshing;
    expect(ids(t.state)).toEqual(['s1']);
    expect(t.saveArchivedStreams).toHaveBeenCalledTimes(1);
  });

  it('sends writes one after another so an older answer cannot win', async () => {
    const first = deferred<Response>();
    const putArchivedStream = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ streamIds: ['s1', 's2'] });
    const t = setup({ putArchivedStream });
    t.state.setAccount('a');
    const one = t.state.setArchived('a', 's1', true);
    const two = t.state.setArchived('a', 's2', true);
    await Promise.resolve();
    expect(putArchivedStream).toHaveBeenCalledTimes(1);
    first.resolve({ streamIds: ['s1'] });
    await Promise.all([one, two]);
    expect(ids(t.state)).toEqual(['s1', 's2']);
  });

  it('drops answers and queued writes of an account that is no longer current', async () => {
    const listed = deferred<Response>();
    const written = deferred<Response>();
    const putArchivedStream = vi.fn().mockReturnValue(written.promise);
    const t = setup({
      archivedStreams: vi.fn().mockReturnValue(listed.promise),
      putArchivedStream,
    });
    t.state.setAccount('a');
    const refreshing = t.state.refresh('a');
    const writing = t.state.setArchived('a', 's1', true);
    const queued = t.state.setArchived('a', 's2', true);
    await Promise.resolve();
    t.state.setAccount('b');
    listed.resolve({ streamIds: ['s0'] });
    written.resolve({ streamIds: ['s1'] });
    await Promise.all([refreshing, writing, queued]);
    expect(ids(t.state)).toEqual([]);
    expect(t.saveArchivedStreams).not.toHaveBeenCalled();
    // The queued write would have gone out with account b's session.
    expect(putArchivedStream).toHaveBeenCalledTimes(1);
  });

  it('keeps the state when a refresh fails or answers something else', async () => {
    const archivedStreams = vi
      .fn()
      .mockResolvedValueOnce({ streamIds: ['s1'] })
      .mockRejectedValueOnce(new ApiFailure(500))
      .mockResolvedValueOnce({});
    const t = setup({ archivedStreams });
    t.state.setAccount('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    await t.state.refresh('a');
    expect(ids(t.state)).toEqual(['s1']);
  });
});
