import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderState } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { FolderStateService } from './folder-state';

function setup(api: Partial<ReadApi>, cache: Partial<OfflineCache> = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          readFolderState: vi.fn().mockResolvedValue(null),
          saveFolderState: vi.fn().mockResolvedValue(undefined),
          ...cache,
        },
      },
    ],
  });
  return TestBed.inject(FolderStateService);
}

const empty: FolderState = { revision: '0', folders: [], assignments: [] };

describe('ADR-36: FolderStateService', () => {
  beforeEach(() => localStorage.clear());

  it('starts empty and loads the live state on refresh', async () => {
    const state: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [],
    };
    const folders = vi.fn().mockResolvedValue(state);
    const service = setup({ folders });
    service.setAccount('a1');
    expect(service.state()).toEqual(empty);
    await service.refresh('a1');
    expect(service.state()).toEqual(state);
  });

  it('loads the cached state before the live one, from the right account', async () => {
    const cached: FolderState = {
      revision: '2',
      folders: [{ folderId: 'f1', name: 'Cached', createdAt: 't' }],
      assignments: [],
    };
    const readFolderState = vi
      .fn()
      .mockResolvedValue({ state: cached, savedAt: 't' });
    const service = setup({}, { readFolderState });
    service.setAccount('a1');
    await service.loadFromCache('a1');
    expect(service.state()).toEqual(cached);
    expect(service.loadedFromCache()).toBe(true);
  });

  it('creates a folder and reflects the server state, saving it to the cache', async () => {
    const after: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [],
    };
    const putFolder = vi
      .fn()
      .mockResolvedValue({ status: 200, state: after });
    const saveFolderState = vi.fn().mockResolvedValue(undefined);
    const service = setup({ putFolder }, { saveFolderState });
    service.setAccount('a1');
    await service.putFolder('a1', 'f1', 'Einkauf');
    expect(service.state()).toEqual(after);
    expect(service.lastMutationUnfulfilled()).toBe(false);
    expect(saveFolderState).toHaveBeenCalledWith('a1', after);
  });

  it('adopts the current state on a 409 and flags the wish as unfulfilled', async () => {
    const current: FolderState = {
      revision: '3',
      folders: [{ folderId: 'f1', name: 'Original', createdAt: 't' }],
      assignments: [],
    };
    const putFolder = vi
      .fn()
      .mockResolvedValue({ status: 409, state: current });
    const service = setup({ putFolder });
    service.setAccount('a1');
    await service.putFolder('a1', 'f1', 'Anders');
    expect(service.state()).toEqual(current);
    expect(service.lastMutationUnfulfilled()).toBe(true);
  });

  it('treats an idempotent 200 (already reached) as fulfilled', async () => {
    const already: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [],
    };
    const putFolder = vi
      .fn()
      .mockResolvedValue({ status: 200, state: already });
    const service = setup({ putFolder });
    service.setAccount('a1');
    await service.putFolder('a1', 'f1', 'Einkauf');
    expect(service.lastMutationUnfulfilled()).toBe(false);
  });

  it('drops a mutation result after an account switch', async () => {
    const after: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [],
    };
    let resolve!: (value: { status: number; state: FolderState }) => void;
    const pending = new Promise<{ status: number; state: FolderState }>(
      (r) => {
        resolve = r;
      },
    );
    const putFolder = vi.fn().mockReturnValue(pending);
    const service = setup({ putFolder });
    service.setAccount('a1');
    const putting = service.putFolder('a1', 'f1', 'Einkauf');
    service.setAccount('a2');
    resolve({ status: 200, state: after });
    await putting;
    expect(service.state()).toEqual(empty);
  });

  it('assigns, moves and clears a stream, tracking fulfilment', async () => {
    const assigned: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [{ streamId: 's1', folderId: 'f1' }],
    };
    const cleared: FolderState = { ...assigned, assignments: [] };
    const putFolderAssignment = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, state: assigned })
      .mockResolvedValueOnce({ status: 200, state: cleared });
    const service = setup({ putFolderAssignment });
    service.setAccount('a1');
    await service.assign('a1', 's1', 'f1');
    expect(service.lastMutationUnfulfilled()).toBe(false);
    expect(service.state().assignments).toEqual([
      { streamId: 's1', folderId: 'f1' },
    ]);
    await service.assign('a1', 's1', null);
    expect(service.state().assignments).toEqual([]);
  });

  it('deletes a folder and detects whether the target state was reached', async () => {
    const stillThere: FolderState = {
      revision: '1',
      folders: [{ folderId: 'f1', name: 'Einkauf', createdAt: 't' }],
      assignments: [],
    };
    const deleteFolder = vi
      .fn()
      .mockResolvedValue({ status: 409, state: stillThere });
    const service = setup({ deleteFolder });
    service.setAccount('a1');
    await service.deleteFolder('a1', 'f1');
    expect(service.lastMutationUnfulfilled()).toBe(true);
  });

  it('ignores network and API failures on a background refresh', async () => {
    const service = setup({
      folders: vi.fn().mockRejectedValue(new NetworkFailure(new Error())),
    });
    service.setAccount('a1');
    await expect(service.refresh('a1')).resolves.toBeUndefined();
    const service2 = setup({
      folders: vi.fn().mockRejectedValue(new ApiFailure(401)),
    });
    service2.setAccount('a1');
    await expect(service2.refresh('a1')).resolves.toBeUndefined();
  });
});
