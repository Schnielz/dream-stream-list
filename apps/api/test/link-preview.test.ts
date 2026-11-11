import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { isPublicAddress } from '../src/link-preview/address-policy.js';
import { parseMeta } from '../src/link-preview/html-meta.js';
import { imageInfo } from '../src/link-preview/image-info.js';
import { PreviewService } from '../src/link-preview/preview-service.js';
import {
  FetchRefused,
  checkTarget,
  readBody,
  safeFetch,
  type FetchOptions,
  type FetchResult,
} from '../src/link-preview/safe-fetch.js';
import { openStorage } from '../src/storage/index.js';
import type { LinkPreviewBackend } from '../src/link-preview/backend.js';

/** Minimal valid PNG header with the given size (enough for imageInfo). */
function png(width: number, height: number): Buffer {
  const data = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write('IHDR', 12, 'latin1');
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

describe('address policy', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.17.0.1',
    '192.168.1.1',
    '100.101.102.103',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::ffff:127.0.0.1',
    'fd7a:115c:a1e0::1',
    'fe80::1',
    '2002:c0a8:0101::1',
    'not an ip',
  ])('refuses %s', (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(['93.184.215.14', '1.1.1.1', '2a00:1450:4001:82a::200e'])(
    'allows %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );
});

describe('target check', () => {
  it.each([
    'ftp://example.com/',
    'https://user:pw@example.com/',
    'https://example.com:8443/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://localhost/',
    'http://intranet/',
    'not a url',
  ])('refuses %s', (url) =>
    expect(() => checkTarget(url)).toThrow(FetchRefused),
  );
  it('accepts a normal https url', () =>
    expect(checkTarget('https://example.com/a?b').hostname).toBe(
      'example.com',
    ));
});

describe('safe fetch', () => {
  const servers: http.Server[] = [];
  afterEach(() => servers.splice(0).forEach((server) => server.close()));
  async function local(handler: http.RequestListener): Promise<number> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    return (server.address() as AddressInfo).port;
  }
  const options: FetchOptions = {
    maxBytes: 1_000,
    truncate: true,
    accept: '*/*',
  };

  it('never connects to a name that resolves to a private address', async () => {
    let hits = 0;
    await local((_request, response) => {
      hits++;
      response.end('secret');
    });
    // localhost resolves to loopback: refused at lookup, before connecting.
    await expect(
      safeFetch('http://localhost.localdomain/', options),
    ).rejects.toThrow();
    await expect(safeFetch('http://127.0.0.1/', options)).rejects.toThrow(
      FetchRefused,
    );
    expect(hits).toBe(0);
  });
});

describe('page metadata', () => {
  const page = 'https://www.example.com/products/42';
  it('prefers Open Graph and resolves relative URLs', () => {
    const meta = parseMeta(
      `<html><head><title>Fallback</title>
      <meta property="og:title" content="Kaffeem&uuml;hle &amp; Co">
      <meta content='Frisch gemahlen.' name='description'>
      <meta property=og:site_name content=Example>
      <meta property="og:image" content="/img/hero.jpg">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
      <link rel="icon" href="/icon.svg" type="image/svg+xml">
      </head><body><meta property="og:image" content="/late.jpg"></body></html>`,
      page,
    );
    expect(meta.title).toBe('Kaffeemühle & Co');
    expect(meta.description).toBe('Frisch gemahlen.');
    expect(meta.siteName).toBe('Example');
    expect(meta.images).toEqual(['https://www.example.com/img/hero.jpg']);
    expect(meta.icons).toEqual([
      'https://www.example.com/apple.png',
      'https://www.example.com/favicon.ico',
    ]);
  });
  it('keeps markup and control characters out of text', () => {
    const meta = parseMeta(
      '<title>a <b>fett</b>\u202e x</title><meta property="og:image" content="javascript:alert(1)">',
      page,
    );
    expect(meta.title).toBe('a fett x');
    expect(meta.images).toEqual([]);
  });
});

