import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';
import { isPublicAddress } from './address-policy.js';

export class FetchRefused extends Error {}

export interface FetchOptions {
  readonly maxBytes: number;
  /** HTML may be cut at the limit (meta data sits in the head); images not. */
  readonly truncate: boolean;
  readonly accept: string;
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
}

export interface FetchResult {
  readonly url: string;
  readonly contentType: string;
  readonly body: Buffer;
}

export type Fetcher = (
  url: string,
  options: FetchOptions,
) => Promise<FetchResult>;

const USER_AGENT =
  // facebookexternalhit is the de-facto token for link-preview bots; many
  // sites only serve Open Graph data (instead of a bot wall) to it.
  'Mozilla/5.0 (compatible; DreamStreamLinkPreview/1.0; facebookexternalhit/1.1)';

/** Accepts a URL only for http(s) on the default ports, without credentials. */
export function checkTarget(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefused('invalid url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new FetchRefused('scheme');
  if (url.username || url.password) throw new FetchRefused('credentials');
  if (url.port && url.port !== '80' && url.port !== '443')
    throw new FetchRefused('port');
  const host = url.hostname.replace(/^\[|\]$/gu, '');
  if (isIP(host) && !isPublicAddress(host)) throw new FetchRefused('address');
  if (!isIP(host) && !host.includes('.')) throw new FetchRefused('host');
  return url;
}

/**
 * DNS lookup that only ever hands public addresses to the socket. The socket
 * connects to exactly the checked address, so DNS rebinding cannot slip in.
 */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    const list: LookupAddress[] = addresses;
    if (!list.length || list.some((entry) => !isPublicAddress(entry.address)))
      return callback(new FetchRefused('address'), '', 4);
    const wanted = options.family === 6 ? 6 : options.family === 4 ? 4 : 0;
    const usable = wanted
      ? list.filter((entry) => entry.family === wanted)
      : list;
    if (!usable.length) return callback(new FetchRefused('address'), '', 4);
    if (options.all) return callback(null, usable);
    const first = usable[0]!;
    callback(null, first.address, first.family);
  });
};

export const safeFetch: Fetcher = async (start, options) => {
  const deadline = Date.now() + (options.timeoutMs ?? 6_000);
  let url = checkTarget(start);
  for (let hop = 0; ; hop++) {
    const response = await request(url, options, deadline);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      // No keep-alive to reuse: drop the body at once, never drain it.
      response.destroy();
      if (hop >= (options.maxRedirects ?? 3))
        throw new FetchRefused('redirects');
      url = checkTarget(new URL(location, url).toString());
      continue;
    }
    if (status < 200 || status >= 300) {
      // No keep-alive to reuse: drop the body at once, never drain it.
      response.destroy();
      throw new FetchRefused(`status ${status}`);
    }
    const contentType = String(response.headers['content-type'] ?? '')
      .toLowerCase()
      .trim();
    const body = await readBody(response, options, deadline);
    return { url: url.toString(), contentType, body };
  }
};

function request(
  url: URL,
  options: FetchOptions,
  deadline: number,
): Promise<IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const outgoing = client.get(
      url,
      {
        lookup: publicLookup,
        // No keep-alive pool: each connection is resolved and checked anew.
        agent: false,
        headers: {
          'user-agent': USER_AGENT,
          accept: options.accept,
          'accept-language': 'de-DE,de;q=0.9,en;q=0.6',
          'accept-encoding': 'gzip, deflate, br',
        },
        timeout: Math.max(1, deadline - Date.now()),
      },
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
    );
    // Absolute deadline: a server trickling header lines never resets it
    // (the socket timeout alone is only an idle timeout, review #165).
    const timer = setTimeout(
      () => outgoing.destroy(new FetchRefused('timeout')),
      Math.max(1, deadline - Date.now()),
    );
    outgoing.on('timeout', () => outgoing.destroy(new FetchRefused('timeout')));
    outgoing.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Reads at most maxBytes after decompression; exported for tests. */
export function readBody(
  response: IncomingMessage,
  options: FetchOptions,
  deadline: number,
): Promise<Buffer> {
  const encoding = String(response.headers['content-encoding'] ?? '')
    .toLowerCase()
    .trim();
  const length = Number(response.headers['content-length']);
  if (!options.truncate && encoding === '' && length > options.maxBytes) {
    response.destroy();
    return Promise.reject(new FetchRefused('too large'));
  }
  const stream =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? response.pipe(zlib.createGunzip())
      : encoding === 'deflate'
        ? response.pipe(zlib.createInflate())
        : encoding === 'br'
          ? response.pipe(zlib.createBrotliDecompress())
          : response;
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Stop the decompressor too, or a bomb keeps inflating (review #165).
      if (stream !== response) stream.destroy();
      response.destroy();
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, Math.min(size, options.maxBytes)));
    };
    const timer = setTimeout(
      () => finish(new FetchRefused('timeout')),
      Math.max(1, deadline - Date.now()),
    );
    stream.on('data', (chunk: Buffer) => {
      if (done) return;
      chunks.push(chunk);
      size += chunk.length;
      if (size > options.maxBytes)
        finish(options.truncate ? undefined : new FetchRefused('too large'));
    });
    stream.on('end', () => finish());
    stream.on('error', (error: Error) => finish(error));
    response.on('error', (error) => finish(error));
  });
}
