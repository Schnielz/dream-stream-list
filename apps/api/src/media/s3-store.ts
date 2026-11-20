import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Readable } from 'node:stream';
import {
  EMPTY_PAYLOAD_HASH,
  amzDate,
  canonicalQuery,
  encodePath,
  sha256Hex,
  signV4,
  type S3Credentials,
} from './sigv4.js';

/**
 * The object storage port of the `media` service (ADR-31 §1/§6). Keys are
 * built by the caller from validated UUIDs only (`objectKey`).
 */
export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** `null` when the object does not exist. */
  get(key: string): Promise<StoredObject | null>;
  /** Idempotent: a missing object is not an error. */
  remove(key: string): Promise<void>;
  list(prefix: string, cursor: string | null): Promise<ObjectPage>;
}
export interface StoredObject {
  readonly body: Readable;
  readonly length: number;
}
export interface ListedObject {
  readonly key: string;
  readonly lastModified: string;
}
export interface ObjectPage {
  readonly objects: readonly ListedObject[];
  readonly cursor: string | null;
}

/**
 * MinIO/NAS not reachable, timed out, quota reached or any unexpected
 * answer. Deliberately without details: no endpoint, key or credential
 * ever reaches a message or a log (ADR-31 §2).
 */
export class StorageUnavailableError extends Error {
  constructor() {
    super('Image storage is unavailable.');
    this.name = 'StorageUnavailableError';
  }
}

export interface S3StoreOptions {
  /** `http(s)://<IP literal>:<port>` only (ADR-31 §6: no DNS). */
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly credentials: S3Credentials;
  readonly connectTimeoutMilliseconds?: number;
  readonly requestTimeoutMilliseconds?: number;
  readonly clock?: () => Date;
}

export interface S3Endpoint {
  readonly protocol: 'http:' | 'https:';
  readonly hostname: string;
  readonly port: number;
  /** Value of the `Host` header (`ip:port`, IPv6 in brackets). */
  readonly host: string;
}

/**
 * Accepts exactly scheme + IP literal + optional port. Hostnames, paths,
 * queries and user info are refused, so the client never resolves a name
 * and never talks to anything but the configured address.
 */
