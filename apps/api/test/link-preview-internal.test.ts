import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { LookupAddress } from 'node:dns';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseInternalHosts } from '../src/link-preview/internal-hosts.js';
import { PreviewService } from '../src/link-preview/preview-service.js';
import {
  FetchRefused,
  createSafeFetch,
  type FetchOptions,
} from '../src/link-preview/safe-fetch.js';
import {
  isInternalAddress,
  isPublicAddress,
} from '../src/net/address-policy.js';
import type { DnsLookup } from '../src/net/public-lookup.js';

const options: FetchOptions = {
  maxBytes: 100_000,
  truncate: true,
  accept: '*/*',
};
const LISTED = 'share.example.com';
const PUBLIC = '93.184.215.14';

function dns(records: Record<string, readonly string[]>): DnsLookup {
  return (hostname, _options, callback) => {
    const addresses: LookupAddress[] = (records[hostname] ?? []).map(
      (address) => ({ address, family: address.includes(':') ? 6 : 4 }),
    );
    process.nextTick(callback, null, addresses);
  };
}

interface Page {
  readonly status?: number;
  readonly location?: string;
  readonly type?: string;
  readonly body?: string | Buffer;
}

/**
 * Replaces only the socket: like Node it asks the request's own lookup for the
 * address and records what it would connect to. Nothing leaves the process.
 */
function transport(pages: Record<string, Page>) {
  const connected: string[] = [];
  const requests: https.RequestOptions[] = [];
  const get = ((
    url: URL,
    request: https.RequestOptions,
    respond: (response: http.IncomingMessage) => void,
  ) => {
    requests.push(request);
    const outgoing = Object.assign(new EventEmitter(), {
      destroy(error: Error) {
        outgoing.emit('error', error);
      },
    });
    request.lookup!(url.hostname, { all: true }, (error, addresses) => {
      if (error) return void outgoing.emit('error', error);
      const [first] = addresses as LookupAddress[];
      connected.push(`${url.protocol}//${url.hostname} ${first!.address}`);
      const page = pages[url.toString()] ?? { status: 404 };
      respond(
        Object.assign(Readable.from([Buffer.from(page.body ?? '')]), {
          statusCode: page.status ?? 200,
          headers: {
            'content-type': page.type ?? 'text/html',
            ...(page.location ? { location: page.location } : {}),
          },
        }) as unknown as http.IncomingMessage,
      );
    });
    return outgoing as unknown as http.ClientRequest;
  }) as typeof https.get;
  vi.spyOn(https, 'get').mockImplementation(get);
  vi.spyOn(http, 'get').mockImplementation(get);
  return { connected, requests };
}

afterEach(() => vi.restoreAllMocks());

describe('internal address policy', () => {
  it.each([
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '100.64.0.1',
    '100.127.255.254',
  ])('counts %s as internal, never as public', (address) => {
    expect(isInternalAddress(address)).toBe(true);
    expect(isPublicAddress(address)).toBe(false);
  });
  it.each([
    '127.0.0.1',
    '0.0.0.0',
    '169.254.169.254',
    '172.15.0.1',
    '172.32.0.1',
    '100.63.255.255',
    '100.128.0.1',
    '224.0.0.1',
    '255.255.255.255',
    PUBLIC,
    '::1',
    '::',
    '::ffff:192.168.1.10',
    '::ffff:c0a8:010a',
    'fd7a:115c:a1e0::1',
    'fe80::1',
    'not an ip',
  ])('does not count %s as internal', (address) =>
    expect(isInternalAddress(address)).toBe(false),
  );
});

describe('internal host list', () => {
  it('trims, lower-cases and ignores empty parts', () => {
    expect([
      ...parseInternalHosts(' Share.Example.com ,, wiki.example.com , '),
    ]).toEqual(['share.example.com', 'wiki.example.com']);
  });
  it.each([undefined, '', '  ', ' , '])('is empty for %j', (value) =>
    expect(parseInternalHosts(value).size).toBe(0),
  );
  it.each([
    '192.168.1.10',
    '8.8.8.8',
    '192.168.1',
    '::1',
    '[::1]',
    'host.0x1',
    '*.example.com',
    'share.example.com:443',
    'https://share.example.com',
    'share.example.com/path',
    'user@share.example.com',
    'share',
    'share.example.com.',
    '.example.com',
    'share..example.com',
    'share.example.com wiki.example.com',
    'share.example.com;wiki.example.com',
    'bücher.example.com',
    'wiki.example.com,share',
  ])('refuses %s and names the variable', (value) =>
    expect(() => parseInternalHosts(value)).toThrow(
      /DREAM_STREAM_PREVIEW_INTERNAL_HOSTS/u,
    ),
  );
});

