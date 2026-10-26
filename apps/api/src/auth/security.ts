import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

export const DEFAULT_APPLICATION_ORIGIN = 'https://dream-stream.invalid';
export const CSRF_COOKIE_NAME = 'dream_stream_csrf';
export const CSRF_HEADER_NAME = 'x-dream-stream-csrf';

export class ForbiddenRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenRequestError';
  }
}

export function assertPermittedRequestOrigin(
  request: FastifyRequest,
  applicationOrigin: string,
): void {
  const origin = request.headers.origin;
  if (origin !== applicationOrigin) {
    throw new ForbiddenRequestError('Request origin is not permitted.');
  }
}

export function normalizeApplicationOrigin(applicationOrigin: string): string {
  let parsed: URL;
  try {
    parsed = new URL(applicationOrigin);
  } catch {
    throw new Error(
      'Application origin must be an HTTPS origin without a path.',
    );
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(
      'Application origin must be an HTTPS origin without a path.',
    );
  }
  return parsed.origin;
}

export function createCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

export function assertCsrfToken(
  csrfCookie: string | undefined,
  csrfHeader: string | string[] | undefined,
): void {
  if (
    typeof csrfHeader !== 'string' ||
    csrfCookie === undefined ||
    !tokensMatch(csrfCookie, csrfHeader)
  ) {
    throw new ForbiddenRequestError('CSRF token is not valid.');
  }
}

function tokensMatch(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}
