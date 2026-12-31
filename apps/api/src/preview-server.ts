import { parseInternalHosts } from './link-preview/internal-hosts.js';
import { createPreviewServer } from './link-preview/preview-server.js';
import { PreviewService } from './link-preview/preview-service.js';
import { createSafeFetch } from './link-preview/safe-fetch.js';

// Entry point of the separate link-preview container (ADR-25).
const port = Number(process.env['DREAM_STREAM_PREVIEW_PORT'] ?? '3001');
const host = process.env['DREAM_STREAM_PREVIEW_HOST'] ?? '0.0.0.0';
// Exact host names that may resolve to private addresses (#435); an invalid
// value stops the process here.
const internalHosts = parseInternalHosts(
  process.env['DREAM_STREAM_PREVIEW_INTERNAL_HOSTS'],
);
const server = createPreviewServer(
  new PreviewService({ fetcher: createSafeFetch(internalHosts) }),
);
server.listen(port, host, () => console.log({ preview: server.address() }));
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => server.close());
