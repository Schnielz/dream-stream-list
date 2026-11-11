import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { FetchRefused } from './safe-fetch.js';
import { PreviewService } from './preview-service.js';

/**
 * Internal HTTP endpoint of the preview container. Reachable only on the
 * internal Docker network by the API; it never sees account data, only URLs.
 */
export function createPreviewServer(service = new PreviewService()) {
  return http.createServer((request, response) => {
    void handle(service, request, response).catch(() => {
      if (!response.headersSent) send(response, 500, { error: 'internal' });
      else response.destroy();
    });
  });
}

async function handle(
  service: PreviewService,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const path = (request.url ?? '/').split('?')[0];
  if (request.method === 'GET' && path === '/health')
    return send(response, 200, { status: 'ok' });
  if (request.method === 'POST' && path === '/preview') {
    const body = await readJson(request);
    const url =
      body && typeof body === 'object' && 'url' in body ? body.url : undefined;
    if (typeof url !== 'string' || url.length > 2_048)
      return send(response, 400, { error: 'invalid' });
    try {
      return send(response, 200, await service.preview(url));
    } catch (error) {
      if (error instanceof FetchRefused)
        return send(response, 400, { error: 'refused' });
      throw error;
    }
  }
  const image = /^\/images\/([0-9a-f]{32})$/u.exec(path ?? '');
  if (request.method === 'GET' && image) {
    const stored = await service.image(image[1]!);
    if (!stored) return send(response, 404, { error: 'not found' });
    response.writeHead(200, {
      'content-type': stored.contentType,
      'content-length': stored.body.length,
    });
    response.end(stored.body);
    return;
  }
  send(response, 404, { error: 'not found' });
}

function send(response: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 4_096) {
        request.destroy();
        resolve(undefined);
      } else chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(undefined);
      }
    });
    request.on('error', () => resolve(undefined));
  });
}