describe('safe fetch with listed internal hosts', () => {
  const listed = new Set([LISTED]);

  it.each(['10.1.2.3', '172.20.0.5', '192.168.1.10', '100.101.102.103'])(
    'connects to the listed host at %s over https, with TLS verification',
    async (address) => {
      const { connected, requests } = transport({
        [`https://${LISTED}/a`]: { body: 'ok' },
      });
      const fetch = createSafeFetch(listed, dns({ [LISTED]: [address] }));
      const result = await fetch('https://SHARE.example.com/a', options);
      expect(result.body.toString()).toBe('ok');
      expect(connected).toEqual([`https://${LISTED} ${address}`]);
      expect(requests[0]).not.toHaveProperty('rejectUnauthorized');
    },
  );

  it.each([
    [`http://${LISTED}/a`, LISTED],
    [`https://${LISTED}:80/a`, LISTED],
    [`https://sub.${LISTED}/a`, `sub.${LISTED}`],
    ['https://evil-share.example.com/a', 'evil-share.example.com'],
    ['https://example.com/a', 'example.com'],
    [`https://${LISTED}./a`, `${LISTED}.`],
  ])('never connects for %s', async (url, host) => {
    const { connected } = transport({});
    const fetch = createSafeFetch(listed, dns({ [host]: ['192.168.1.10'] }));
    await expect(fetch(url, options)).rejects.toThrow(FetchRefused);
    expect(connected).toEqual([]);
  });

  it.each([
    [['127.0.0.1']],
    [['169.254.169.254']],
    [['0.0.0.0']],
    [['::1']],
    [['::ffff:192.168.1.10']],
    [['192.168.1.10', '127.0.0.1']],
    [['192.168.1.10', '169.254.169.254']],
    [['192.168.1.10', '0.0.0.0']],
    [['192.168.1.10', 'fd7a:115c:a1e0::1']],
  ])('refuses the listed host resolving to %j', async (addresses) => {
    const { connected } = transport({});
    const fetch = createSafeFetch(listed, dns({ [LISTED]: addresses }));
    await expect(fetch(`https://${LISTED}/`, options)).rejects.toThrow(
      FetchRefused,
    );
    expect(connected).toEqual([]);
  });

  it.each([
    ['a public host', 'https://public.example.com/', PUBLIC],
    ['the listed host', `https://${LISTED}/`, '192.168.1.10'],
  ])(
    'refuses a redirect from %s to an unlisted private host',
    async (_name, start, address) => {
      const { connected } = transport({
        [start]: { status: 302, location: 'https://other.example.com/' },
      });
      const fetch = createSafeFetch(
        listed,
        dns({
          [new URL(start).hostname]: [address],
          'other.example.com': ['192.168.1.20'],
        }),
      );
      await expect(fetch(start, options)).rejects.toThrow(FetchRefused);
      expect(connected).toEqual([
        `https://${new URL(start).hostname} ${address}`,
      ]);
    },
  );

  it.each([
    ['https', ['https://public.example.com', `https://${LISTED}`]],
    ['http', ['https://public.example.com']],
  ])(
    'decides per hop: a public redirect to the listed host over %s',
    async (scheme, hosts) => {
      const { connected } = transport({
        'https://public.example.com/': {
          status: 302,
          location: `${scheme}://${LISTED}/`,
        },
        [`https://${LISTED}/`]: { body: 'ok' },
      });
      const fetch = createSafeFetch(
        listed,
        dns({
          'public.example.com': [PUBLIC],
          [LISTED]: ['192.168.1.10'],
        }),
      );
      const result = fetch('https://public.example.com/', options);
      if (scheme === 'https') await expect(result).resolves.toBeDefined();
      else await expect(result).rejects.toThrow(FetchRefused);
      expect(connected.map((entry) => entry.split(' ')[0])).toEqual(hosts);
    },
  );

  it('keeps refusing private addresses without a list', async () => {
    const { connected } = transport({});
    const fetch = createSafeFetch(
      undefined,
      dns({ [LISTED]: ['192.168.1.10'] }),
    );
    await expect(fetch(`https://${LISTED}/`, options)).rejects.toThrow(
      FetchRefused,
    );
    expect(connected).toEqual([]);
  });

  it('refuses through the real Node client too', async () => {
    const fetch = createSafeFetch(listed, dns({ [LISTED]: ['192.168.1.10'] }));
    await expect(fetch(`http://${LISTED}/`, options)).rejects.toThrow(
      FetchRefused,
    );
    const loopback = createSafeFetch(listed, dns({ [LISTED]: ['127.0.0.1'] }));
    await expect(loopback(`https://${LISTED}/`, options)).rejects.toThrow(
      FetchRefused,
    );
  });

  it('previews title, description and image of the listed host', async () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'latin1');
    png.writeUInt32BE(800, 16);
    png.writeUInt32BE(600, 20);
    transport({
      [`https://${LISTED}/`]: {
        body: `<head><meta property="og:title" content="Share">
          <meta property="og:description" content="Internal">
          <meta property="og:image" content="/hero.png"></head>`,
      },
      [`https://${LISTED}/hero.png`]: { type: 'image/png', body: png },
    });
    const service = new PreviewService({
      fetcher: createSafeFetch(listed, dns({ [LISTED]: ['192.168.1.10'] })),
    });
    expect(await service.preview(`https://${LISTED}/`)).toMatchObject({
      title: 'Share',
      description: 'Internal',
      image: { kind: 'photo', width: 800, height: 600 },
    });
  });
});
