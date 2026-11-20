import { createHash, createHmac } from 'node:crypto';

/**
 * Minimal AWS Signature Version 4 for the S3 API of MinIO (ADR-31 §6).
 * Only what `S3ObjectStore` needs: header-based signing, service `s3`, a
 * fixed region and an explicitly computed payload hash. No credential
 * chains, no environment lookups, no presigned URLs.
 */
export interface S3Credentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export interface SigningInput {
  readonly method: string;
  /** Canonical URI: already percent-encoded per path segment. */
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  /** Lower-case names; every header listed here is signed. */
  readonly headers: Readonly<Record<string, string>>;
  readonly payloadHash: string;
  readonly credentials: S3Credentials;
  readonly region: string;
  readonly date: Date;
}

export const EMPTY_PAYLOAD_HASH = sha256Hex('');

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** RFC 3986 unreserved characters stay, everything else is %XX (upper). */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `/bucket/key/with/slashes` with every segment encoded on its own. */
export function encodePath(segments: readonly string[]): string {
  return `/${segments
    .flatMap((segment) => segment.split('/'))
    .map(uriEncode)
    .join('/')}`;
}

export function amzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}/u, '');
}

export function canonicalQuery(query: Readonly<Record<string, string>>) {
  return Object.keys(query)
    .sort()
    .map((key) => `${uriEncode(key)}=${uriEncode(query[key]!)}`)
    .join('&');
}

/** The `Authorization` header value for the given request. */
export function signV4(input: SigningInput): string {
  const names = Object.keys(input.headers)
    .map((name) => name.toLowerCase())
    .sort();
  const lowered = Object.fromEntries(
    Object.entries(input.headers).map(([name, value]) => [
      name.toLowerCase(),
      value,
    ]),
  );
  const canonicalHeaders = names
    .map((name) => `${name}:${lowered[name]!.trim().replace(/\s+/gu, ' ')}\n`)
    .join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    input.method,
    input.path,
    canonicalQuery(input.query),
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join('\n');
  const timestamp = amzDate(input.date);
  const day = timestamp.slice(0, 8);
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    timestamp,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const hmac = (key: Buffer | string, value: string) =>
    createHmac('sha256', key).update(value).digest();
  const signingKey = hmac(
    hmac(
      hmac(hmac(`AWS4${input.credentials.secretAccessKey}`, day), input.region),
      's3',
    ),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey)
    .update(stringToSign)
    .digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}
