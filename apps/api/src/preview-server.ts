import { createPreviewServer } from './link-preview/preview-server.js';

// Entry point of the separate link-preview container (ADR-25).
const port = Number(process.env['DREAM_STREAM_PREVIEW_PORT'] ?? '3001');
const host = process.env['DREAM_STREAM_PREVIEW_HOST'] ?? '0.0.0.0';
const server = createPreviewServer();
server.listen(port, host, () => console.log({ preview: server.address() }));
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => server.close());
