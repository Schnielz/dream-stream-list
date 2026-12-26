import { DELETED_RETENTION_MILLISECONDS } from '../storage/deleted-entries.js';
import type { Storage } from '../storage/index.js';
import type { ImageIdReservations } from './admission.js';
import type { MediaBackend, MediaListedObject } from './media-backend.js';

/** Counts only: never IDs, keys or contents (ADR-31 §8). */
export interface CleanupReport {
  readonly stagedRemoved: number;
  readonly purged: number;
  readonly orphansRemoved: number;
  /** #273: copies of expired item transfer plans removed right away. */
  readonly transferCopiesRemoved: number;
  readonly failures: number;
  readonly objectsWithoutRow: number;
  readonly rowsWithoutObject: number;
}

export interface ImageCleanerOptions {
  readonly storage: Storage;
  readonly media: MediaBackend;
  readonly reservations: ImageIdReservations;
  readonly clock?: { now(): Date };
  readonly log?: (report: Record<string, string | number>) => void;
}

const HOUR = 60 * 60 * 1_000;
export const IMAGE_RETENTION = {
  /** Unattached uploads expire after 24 h. */
  stagedMilliseconds: 24 * HOUR,
  /** E3-A: deleted entries/streams and detached images, 7 days. */
  purgeMilliseconds: DELETED_RETENTION_MILLISECONDS,
  /** Objects without a row (crash between PutObject and commit). */
  orphanMilliseconds: 48 * HOUR,
} as const;

/**
 * The image cleaner of the single API process (ADR-31 §8), at start and
 * hourly. Database statements are short; every call to `media` happens
 * outside any transaction. A failed `media` call leaves the row as it is
 * and the next run retries.
 *
 * Order per case, so that a row never points to missing objects:
 * - expired `staged`: reserve the ID → re-check the row → delete the
 *   objects → delete the row (only if still expired and staged) → release.
 *   While the ID is held, uploads of it get 409 and `attach` /
 *   `createWithImages` refuse it, so no row can point to deleted objects.
 * - purge: delete objects with tombstone (`purge=1`) → mark the row
 *   `purged` (conditions re-checked in the statement).
 * - orphans older than 48 h: reserve → check the `(imageId, streamId)` row
 *   → delete without tombstone → release.
 * - #273 (ADR-34 §4): expired item transfer plans are sealed (never
 *   deleted); their discarded copies are removed best effort, a failure
 *   leaves an orphan for the sweep above.
 */
export class ImageCleaner {
  private readonly clock: { now(): Date };
  private readonly log: (report: Record<string, string | number>) => void;
  private running: Promise<CleanupReport> | null = null;

  constructor(private readonly options: ImageCleanerOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
    this.log = options.log ?? ((report) => console.log(report));
  }

  /** Runs once; a call during a run joins it instead of overlapping. */
  runOnce(): Promise<CleanupReport> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** At start and then hourly; returns the stop function. */
  start(intervalMilliseconds = HOUR): () => void {
    const tick = () => void this.runOnce().catch(() => undefined);
    tick();
    const timer = setInterval(tick, intervalMilliseconds);
    timer.unref();
    return () => clearInterval(timer);
  }

  private async run(): Promise<CleanupReport> {
    const { storage, media, reservations } = this.options;
    const now = this.clock.now();
    const iso = (offset: number) =>
      new Date(now.getTime() - offset).toISOString();
    let stagedRemoved = 0;
    let purged = 0;
    let orphansRemoved = 0;
    let failures = 0;
    let transferCopiesRemoved = 0;

    for (const copy of storage.sealExpiredTransfers(now.toISOString())) {
      if (!reservations.tryReserve(copy.imageId)) continue;
      try {
        await media.remove(copy.streamId, copy.imageId, { purge: false });
        transferCopiesRemoved++;
      } catch {
        failures++;
      } finally {
        reservations.release(copy.imageId);
      }
    }

    const stagedCutoff = iso(IMAGE_RETENTION.stagedMilliseconds);
    for (const image of storage.listExpiredStagedImages(stagedCutoff)) {
      if (!reservations.tryReserve(image.id)) continue;
      try {
        // Re-checked after reserving: an attach may have happened since
        // the listing; from now on attach refuses the reserved ID.
        const current = storage.findImage(image.id);
        if (current?.state !== 'staged' || current.created_at >= stagedCutoff)
          continue;
        try {
          await media.remove(image.stream_id, image.id, { purge: false });
        } catch {
          failures++;
          continue;
        }
        if (storage.deleteExpiredStagedImage(image.id, stagedCutoff))
          stagedRemoved++;
      } finally {
        reservations.release(image.id);
      }
    }

    const purgeCutoff = iso(IMAGE_RETENTION.purgeMilliseconds);
    for (const image of storage.listImagePurgeCandidates(purgeCutoff)) {
      try {
        await media.remove(image.stream_id, image.id, { purge: true });
      } catch {
        failures++;
        continue;
      }
      if (storage.markImagePurged(image.id, purgeCutoff, now.toISOString()))
        purged++;
    }

    let objectsWithoutRow = 0;
    let rowsWithoutObject = 0;
    try {
      const listed: MediaListedObject[] = [];
      let cursor: string | null = null;
      do {
        const page = await media.listObjects(cursor);
        listed.push(...page.objects);
        cursor = page.cursor;
      } while (cursor !== null);
      const orphanCutoff = iso(IMAGE_RETENTION.orphanMilliseconds);
      const present = new Set<string>();
      for (const object of listed) {
        present.add(`${object.streamId}/${object.imageId}`);
        if (storage.imageRowExists(object.imageId, object.streamId)) continue;
        objectsWithoutRow++;
        if (object.lastModified >= orphanCutoff) continue;
        if (!reservations.tryReserve(object.imageId)) continue;
        try {
          // Re-checked after reserving: a commit may have happened since.
          if (storage.imageRowExists(object.imageId, object.streamId)) {
            objectsWithoutRow--;
            continue;
          }
          await media.remove(object.streamId, object.imageId, { purge: false });
          orphansRemoved++;
        } catch {
          failures++;
        } finally {
          reservations.release(object.imageId);
        }
      }
      for (const row of storage.listImagesExpectingObjects())
        if (!present.has(`${row.stream_id}/${row.id}`)) rowsWithoutObject++;
    } catch {
      failures++;
    }

    const report = {
      stagedRemoved,
      purged,
      orphansRemoved,
      transferCopiesRemoved,
      failures,
      objectsWithoutRow,
      rowsWithoutObject,
    };
    this.log({ images: 'cleanup', ...report });
    return report;
  }
}
