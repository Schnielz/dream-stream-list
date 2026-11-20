import { MediaCache } from './media/cache.js';
import { readMediaConfig } from './media/config.js';
import { encodeImage } from './media/encoder.js';
import { S3ObjectStore } from './media/s3-store.js';
import { createMediaServer } from './media/server.js';

// Entry point of the separate `media` container (ADR-31 §6): re-encoding
// with sharp, MinIO access and the Pi cache. Never loaded by the API.
// Configuration errors name the variable only, never a value.
try {
  const config = readMediaConfig(process.env);
  const cache = new MediaCache(config.cacheDirectory, config.cacheMaxBytes);
  await cache.init();
  const store = new S3ObjectStore({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    bucket: config.s3.bucket,
    credentials: {
      accessKeyId: config.s3.accessKeyId,
      secretAccessKey: config.s3.secretAccessKey,
    },
  });
  const server = createMediaServer({
    internalKey: config.internalKey,
    store,
    cache,
    encode: encodeImage,
  });
  const sweep = setInterval(
    () => void cache.removeStaleTemporaryFiles().catch(() => undefined),
    60 * 60 * 1_000,
  );
  sweep.unref();
  server.listen(config.port, config.host, () =>
    console.log({ media: 'listening', port: config.port }),
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      clearInterval(sweep);
      server.close();
      store.close();
    });
} catch (error) {
  console.error({
    media: 'startup_failed',
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exitCode = 1;
}
