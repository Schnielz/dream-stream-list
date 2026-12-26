import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { Entry } from '@dream-stream/contracts';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { CrossSearch } from './cross-search';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

const entry = (streamId: string): Entry => ({
  entryId: `${streamId}-1`,
  streamId,
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: 'Milch', checked: false },
});
const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00Z',
  role: 'owner' as const,
  revision: '0',
  orderRevision: '0',
});

function setup(options: {
  offline?: boolean;
  archived?: string[];
  cached?: string[];
}) {
  const search = vi.fn(() => Promise.resolve({ hits: [], truncated: false }));
  const cache = new TransferCacheDouble();
  cache.readArchivedStreams.mockResolvedValue(
    options.archived
      ? { streamIds: options.archived, savedAt: '2030-01-03T00:00:00Z' }
      : null,
  );
  const readEntries = vi.fn((_account: string, streamId: string) =>
    Promise.resolve(
      options.cached?.includes(streamId)
        ? { entries: [entry(streamId)], savedAt: '2030-01-02T00:00:00Z' }
        : null,
    ),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: { search } },
      { provide: OfflineCache, useValue: { ...cache, readEntries } },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([
    stream('home', 'Einkauf'),
    stream('old', ''),
    stream('third', ''),
  ]);
  if (options.offline) session.offlineSince.set('2030-01-04T00:00:00Z');
  return { service: TestBed.inject(CrossSearch), search, readEntries };
}

describe('ADR-40: cross-stream search and the archive', () => {
  it('asks the server without the archive by default, or for the archive only', async () => {
    const t = setup({});
    await t.service.search('milch');
    expect(t.search).toHaveBeenLastCalledWith('milch', 'exclude');
    await t.service.search('milch', 'only');
    expect(t.search).toHaveBeenLastCalledWith('milch', 'only');
  });

  it('filters offline by the cached archive and keeps the fallback names', async () => {
    const t = setup({
      offline: true,
      archived: ['old'],
      cached: ['home', 'old'],
    });
    const excluded = await t.service.search('milch');
    expect(excluded).toMatchObject({ kind: 'offline', missing: 1 });
    expect(
      excluded.kind === 'offline' && excluded.hits.map((h) => h.streamName),
    ).toEqual(['Einkauf']);
    const only = await t.service.search('milch', 'only');
    expect(only).toMatchObject({ kind: 'offline', missing: 0 });
    // Index 1 of the full list, not 0 of the filtered one.
    expect(
      only.kind === 'offline' && only.hits.map((h) => h.streamName),
    ).toEqual(['Stream 2']);
  });

  it('answers an empty result when no stream is in the chosen mode', async () => {
    const t = setup({ offline: true, archived: [], cached: ['home'] });
    expect(await t.service.search('milch', 'only')).toEqual({
      kind: 'offline',
      hits: [],
      truncated: false,
      savedAt: '2030-01-03T00:00:00Z',
      missing: 0,
    });
    expect(t.readEntries).not.toHaveBeenCalled();
  });

  it('still answers no-cache when the chosen streams have no copy', async () => {
    const t = setup({ offline: true, archived: ['old'], cached: ['home'] });
    expect(await t.service.search('milch', 'only')).toEqual({
      kind: 'no-cache',
    });
  });
});
