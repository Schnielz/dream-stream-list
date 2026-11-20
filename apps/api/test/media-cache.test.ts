import { randomUUID } from 'node:crypto';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MediaCache } from '../src/media/cache.js';

/** ADR-31 §7: the Pi cache of `media` on a real directory. */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function directory() {
  const path = mkdtempSync(join(tmpdir(), 'dream-stream-cache-'));
  cleanups.push(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const bytes = (size: number, fill = 1) => Buffer.alloc(size, fill);

describe('media cache', () => {
  it('never shows half-written entries and drops a short write', async () => {
    const root = directory();
    const cache = new MediaCache(root, 10_000);
    await cache.init();
    const stream = `stream-${randomUUID()}`;
    const image = randomUUID();
    const writer = cache.writer(stream, image, 'full');
    writer.stream.write(bytes(500));
    expect(await cache.open(stream, image, 'full')).toBeNull();
    writer.stream.end(bytes(100));
    await writer.commit(700); // announced 700, got 600
    expect(await cache.open(stream, image, 'full')).toBeNull();
    expect(readdirSync(join(root, '.tmp'))).toEqual([]);
    await cache.store(stream, image, 'full', bytes(600));
    const hit = await cache.open(stream, image, 'full');
    expect(hit?.size).toBe(600);
    await hit?.handle.close();
  });

  it('evicts the least recently used entries above the limit and counts existing files at start', async () => {
    const root = directory();
    let now = 1_000;
    const cache = new MediaCache(root, 2_500, () => now);
    await cache.init();
    const stream = `stream-${randomUUID()}`;
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    await cache.store(stream, a, 'thumb', bytes(1_000));
    now++;
    await cache.store(stream, b, 'thumb', bytes(1_000));
    now++;
    await (await cache.open(stream, a, 'thumb'))?.handle.close(); // a is fresher now
    now++;
    await cache.store(stream, c, 'thumb', bytes(1_000));
    expect(cache.usedBytes).toBe(2_000);
    expect(readdirSync(join(root, stream)).sort()).toEqual(
      [`${a}.thumb.webp`, `${c}.thumb.webp`].sort(),
    );
    const restarted = new MediaCache(root, 2_500);
    await restarted.init();
    expect(restarted.usedBytes).toBe(2_000);
  });

  it('removes stale temporary files older than one hour only', async () => {
    const root = directory();
    const cache = new MediaCache(root, 10_000);
    await cache.init();
    const old = join(root, '.tmp', 'old');
    const fresh = join(root, '.tmp', 'fresh');
    writeFileSync(old, 'x');
    writeFileSync(fresh, 'x');
    const twoHoursAgo = (Date.now() - 2 * 60 * 60 * 1_000) / 1_000;
    utimesSync(old, twoHoursAgo, twoHoursAgo);
    expect(await cache.removeStaleTemporaryFiles()).toBe(1);
    expect(readdirSync(join(root, '.tmp'))).toEqual(['fresh']);
  });

  it('keeps no cache file after a purge in either interleaving (check → rename → check)', async () => {
    const root = directory();
    const cache = new MediaCache(root, 10_000);
    await cache.init();
    const stream = `stream-${randomUUID()}`;

    // Purge (tombstone + remove) completes before the late commit.
    const late = randomUUID();
    const lateWriter = cache.writer(stream, late, 'full');
    lateWriter.stream.end(bytes(300));
    await cache.markPurged(stream, late);
    await cache.remove(stream, late);
    await lateWriter.commit(300);
    expect(await cache.open(stream, late, 'full')).toBeNull();

    // Tombstone appears between rename and the second check.
    const racing = randomUUID();
    const racingWriter = cache.writer(stream, racing, 'full');
    racingWriter.stream.end(bytes(300));
    const commit = racingWriter.commit(300);
    await cache.markPurged(stream, racing);
    await commit;
    await cache.remove(stream, racing);
    expect(readdirSync(join(root, stream)).sort()).toEqual(
      [`${late}.purged`, `${racing}.purged`].sort(),
    );
    expect(cache.usedBytes).toBe(0);
  });

  it('drops the renamed file when a whole purge runs between the first check and the rename', async () => {
    const root = directory();
    const cache = new MediaCache(root, 10_000);
    await cache.init();
    const stream = `stream-${randomUUID()}`;
    const image = randomUUID();
    const writer = cache.writer(stream, image, 'full');
    writer.stream.end(bytes(300));
    // Deterministic interleaving: the first check passes, then the purge
    // (tombstone + remove) completes before `rename`; only the second
    // check after `rename` can catch the file.
    const isPurged = cache.isPurged.bind(cache);
    let checks = 0;
    vi.spyOn(cache, 'isPurged').mockImplementation(async (...args) => {
      const purged = await isPurged(...args);
      if (++checks === 1) {
        expect(purged).toBe(false);
        await cache.markPurged(stream, image);
        await cache.remove(stream, image);
      }
      return purged;
    });
    await writer.commit(300);
    vi.restoreAllMocks();
    expect(readdirSync(join(root, stream))).toEqual([`${image}.purged`]);
    expect(checks).toBe(2);
    expect(await cache.open(stream, image, 'full')).toBeNull();
    expect(cache.usedBytes).toBe(0);
  });

  it('never evicts a tombstone and keys entries by stream (no cross-stream hit)', async () => {
    const root = directory();
    const cache = new MediaCache(root, 1_000);
    await cache.init();
    const [s1, s2] = [`stream-${randomUUID()}`, `stream-${randomUUID()}`];
    const image = randomUUID();
    await cache.markPurged(s1, image);
    await cache.store(s2, image, 'thumb', bytes(900));
    await cache.store(s2, randomUUID(), 'thumb', bytes(900));
    expect(await cache.isPurged(s1, image)).toBe(true);
    expect(await cache.open(s1, image, 'thumb')).toBeNull();
    expect(() => cache.writer('../x', image, 'thumb')).toThrow();
  });
});
