import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';
import { isInternalAddress, isPublicAddress } from '../net/address-policy.js';
import { createPublicLookup, type DnsLookup } from '../net/public-lookup.js';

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
 * Fetcher whose DNS lookup only ever hands checked addresses to the socket;
 * the socket connects to exactly that address, so DNS rebinding cannot slip
 * in. Only hosts in `internalHosts`, and only over https on port 443, may also
 * resolve to internal addresses (ADR-25 addendum, #435). `resolve` replaces
 * DNS in tests.
 */
export function createSafeFetch(
  internalHosts: ReadonlySet<string> = new Set(),
  resolve?: DnsLookup,
): Fetcher {
  const refuse = () => new FetchRefused('address');
  const publicLookup = createPublicLookup(isPublicAddress, refuse, resolve);
  const internalLookup = createPublicLookup(
    (address) => isPublicAddress(address) || isInternalAddress(address),
    refuse,
    resolve,
  );
  // Chosen anew for every hop, so a redirect never inherits the permission.
  const lookupFor = (url: URL): LookupFunction =>
    url.protocol === 'https:' &&
    url.port === '' &&
    internalHosts.has(url.hostname)
      ? internalLookup
      : publicLookup;
  return async (start, options) => {
    const deadline = Date.now() + (options.timeoutMs ?? 6_000);
    let url = checkTarget(start);
    for (let hop = 0; ; hop++) {
      const response = await request(url, options, deadline, lookupFor(url));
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
}

export const safeFetch = createSafeFetch();

function request(
  url: URL,
  options: FetchOptions,
  deadline: number,
  lookup: LookupFunction,
): Promise<IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const outgoing = client.get(
      url,
      {
        lookup,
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
