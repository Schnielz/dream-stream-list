import { buildApp } from './app.js';

const app = buildApp();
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
