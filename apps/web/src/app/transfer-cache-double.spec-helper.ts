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
}
