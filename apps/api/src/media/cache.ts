import { randomBytes } from 'node:crypto';
import { createWriteStream, type WriteStream } from 'node:fs';
import {
  mkdir,
  open,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { ImageVariant } from '@dream-stream/contracts';
import { assertImageAddress, isImageVariant } from './keys.js';

/**
 * Server cache of `media` on the Pi SSD (ADR-31 §7, Phase-0 result: bind
 * volume `dream-stream-media-cache`). Layout:
 * `<root>/<streamId>/<imageId>.<variant>.webp`, purge tombstones
 * `<root>/<streamId>/<imageId>.purged`, temporary files in `<root>/.tmp`.
 * Names come from validated IDs only. Entries appear only via `rename`
 * (never half written); least recently used entries are evicted above the
 * byte limit; tombstones are never evicted. Not a backup.
 */
export interface CacheHit {
  readonly handle: FileHandle;
  readonly size: number;
}

export interface CacheWriter {
  readonly stream: WriteStream;
  /** Inserts the finished file unless a purge tombstone exists. */
  commit(expectedSize: number): Promise<void>;
  discard(): Promise<void>;
}

interface Entry {
  size: number;
  lastAccess: number;
}

const TEMP_DIRECTORY = '.tmp';
const TEMP_MAX_AGE_MILLISECONDS = 60 * 60 * 1_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CACHE_FILE = new RegExp(`^(${UUID})\\.(thumb|full)\\.webp$`, 'u');
const STREAM_DIRECTORY = new RegExp(`^stream-${UUID}$`, 'u');

export class MediaCache {
  private readonly entries = new Map<string, Entry>();
  private total = 0;
  private sequence = 0;

  constructor(
    private readonly root: string,
    private readonly maxBytes: number,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Counts the existing files and removes stale temporary files. */
  async init(): Promise<void> {
    await mkdir(join(this.root, TEMP_DIRECTORY), { recursive: true });
    this.entries.clear();
    this.total = 0;
    for (const directory of await readdir(this.root)) {
      if (!STREAM_DIRECTORY.test(directory)) continue;
      for (const name of await readdir(join(this.root, directory))) {
        if (!CACHE_FILE.test(name)) continue;
        const path = join(this.root, directory, name);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile()) continue;
        this.track(path, info.size, info.mtimeMs);
      }
    }
    await this.removeStaleTemporaryFiles();
    await this.evict();
  }

  async removeStaleTemporaryFiles(): Promise<number> {
    const directory = join(this.root, TEMP_DIRECTORY);
    let removed = 0;
    for (const name of await readdir(directory).catch(() => [])) {
      const path = join(directory, name);
      const info = await stat(path).catch(() => null);
      if (info && this.clock() - info.mtimeMs > TEMP_MAX_AGE_MILLISECONDS) {
        await unlink(path).catch(() => undefined);
        removed++;
      }
    }
    return removed;
  }

  get usedBytes(): number {
    return this.total;
  }

  async isPurged(streamId: string, imageId: string): Promise<boolean> {
    return exists(this.tombstonePath(streamId, imageId));
  }

  /** An open handle survives a concurrent eviction (unlink). */
  async open(
    streamId: string,
    imageId: string,
    variant: ImageVariant,
  ): Promise<CacheHit | null> {
    if (await this.isPurged(streamId, imageId)) return null;
    const path = this.filePath(streamId, imageId, variant);
    let handle: FileHandle;
    try {
      handle = await open(path, 'r');
    } catch {
      return null;
    }
    const info = await handle.stat();
    const entry = this.entries.get(path);
    if (entry) entry.lastAccess = this.clock();
    else this.track(path, info.size, this.clock());
    return { handle, size: info.size };
  }

  writer(
    streamId: string,
    imageId: string,
    variant: ImageVariant,
  ): CacheWriter {
    const target = this.filePath(streamId, imageId, variant);
    const temporary = join(
      this.root,
      TEMP_DIRECTORY,
      `${process.pid}-${++this.sequence}-${randomBytes(6).toString('hex')}`,
    );
    const stream = createWriteStream(temporary, { flags: 'wx' });
    let done = false;
    const discard = async () => {
      done = true;
      stream.destroy();
      await unlink(temporary).catch(() => undefined);
    };
    return {
      stream,
      discard,
      commit: async (expectedSize) => {
        if (done) return;
        done = true;
        await finished(stream);
        const size = (await stat(temporary).catch(() => null))?.size;
        // Purge race (ADR-31 §7): check → rename → check again.
        if (size !== expectedSize || (await this.isPurged(streamId, imageId))) {
          await unlink(temporary).catch(() => undefined);
          return;
        }
        await mkdir(join(this.root, streamId), { recursive: true });
        await rename(temporary, target);
        if (await this.isPurged(streamId, imageId)) {
          await unlink(target).catch(() => undefined);
          return;
        }
        this.track(target, size, this.clock());
        await this.evict();
      },
    };
  }

  async store(
    streamId: string,
    imageId: string,
    variant: ImageVariant,
    data: Buffer,
  ): Promise<void> {
    const writer = this.writer(streamId, imageId, variant);
    writer.stream.end(data);
    await writer.commit(data.length);
  }

  /** Both variants; idempotent. */
  async remove(streamId: string, imageId: string): Promise<void> {
    for (const variant of ['thumb', 'full'] as const) {
      const path = this.filePath(streamId, imageId, variant);
      await unlink(path).catch(() => undefined);
      this.untrack(path);
    }
  }

  /** Written before the objects and cache files of a purge are deleted. */
  async markPurged(streamId: string, imageId: string): Promise<void> {
    await mkdir(join(this.root, streamId), { recursive: true });
    await writeFile(this.tombstonePath(streamId, imageId), '');
  }

  async clearPurged(streamId: string, imageId: string): Promise<void> {
    await unlink(this.tombstonePath(streamId, imageId)).catch(() => undefined);
  }

  private filePath(streamId: string, imageId: string, variant: ImageVariant) {
    assertImageAddress(streamId, imageId);
    if (!isImageVariant(variant)) throw new Error('Unknown image variant.');
    return join(this.root, streamId, `${imageId}.${variant}.webp`);
  }

  private tombstonePath(streamId: string, imageId: string) {
    assertImageAddress(streamId, imageId);
    return join(this.root, streamId, `${imageId}.purged`);
  }

  private track(path: string, size: number, lastAccess: number) {
    this.untrack(path);
    this.entries.set(path, { size, lastAccess });
    this.total += size;
  }

  private untrack(path: string) {
    const entry = this.entries.get(path);
    if (!entry) return;
    this.entries.delete(path);
    this.total -= entry.size;
  }

  private async evict(): Promise<void> {
    while (this.total > this.maxBytes && this.entries.size > 0) {
      let oldest: [string, Entry] | null = null;
      for (const candidate of this.entries)
        if (!oldest || candidate[1].lastAccess < oldest[1].lastAccess)
          oldest = candidate;
      const [path] = oldest!;
      this.untrack(path);
      await unlink(path).catch(() => undefined);
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function finished(stream: WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream.closed) {
      if (stream.errored) reject(stream.errored);
      else resolve();
      return;
    }
    stream.once('close', () =>
      stream.errored ? reject(stream.errored) : resolve(),
    );
    if (!stream.writableEnded) stream.end();
  });
}