export function parseS3Endpoint(value: string): S3Endpoint {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('S3 endpoint must be an absolute URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('S3 endpoint must use http or https.');
  if (url.username || url.password || url.search || url.hash)
    throw new Error('S3 endpoint must not contain credentials or a query.');
  if (url.pathname !== '/' && url.pathname !== '')
    throw new Error('S3 endpoint must not contain a path.');
  const hostname = url.hostname.replace(/^\[(.*)\]$/u, '$1');
  if (isIP(hostname) === 0)
    throw new Error('S3 endpoint must be an IP address, not a host name.');
  const port = url.port
    ? Number(url.port)
    : url.protocol === 'https:'
      ? 443
      : 80;
  return {
    protocol: url.protocol,
    hostname,
    port,
    host: url.host,
  };
}

/** Never resolve names, even if some code path asked for it. */
function refuseLookup(
  _hostname: string,
  _options: unknown,
  callback: (error: Error) => void,
): void {
  callback(new Error('Name resolution is disabled for the S3 client.'));
}

/**
 * S3 path-style client for one bucket (ADR-31 §6): fixed region, fixed IP
 * endpoint, its own agent (no environment proxy, no redirects – Node's
 * `http` never follows them), single `PutObject` with known length, objects
 * streamed on `GetObject`. Timeouts: connect 5 s, whole request 15 s.
 */
export class S3ObjectStore implements ObjectStore {
  private readonly endpoint: S3Endpoint;
  private readonly agent: http.Agent;
  private readonly connectTimeout: number;
  private readonly requestTimeout: number;
  private readonly clock: () => Date;

  constructor(private readonly options: S3StoreOptions) {
    this.endpoint = parseS3Endpoint(options.endpoint);
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u.test(options.bucket))
      throw new Error('S3 bucket name is invalid.');
    if (!/^[a-z0-9-]{1,32}$/u.test(options.region))
      throw new Error('S3 region is invalid.');
    const agentOptions = { keepAlive: true, maxSockets: 4 };
    this.agent =
      this.endpoint.protocol === 'https:'
        ? new https.Agent(agentOptions)
        : new http.Agent(agentOptions);
    this.connectTimeout = options.connectTimeoutMilliseconds ?? 5_000;
    this.requestTimeout = options.requestTimeoutMilliseconds ?? 15_000;
    this.clock = options.clock ?? (() => new Date());
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const response = await this.send('PUT', key, {}, body, {
      'content-type': contentType,
    });
    await drain(response);
    if (response.statusCode !== 200) throw new StorageUnavailableError();
  }

  async get(key: string): Promise<StoredObject | null> {
    const response = await this.send('GET', key, {});
    if (response.statusCode === 404) {
      await drain(response);
      return null;
    }
    const length = Number(response.headers['content-length']);
    if (response.statusCode !== 200 || !Number.isSafeInteger(length)) {
      await drain(response);
      throw new StorageUnavailableError();
    }
    return { body: response, length };
  }

  async remove(key: string): Promise<void> {
    const response = await this.send('DELETE', key, {});
    await drain(response);
    if (
      response.statusCode !== 204 &&
      response.statusCode !== 200 &&
      response.statusCode !== 404
    )
      throw new StorageUnavailableError();
  }

  async list(prefix: string, cursor: string | null): Promise<ObjectPage> {
    const query: Record<string, string> = {
      'list-type': '2',
      'max-keys': '1000',
      prefix,
    };
    if (cursor !== null) query['continuation-token'] = cursor;
    const response = await this.send('GET', null, query);
    const body = await readSmall(response, 4 * 1024 * 1024);
    if (response.statusCode !== 200) throw new StorageUnavailableError();
    return parseListObjectsV2(body);
  }

  /** Close idle keep-alive sockets (tests, shutdown). */
  close(): void {
    this.agent.destroy();
  }

  private send(
    method: 'GET' | 'PUT' | 'DELETE',
    key: string | null,
    query: Record<string, string>,
    body?: Buffer,
    extraHeaders: Record<string, string> = {},
  ): Promise<IncomingMessage> {
    const path = encodePath(
      key === null ? [this.options.bucket] : [this.options.bucket, key],
    );
    const payloadHash = body ? sha256Hex(body) : EMPTY_PAYLOAD_HASH;
    const date = this.clock();
    const signed: Record<string, string> = {
      host: this.endpoint.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate(date),
      ...extraHeaders,
    };
    const authorization = signV4({
      method,
      path,
      query,
      headers: signed,
      payloadHash,
      credentials: this.options.credentials,
      region: this.options.region,
      date,
    });
    const search = canonicalQuery(query);
    const transport = this.endpoint.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(overall);
        request.destroy();
        reject(new StorageUnavailableError());
      };
      const request = transport.request({
        agent: this.agent,
        hostname: this.endpoint.hostname,
        port: this.endpoint.port,
        method,
        path: search ? `${path}?${search}` : path,
        lookup: refuseLookup as never,
        headers: {
          ...signed,
          authorization,
          ...(body ? { 'content-length': String(body.length) } : {}),
        },
      });
      const overall = setTimeout(fail, this.requestTimeout);
      request.on('socket', (socket) => {
        if (!socket.connecting) return;
        const connect = setTimeout(fail, this.connectTimeout);
        socket.once('connect', () => clearTimeout(connect));
        socket.once('close', () => clearTimeout(connect));
      });
      request.on('error', fail);
      request.on('response', (response) => {
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        // The headers arrived in time; a stalled body is bounded by an
        // idle timeout of the same length instead.
        clearTimeout(overall);
        response.setTimeout(this.requestTimeout, () =>
          response.destroy(new StorageUnavailableError()),
        );
        resolve(response);
      });
      request.end(body);
    });
  }
}

function drain(response: IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    response.on('error', () => resolve());
    response.on('end', () => resolve());
    response.on('close', () => resolve());
    response.resume();
  });
}

function readSmall(response: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        response.destroy();
        reject(new StorageUnavailableError());
      } else chunks.push(chunk);
    });
    response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    response.on('error', () => reject(new StorageUnavailableError()));
  });
}

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
function xmlText(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos);/gu,
    (_, name: string) => XML_ENTITIES[name]!,
  );
}

/** Just the fields `ListObjectsV2` needs; anything unexpected is an error. */
export function parseListObjectsV2(xml: string): ObjectPage {
  if (!/<ListBucketResult[\s>]/u.test(xml)) throw new StorageUnavailableError();
  const objects: ListedObject[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/gu)) {
    const block = match[1]!;
    const key = /<Key>([\s\S]*?)<\/Key>/u.exec(block)?.[1];
    const lastModified = /<LastModified>([^<]+)<\/LastModified>/u.exec(
      block,
    )?.[1];
    if (key === undefined || lastModified === undefined)
      throw new StorageUnavailableError();
    objects.push({ key: xmlText(key), lastModified });
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/u.test(xml);
  const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/u.exec(
    xml,
  )?.[1];
  if (truncated && next === undefined) throw new StorageUnavailableError();
  return { objects, cursor: truncated ? xmlText(next!) : null };
}
