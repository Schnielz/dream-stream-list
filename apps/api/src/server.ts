import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildApp } from './app.js';
import { openStorage } from './storage/index.js';

const databasePath = resolve(
  process.env['DREAM_STREAM_DATABASE_PATH'] ?? 'data/dream-stream.sqlite',
);
mkdirSync(dirname(databasePath), { recursive: true });
const app = buildApp({ storage: openStorage({ databasePath }) });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  });
}
try {
  await app.listen({ host: '127.0.0.1', port: 0 });
  console.log(app.server.address());
} catch (error: unknown) {
  console.error(error);
  process.exitCode = 1;
}