describe('review #165 regressions', () => {
  it('parses unclosed or huge tag soup in linear time', () => {
    for (const soup of [
      '<meta'.repeat(60_000),
      '<link '.repeat(60_000),
      '<title>' + 'x'.repeat(300_000),
      '<meta'.repeat(60_000) + '>' + '</head>',
      '<' + 'a'.repeat(2_000_000) + '>',
    ]) {
      const started = performance.now();
      parseMeta(soup, 'https://a.de/');
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  it('ignores markup inside scripts and comments and quoted ">"', () => {
    const meta = parseMeta(
      `<head><script>var s = "</head><meta property='og:title' content='Fake'>";</script>
      <!-- <meta property="og:description" content="Kommentar"> -->
      <meta property="og:title" content="a > b">
      <meta name="description" content='Echt'></head>`,
      'https://a.de/',
    );
    expect(meta.title).toBe('a > b');
    expect(meta.description).toBe('Echt');
  });

  it('stays linear for quote and comment soup', () => {
    for (const soup of [
      '<meta content="'.repeat(100_000),
      '<!--'.repeat(200_000),
      ('<a x="' + 'y'.repeat(3_000) + '>').repeat(300),
      '<script>' + '<'.repeat(1_000_000),
    ]) {
      const started = performance.now();
      parseMeta(soup, 'https://a.de/');
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  it('cleans a direct image file name used as title', async () => {
    const service = new PreviewService({
      fetcher: () =>
        Promise.resolve({
          url: 'https://x.de/a%E2%80%AEb%0Ac.png',
          contentType: 'image/png',
          body: png(400, 300),
        }),
    });
    expect(
      (await service.preview('https://x.de/a%E2%80%AEb%0Ac.png')).title,
    ).toBe('a b c.png');
  });

  it('finds Open Graph data after a large inline script', () => {
    const html = `<head><script>${'if (a < b) x();'.repeat(60_000)}</script>
      <meta property="og:title" content="Spät"></head>`;
    expect(parseMeta(html, 'https://a.de/').title).toBe('Spät');
  });

  it(
    'stops inflating a decompression bomb at the byte cap',
    { timeout: 20_000 },
    async () => {
      const bomb = gzipSync(Buffer.alloc(64 * 1_024 * 1_024), { level: 1 });
      const response = Object.assign(Readable.from([bomb]), {
        headers: { 'content-encoding': 'gzip' },
      }) as unknown as IncomingMessage;
      const before = process.memoryUsage().rss;
      const body = await readBody(
        response,
        { maxBytes: 1_024 * 1_024, truncate: true, accept: '*/*' },
        Date.now() + 5_000,
      );
      expect(body.length).toBe(1_024 * 1_024);
      expect(process.memoryUsage().rss - before).toBeLessThan(
        100 * 1_024 * 1_024,
      );
    },
  );

  it('survives a direct image link with a malformed escaped name', async () => {
    const service = new PreviewService({
      fetcher: () =>
        Promise.resolve({
          url: 'https://x.de/%E0%A4',
          contentType: 'image/png',
          body: png(400, 300),
        }),
    });
    const preview = await service.preview('https://x.de/%E0%A4');
    expect(preview.title).toBe('%E0%A4');
    expect(preview.image).toMatchObject({ kind: 'photo', width: 400 });
  });

  it('turns any unexpected failure into an empty preview', async () => {
    const service = new PreviewService({
      fetcher: () => {
        throw new TypeError('boom');
      },
    });
    await expect(service.preview('https://y.de/')).resolves.toMatchObject({
      title: null,
    });
  });
});

describe('image detection', () => {
  it('reads png size and refuses svg', () => {
    expect(imageInfo(png(1200, 630))).toEqual({
      contentType: 'image/png',
      width: 1200,
      height: 630,
    });
    expect(
      imageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
  });
});

describe('preview service', () => {
  function fakeWeb(pages: Record<string, FetchResult | Error>) {
    const calls: string[] = [];
    const fetcher = (url: string): Promise<FetchResult> => {
      calls.push(url);
      const page = pages[url];
      if (!page) return Promise.reject(new FetchRefused('status 404'));
      return page instanceof Error
        ? Promise.reject(page)
        : Promise.resolve(page);
    };
    return { calls, service: new PreviewService({ fetcher }) };
  }
  const html = (url: string, body: string): FetchResult => ({
    url,
    contentType: 'text/html; charset=utf-8',
    body: Buffer.from(body),
  });
  const image = (url: string, data: Buffer): FetchResult => ({
    url,
    contentType: 'image/png',
    body: data,
  });

  it('picks the first usable photo, skipping tiny and banner images', async () => {
    const { service } = fakeWeb({
      'https://a.de/': html(
        'https://a.de/',
        `<meta property="og:title" content="A">
         <meta property="og:image" content="https://a.de/pixel.png">
         <meta name="twitter:image" content="https://a.de/banner.png">
         <link rel="image_src" href="https://a.de/photo.png">`,
      ),
      'https://a.de/pixel.png': image('https://a.de/pixel.png', png(1, 1)),
      'https://a.de/banner.png': image(
        'https://a.de/banner.png',
        png(1500, 100),
      ),
      'https://a.de/photo.png': image('https://a.de/photo.png', png(800, 600)),
    });
    const preview = await service.preview('https://a.de/');
    expect(preview.title).toBe('A');
    expect(preview.image).toMatchObject({
      kind: 'photo',
      width: 800,
      height: 600,
    });
    const stored = await service.image(preview.image!.id);
    expect(stored?.contentType).toBe('image/png');
  });

  it('falls back to the site icon and caches the preview', async () => {
    const { calls, service } = fakeWeb({
      'https://b.de/x': html('https://b.de/x', '<title>B</title>'),
      'https://b.de/favicon.ico': image(
        'https://b.de/favicon.ico',
        png(64, 64),
      ),
    });
    const first = await service.preview('https://b.de/x');
    expect(first.image).toMatchObject({ kind: 'icon' });
    const count = calls.length;
    await service.preview('https://b.de/x');
    expect(calls.length).toBe(count);
  });

  it('decodes legacy charsets and treats failures as an empty preview', async () => {
    const { service } = fakeWeb({
      'https://c.de/': {
        url: 'https://c.de/',
        contentType: 'text/html; charset=iso-8859-1',
        body: Buffer.from('<title>Gr\u00fc\u00dfe</title>', 'latin1'),
      },
      'https://d.de/': new Error('reset'),
    });
    expect((await service.preview('https://c.de/')).title).toBe('Grüße');
    expect(await service.preview('https://d.de/')).toMatchObject({
      title: null,
      image: null,
    });
  });

  it('refuses private targets before any fetch', () => {
    const { calls, service } = fakeWeb({});
    expect(() => service.preview('http://192.168.1.1/')).toThrow(
      FetchRefused,
    );
    expect(calls).toEqual([]);
  });
});

describe('API routes', () => {
  const origin = 'https://dream-stream.invalid';
  async function setup(backend?: LinkPreviewBackend) {
    const directory = mkdtempSync(join(tmpdir(), 'dream-stream-preview-'));
    const storage = openStorage({
      databasePath: join(directory, 'test.sqlite'),
    });
    const app = buildApp({
      storage,
      ...(backend ? { linkPreview: backend } : {}),
    });
    await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      headers: { origin },
      payload: { username: 'Previewer', password: 'test password' },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: { username: 'Previewer', password: 'test password' },
    });
    const cookie = login.cookies
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ');
    const csrf =
      login.cookies.find(({ name }) => name === 'dream_stream_csrf')?.value ??
      '';
    const cleanup = async () => {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    };
    return { app, cookie, csrf, cleanup };
  }
  const backend: LinkPreviewBackend = {
    preview: (url) =>
      Promise.resolve(
        url.includes('nope')
          ? null
          : {
              url,
              title: 'T',
              description: null,
              siteName: null,
              image: {
                id: 'a'.repeat(32),
                kind: 'photo',
                width: 800,
                height: 600,
              },
            },
      ),
    image: (id) =>
      Promise.resolve(
        id === 'a'.repeat(32)
          ? { contentType: 'image/png', body: png(800, 600) }
          : null,
      ),
  };

  it('needs a session and the CSRF token', async () => {
    const { app, cookie, cleanup } = await setup(backend);
    try {
      const anonymous = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers: { origin },
        payload: { url: 'https://a.de/' },
      });
      expect(anonymous.statusCode).toBe(403);
      const image = await app.inject({
        method: 'GET',
        url: `/v1/link-preview/images/${'a'.repeat(32)}`,
      });
      expect(image.statusCode).toBe(401);
      const withoutCsrf = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers: { origin, cookie },
        payload: { url: 'https://a.de/' },
      });
      expect(withoutCsrf.statusCode).toBe(403);
    } finally {
      await cleanup();
    }
  });

  it('answers previews and serves images with safe headers', async () => {
    const { app, cookie, csrf, cleanup } = await setup(backend);
    try {
      const headers = { origin, cookie, 'x-dream-stream-csrf': csrf };
      const ok = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers,
        payload: { url: 'https://a.de/' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ title: 'T', image: { kind: 'photo' } });
      const refused = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers,
        payload: { url: 'https://nope.de/' },
      });
      expect(refused.statusCode).toBe(422);
      const invalid = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers,
        payload: { url: 'javascript:alert(1)' },
      });
      expect(invalid.statusCode).toBe(400);
      const image = await app.inject({
        method: 'GET',
        url: `/v1/link-preview/images/${'a'.repeat(32)}`,
        headers: { cookie },
      });
      expect(image.statusCode).toBe(200);
      expect(image.headers['content-type']).toBe('image/png');
      expect(image.headers['x-content-type-options']).toBe('nosniff');
      expect(image.headers['content-security-policy']).toContain('sandbox');
      const missing = await app.inject({
        method: 'GET',
        url: `/v1/link-preview/images/${'b'.repeat(32)}`,
        headers: { cookie },
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it('answers 503 when no preview service is configured', async () => {
    const { app, cookie, csrf, cleanup } = await setup();
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/link-preview',
        headers: { origin, cookie, 'x-dream-stream-csrf': csrf },
        payload: { url: 'https://a.de/' },
      });
      expect(response.statusCode).toBe(503);
    } finally {
      await cleanup();
    }
  });
});
