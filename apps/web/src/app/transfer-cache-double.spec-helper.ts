import { signal } from '@angular/core';
import { vi } from 'vitest';
import type { OfflineCache } from './offline-cache';

/** In-memory boundary for state tests. Actual IndexedDB runs in Chromium. */
export class TransferCacheDouble {
  changes = signal(0);
  captureTicket = vi.fn<OfflineCache['captureTicket']>(() =>
    Promise.resolve(null),
  );
  ticketValid = vi.fn<OfflineCache['ticketValid']>(() => Promise.resolve(true));
  transferFenceCreate = vi.fn<OfflineCache['transferFenceCreate']>(() =>
    Promise.resolve(true),
  );
  transferFenceRead = vi.fn<OfflineCache['transferFenceRead']>(() =>
    Promise.resolve(null),
  );
  transferFenceMark = vi.fn<OfflineCache['transferFenceMark']>(() =>
    Promise.resolve(true),
  );
  transferFenceSettle = vi.fn<OfflineCache['transferFenceSettle']>(() =>
    Promise.resolve(true),
  );
  /** ADR-36 (#283 part 2): folder overview read cache. */
  readFolderState = vi.fn<OfflineCache['readFolderState']>(() =>
    Promise.resolve(null),
  );
  saveFolderState = vi.fn<OfflineCache['saveFolderState']>(() =>
    Promise.resolve(),
  );
  /** ADR-40 (#284): archive state read cache. */
  readArchivedStreams = vi.fn<OfflineCache['readArchivedStreams']>(() =>
    Promise.resolve(null),
  );
  saveArchivedStreams = vi.fn<OfflineCache['saveArchivedStreams']>(() =>
    Promise.resolve(),
  );
  /** ADR-44 (#391): pin state read cache. */
  readPinnedStreams = vi.fn<OfflineCache['readPinnedStreams']>(() =>
    Promise.resolve(null),
  );
  savePinnedStreams = vi.fn<OfflineCache['savePinnedStreams']>(() =>
    Promise.resolve(),
  );
  /** ADR-46 (#432): hidden open count read cache. */
  readHiddenOpenCounts = vi.fn<OfflineCache['readHiddenOpenCounts']>(() =>
    Promise.resolve(null),
  );
  saveHiddenOpenCounts = vi.fn<OfflineCache['saveHiddenOpenCounts']>(() =>
    Promise.resolve(),
  );
  /** ADR-45 (#420): stream preview read cache. */
  readStreamPreviews = vi.fn<OfflineCache['readStreamPreviews']>(() =>
    Promise.resolve(null),
  );
  saveStreamPreviews = vi.fn<OfflineCache['saveStreamPreviews']>(() =>
    Promise.resolve(),
  );
  /** ADR-38 (#282 PR 1): shared stream icons read cache. */
  readStreamIcons = vi.fn<OfflineCache['readStreamIcons']>(() =>
    Promise.resolve(null),
  );
  saveStreamIcons = vi.fn<OfflineCache['saveStreamIcons']>(() =>
    Promise.resolve(),
  );
}
