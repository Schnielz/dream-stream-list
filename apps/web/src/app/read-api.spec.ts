import { afterEach, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('bounds an entry read and rejects when its timeout aborts the request', async () => {
  const controller = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(controller.signal);
  const fetchMock = vi.fn(
    (_path: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          // Fetch rejects with the signal's reason, which can be any value.
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          reject(init.signal?.reason),
        );
      }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const request = new ReadApi().entries('stream');
  expect(timeout).toHaveBeenCalledWith(10000);
  // ADR-30 Phase 2: the scoped read comes first (classic only after 404),
  // #232: with the creators opt-in.
  expect(fetchMock).toHaveBeenCalledWith(
    '/v1/streams/stream/scoped-entries?include=creators',
    expect.objectContaining({ signal: controller.signal }),
  );
  const rejected = expect(request).rejects.toBeDefined();
  controller.abort();
  await rejected;
});
