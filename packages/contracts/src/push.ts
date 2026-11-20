/**
 * Web Push endpoint allowlist (#262, ADR-33 §5). The same function guards
 * the API (subscription upsert) and the push relay (every send): exact
 * hosts plus the path shape of each browser push service. Extending it is a
 * code change only; no environment variable or switch can loosen it.
 */

/**
 * The WHATWG URL parser exists in every runtime this package targets
 * (Node, browsers); the contracts build has neither DOM nor Node types.
 */
declare const URL: new (input: string) => {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
  readonly username: string;
  readonly password: string;
  readonly hash: string;
  readonly pathname: string;
  readonly search: string;
  readonly href: string;
};

export const PUSH_ENDPOINT_MAX_LENGTH = 1024;
/** Uncompressed P-256 point (65 bytes) and auth secret (16 bytes), base64url. */
export const PUSH_P256DH_PATTERN = '^[A-Za-z0-9_-]{87}$';
export const PUSH_AUTH_PATTERN = '^[A-Za-z0-9_-]{22}$';
export const VAPID_PUBLIC_KEY_PATTERN = '^[A-Za-z0-9_-]{87}$';

interface PushService {
  readonly host: (hostname: string) => boolean;
  readonly path: RegExp;
  /** null: no query allowed at all. */
  readonly query: RegExp | null;
}

const exactHost =
  (name: string) =>
  (hostname: string): boolean =>
    hostname === name;

export const PUSH_SERVICES: readonly PushService[] = [
  // Chrome, Edge (Android), Samsung Internet.
  {
    host: exactHost('fcm.googleapis.com'),
    path: /^\/(fcm\/send|wp)\/[A-Za-z0-9_:.%-]{1,900}$/u,
    query: null,
  },
  // Firefox.
  {
    host: exactHost('updates.push.services.mozilla.com'),
    path: /^\/wpush\/v[12]\/[A-Za-z0-9_=-]{1,900}$/u,
    query: null,
  },
  // Safari / iOS.
  {
    host: exactHost('web.push.apple.com'),
    path: /^\/[A-Za-z0-9_=-]{1,900}$/u,
    query: null,
  },
  // Edge desktop: exactly one label before notify.windows.com.
  {
    host: (hostname) =>
      /^[a-z0-9-]{1,63}\.notify\.windows\.com$/u.test(hostname),
    path: /^\/w\/$/u,
    query: /^\?token=[A-Za-z0-9%_.=-]{1,900}$/u,
  },
];

/**
 * The normalised endpoint (URL serialisation, host lower-case) when `raw`
 * is an allowed push endpoint, else null: `https:` on the default port, no
 * credentials, no fragment, at most 1024 characters, no IP literal, no
 * trailing dot, an exact allowlisted host and that service's path shape.
 */
export function normalizePushEndpoint(raw: unknown): string | null {
  if (
    typeof raw !== 'string' ||
    raw.length < 9 ||
    raw.length > PUSH_ENDPOINT_MAX_LENGTH ||
    // eslint-disable-next-line no-control-regex
    /[\s\u0000-\u001f\u007f#\\]/u.test(raw) ||
    !raw.startsWith('https://')
  )
    return null;
  let url: InstanceType<typeof URL>;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.port !== '' && url.port !== '443') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hash !== '') return null;
  const hostname = url.hostname;
  if (hostname.endsWith('.') || hostname.startsWith('[')) return null;
  if (/^[0-9.]+$/u.test(hostname)) return null;
  const service = PUSH_SERVICES.find((candidate) => candidate.host(hostname));
  if (!service || !service.path.test(url.pathname)) return null;
  const hasQuery = raw.includes('?');
  if (service.query === null ? hasQuery : !service.query.test(url.search))
    return null;
  const normalized = url.href;
  return normalized.length <= PUSH_ENDPOINT_MAX_LENGTH ? normalized : null;
}

export function isAllowedPushEndpoint(raw: unknown): raw is string {
  return normalizePushEndpoint(raw) !== null;
}

/** Host of an endpoint for logs (never path, query or token). */
export function pushEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return 'invalid';
  }
}
