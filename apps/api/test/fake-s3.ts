import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { sha256Hex, signV4 } from '../src/media/sigv4.js';

/**
 * In-process S3 stand-in for tests (ADR-31: tests never reach the NAS). It
 * speaks the path-style subset `S3ObjectStore` uses (PutObject, GetObject,
 * DeleteObject, ListObjectsV2), checks every request's SigV4 signature,
 * payload hash and region, and can simulate an unreachable or failing NAS.
 * Not a MinIO policy model: versioning, lifecycle and quota are not
 * simulated (see docs/operations/MEDIA-MINIO.md).
 */
export interface FakeS3Options {
  readonly bucket?: string;
  readonly region?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
  /** Page size of ListObjectsV2 (to exercise continuation). */
  readonly pageSize?: number;
}

export interface FakeS3Call {
  readonly method: string;
  readonly key: string | null;
}

export type FakeS3Mode = 'ok' | 'offline' | 'hang' | 'error';

export async function startFakeS3(options: FakeS3Options = {}) {
  const bucket = options.bucket ?? 'dream-stream';
  const region = options.region ?? 'us-east-1';
  const credentials = {
    accessKeyId: options.accessKeyId ?? 'fake-access',
    secretAccessKey: options.secretAccessKey ?? 'fake-secret-for-tests',
  };
  const pageSize = options.pageSize ?? 1000;
  const objects = new Map<string, { body: Buffer; lastModified: Date }>();
  const calls: FakeS3Call[] = [];
  const sockets = new Set<Socket>();
  let mode: FakeS3Mode = 'ok';
  let failPut: (key: string) => boolean = () => false;
  let chunkDelayMilliseconds = 0;
  let signatureFailures = 0;

  const server = http.createServer((request, response) => {
    void handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    if (mode === 'offline') socket.destroy();
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const body = await read(request);
    if (mode === 'hang') return; // never answers
    const url = new URL(request.url ?? '/', 'http://fake.invalid');
    const segments = url.pathname.split('/').slice(1);
    const key =
      segments.length > 1
        ? segments.slice(1).map(decodeURIComponent).join('/')
        : null;
    calls.push({ method: request.method ?? '', key });
    if (!verifySignature(request, url, body)) {
      signatureFailures++;
      return xml(
        response,
        403,
        '<Error><Code>SignatureDoesNotMatch</Code></Error>',
      );
    }
    if (mode === 'error')
      return xml(response, 500, '<Error><Code>InternalError</Code></Error>');
    if (decodeURIComponent(segments[0] ?? '') !== bucket)
      return xml(response, 404, '<Error><Code>NoSuchBucket</Code></Error>');
    if (request.method === 'PUT' && key) {
      if (failPut(key))
        return xml(
          response,
          507,
          '<Error><Code>XMinioStorageFull</Code></Error>',
        );
      objects.set(key, { body, lastModified: new Date() });
      response.writeHead(200, { etag: '"fake"' }).end();
      return;
    }
    if (request.method === 'GET' && key) {
      const object = objects.get(key);
      if (!object)
        return xml(response, 404, '<Error><Code>NoSuchKey</Code></Error>');
      response.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': object.body.length,
      });
      // Several chunks, optionally slow, to prove streaming end to end.
      for (let offset = 0; offset < object.body.length; offset += 16 * 1024) {
        response.write(object.body.subarray(offset, offset + 16 * 1024));
        if (chunkDelayMilliseconds)
          await new Promise((resolve) =>
            setTimeout(resolve, chunkDelayMilliseconds),
          );
      }
      response.end();
      return;
    }
    if (request.method === 'DELETE' && key) {
      objects.delete(key);
      response.writeHead(204).end();
      return;
    }
    if (
      request.method === 'GET' &&
      key === null &&
      url.searchParams.get('list-type') === '2'
    ) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const after = url.searchParams.get('continuation-token');
      const keys = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort();
      const start = after ? keys.findIndex((k) => k > after) : 0;
      const page = start < 0 ? [] : keys.slice(start, start + pageSize);
      const truncated = start >= 0 && start + pageSize < keys.length;
      const contents = page
        .map(
          (k) =>
            `<Contents><Key>${k.replace(/&/gu, '&amp;')}</Key><LastModified>${objects
              .get(k)!
              .lastModified.toISOString()}</LastModified><Size>${objects.get(k)!.body.length}</Size></Contents>`,
        )
        .join('');
      return xml(
        response,
        200,
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><Prefix>${prefix}</Prefix><KeyCount>${page.length}</KeyCount><IsTruncated>${truncated}</IsTruncated>${contents}${
          truncated
            ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>`
            : ''
        }</ListBucketResult>`,
      );
    }
    xml(response, 400, '<Error><Code>InvalidRequest</Code></Error>');
  }

  function verifySignature(request: IncomingMessage, url: URL, body: Buffer) {
    const authorization = request.headers.authorization ?? '';
    const match =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/u.exec(
        authorization,
      );
    if (!match || match[1] !== credentials.accessKeyId || match[3] !== region)
      return false;
    const payloadHash = request.headers['x-amz-content-sha256'];
    if (payloadHash !== sha256Hex(body)) return false;
    const headers: Record<string, string> = {};
    for (const name of match[4]!.split(';')) {
      const value = request.headers[name];
      if (typeof value !== 'string') return false;
      headers[name] = value;
    }
    for (const required of ['host', 'x-amz-date', 'x-amz-content-sha256'])
      if (!(required in headers)) return false;
    const stamp = headers['x-amz-date']!;
    const date = new Date(
      `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`,
    );
    const query = Object.fromEntries(url.searchParams);
    const expected = signV4({
      method: request.method ?? '',
      path: url.pathname,
      query,
      headers,
      payloadHash,
      credentials,
      region,
      date,
    });
    return expected === authorization;
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    bucket,
    region,
    credentials,
    objects,
    calls,
    get signatureFailures() {
      return signatureFailures;
    },
    setMode(next: FakeS3Mode) {
      mode = next;
      if (next === 'offline') for (const socket of sockets) socket.destroy();
    },
    setFailPut(predicate: (key: string) => boolean) {
      failPut = predicate;
    },
    setChunkDelay(milliseconds: number) {
      chunkDelayMilliseconds = milliseconds;
    },
    keys: () => [...objects.keys()].sort(),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
export type FakeS3 = Awaited<ReturnType<typeof startFakeS3>>;

function read(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function xml(response: ServerResponse, status: number, body: string) {
  response.writeHead(status, { 'content-type': 'application/xml' });
  response.end(body);
}
