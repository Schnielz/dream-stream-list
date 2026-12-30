import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type {
  StreamPreview,
  StreamPreviewsResponse,
} from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { StreamPreviewState } from './stream-preview-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  const saveStreamPreviews = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readStreamPreviews: vi.fn().mockResolvedValue(null),
          saveStreamPreviews,
          ...cache,
        },
      },
    ],
  });
  const state = TestBed.inject(StreamPreviewState);
  state.setAccount('a');
  return { state, saveStreamPreviews };
}

const preview = (streamId: string, openCount = 1): StreamPreview => ({
  streamId,
  openCount,
  last: { text: 'Milk', by: null },
});
const answer = (...previews: StreamPreview[]): StreamPreviewsResponse => ({
  previews,
});
function deferred() {
  let resolve!: (value: StreamPreviewsResponse) => void;
  const promise = new Promise<StreamPreviewsResponse>(
    (done) => (resolve = done),
  );
  return { promise, resolve };
}
const ids = (state: StreamPreviewState) => [...state.previews().keys()];

describe('ADR-45: StreamPreviewState', () => {
  it('maps the answer by stream and saves it to the cache', async () => {
    const t = setup({
      streamPreviews: vi.fn().mockResolvedValue(answer(preview('s1', 3))),
    });
    await t.state.refresh('a');
    expect(t.state.previews().get('s1')).toEqual(preview('s1', 3));
    expect(t.saveStreamPreviews).toHaveBeenCalledWith('a', [preview('s1', 3)]);
  });

  it('keeps the same map when nothing changed', async () => {
    const t = setup({
      streamPreviews: vi.fn(() => Promise.resolve(answer(preview('s1')))),
    });
    await t.state.refresh('a');
    const first = t.state.previews();
    await t.state.refresh('a');
    expect(t.state.previews()).toBe(first);
  });

  it('keeps the last state on failures and invalid answers', async () => {
    const streamPreviews = vi
      .fn()
      .mockResolvedValueOnce(answer(preview('s1')))
      .mockRejectedValueOnce(new NetworkFailure(undefined))
      .mockRejectedValueOnce(new ApiFailure(500))
      .mockResolvedValueOnce({ previews: [{ streamId: 's2' }] });
    const t = setup({ streamPreviews });
    for (let i = 0; i < 4; i++) await t.state.refresh('a');
    expect(streamPreviews).toHaveBeenCalledTimes(4);
    expect(ids(t.state)).toEqual(['s1']);
  });

  it('shows the cache until the server answers, never over it', async () => {
    const readStreamPreviews = vi
      .fn()
      .mockResolvedValue({ previews: [preview('cached')], savedAt: 't' });
    const t = setup(
      {
        streamPreviews: vi.fn().mockResolvedValue(answer(preview('live'))),
      },
      { readStreamPreviews },
    );
    await t.state.loadFromCache('a');
    expect(ids(t.state)).toEqual(['cached']);
    await t.state.refresh('a');
    await t.state.loadFromCache('a');
    expect(ids(t.state)).toEqual(['live']);
  });

  it('runs one request at a time plus one follow-up', async () => {
    const first = deferred();
    const second = deferred();
    const streamPreviews = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const t = setup({ streamPreviews });
    const done = t.state.refresh('a');
    void t.state.refresh('a');
    void t.state.refresh('a');
    expect(streamPreviews).toHaveBeenCalledTimes(1);
    first.resolve(answer(preview('s1')));
    await vi.waitFor(() => expect(streamPreviews).toHaveBeenCalledTimes(2));
    expect(ids(t.state)).toEqual(['s1']);
    second.resolve(answer(preview('s2')));
    await done;
    expect(streamPreviews).toHaveBeenCalledTimes(2);
    expect(ids(t.state)).toEqual(['s2']);
  });

  it('drops a late answer and its follow-up after an account switch', async () => {
    const old = deferred();
    const streamPreviews = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(answer(preview('new')));
    const t = setup({ streamPreviews });
    const stale = t.state.refresh('a');
    void t.state.refresh('a');
    t.state.setAccount('b');
    expect(ids(t.state)).toEqual([]);
    await t.state.refresh('b');
    old.resolve(answer(preview('old')));
    await stale;
    expect(ids(t.state)).toEqual(['new']);
    expect(streamPreviews).toHaveBeenCalledTimes(2);
    expect(t.saveStreamPreviews).toHaveBeenCalledExactlyOnceWith('b', [
      preview('new'),
    ]);
    await t.state.refresh('a');
    expect(streamPreviews).toHaveBeenCalledTimes(2);
  });
});
