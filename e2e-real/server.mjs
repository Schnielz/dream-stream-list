import process from 'node:process';
import { URL } from 'node:url';
import { createServer as createHttpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { access, readFile, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { extname, resolve, sep } from 'node:path';
import { buildApp } from '../apps/api/dist/app.js';
import { openStorage } from '../apps/api/dist/storage/index.js';
import { testMedia } from './media-fixture.mjs';

const dir = process.env.DREAM_STREAM_E2E_DIR;
if (!dir) throw new Error('DREAM_STREAM_E2E_DIR is required');
const port = Number(process.env.DREAM_STREAM_E2E_PORT ?? 4174);
const origin = `https://127.0.0.1:${port}`;
const media = await testMedia(dir);
const app = buildApp({
  storage: openStorage({ databasePath: `${dir}/test.sqlite` }),
  applicationOrigin: origin,
  // Isolated synthetic accounts exceed the production per-IP registration cap.
  loginAttemptLimit: 100,
  images: { media: media.backend },
});
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
if (!address || typeof address === 'string')
  throw new Error('Missing API address');
const root = resolve('apps/web/dist/web/browser');
// Local, one-shot test control: never exposed as an HTTP endpoint.
const marker = (name) => `${dir}/auth-delay-${name}`;
async function takeDelay(req) {
  if (req.method !== 'POST' || req.url !== '/v1/auth/login') return false;
  try {
    await unlink(marker('enable'));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
async function waitAtGate(name) {
  await writeFile(marker(`${name}-waiting`), '');
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      await access(marker(`${name}-release`));
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await sleep(25);
    }
  }
  throw new Error(`Timed out at ${name} gate`);
}
const server = createHttpsServer(
  {
    key: await readFile(`${dir}/key.pem`),
    cert: await readFile(`${dir}/cert.pem`),
  },
  async (req, res) => {
    if (req.url?.startsWith('/v1/')) {
      let delayed;
      try {
        delayed = await takeDelay(req);
        if (delayed) await waitAtGate('execution');
      } catch {
        res.writeHead(502).end();
        return;
      }
      const upstream = httpRequest(
        {
          host: '127.0.0.1',
          port: address.port,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        async (response) => {
          try {
            if (delayed) await waitAtGate('headers');
            res.writeHead(response.statusCode ?? 502, response.headers);
            response.pipe(res);
          } catch {
            response.destroy();
            if (!res.headersSent) res.writeHead(502);
            res.end();
          }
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
    // Like nginx `try_files $uri $uri/ /index.html`: app paths without a file
    // extension (`/einladung`, ADR-30; `/share`, #216) get the app shell.
    const file = resolve(
      root,
      `.${pathname === '/' || !extname(pathname) ? '/index.html' : pathname}`,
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
  server.listen(port, '127.0.0.1', resolveListen);
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close(async () => {
      await app.close();
      await media.close();
      process.exit(0);
    });
  });
