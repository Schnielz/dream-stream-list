import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { MediaCache } from '../apps/api/dist/media/cache.js';
import { encodeImage } from '../apps/api/dist/media/encoder.js';
import { createMediaServer } from '../apps/api/dist/media/server.js';
import { httpMediaBackend } from '../apps/api/dist/images/media-backend.js';

/** Real HTTP media, sharp and disk cache; explicitly FAKE object storage.
 * Isolated synthetic browser data only. No NAS credentials or network access.
 * S3 signatures/policies remain covered by the API suite, not this fixture.
 */
export async function testMedia(directory) {
  const objects = new Map();
  const store = {
    async put(key, body) {
      objects.set(key, Buffer.from(body));
    },
    async get(key) {
      const body = objects.get(key);
      return body ? { body: Readable.from([body]), length: body.length } : null;
    },
    async remove(key) {
      objects.delete(key);
    },
    async list(prefix) {
      return {
        objects: [...objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key, lastModified: new Date().toISOString() })),
        cursor: null,
      };
    },
  };
  const cache = new MediaCache(join(directory, 'media-cache'), 50_000_000);
  await cache.init();
  const internalKey = randomBytes(32).toString('base64url');
  const server = createMediaServer({
    store,
    cache,
    encode: encodeImage,
    internalKey,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    backend: httpMediaBackend(origin, internalKey),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
