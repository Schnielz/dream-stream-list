import process from 'node:process';
import { URL } from 'node:url';
import { createServer as createHttpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { buildApp } from '../apps/api/dist/app.js';
import { openStorage } from '../apps/api/dist/storage/index.js';

const dir = process.env.DREAM_STREAM_E2E_DIR;
if (!dir) throw new Error('DREAM_STREAM_E2E_DIR is required');
const origin = 'https://127.0.0.1:4174';
const app = buildApp({
  storage: openStorage({ databasePath: `${dir}/test.sqlite` }),
  applicationOrigin: origin,
  // Isolated synthetic accounts exceed the production per-IP registration cap.
  loginAttemptLimit: 100,
});
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (!address || typeof address === 'string')
  throw new Error('Missing API address');
const root = resolve('apps/web/dist/web/browser');
const server = createHttpsServer(
  {
    key: await readFile(`${dir}/key.pem`),
    cert: await readFile(`${dir}/cert.pem`),
  },
  async (req, res) => {
    if (req.url?.startsWith('/v1/')) {
      const upstream = httpRequest(
        {
          host: '127.0.0.1',
          port: address.port,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
      return;
    }
    const pathname = new URL(req.url ?? '/', origin).pathname;
    const file = resolve(
      root,
      `.${pathname === '/' ? '/index.html' : pathname}`,
    );
    if (!file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const content = await readFile(file);
      const mime = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
      };
      res.writeHead(200, {
        'content-type': mime[extname(file)] ?? 'application/octet-stream',
      });
      res.end(content);
    } catch {
      res.writeHead(404).end();
    }
  },
);
await new Promise((resolveListen, reject) => {
  server.once('error', reject);
  server.listen(4174, '127.0.0.1', resolveListen);
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close(async () => {
      await app.close();
      process.exit(0);
    });
  });
