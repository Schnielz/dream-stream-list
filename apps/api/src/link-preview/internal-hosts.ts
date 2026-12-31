import { isIP } from 'node:net';

const VARIABLE = 'DREAM_STREAM_PREVIEW_INTERNAL_HOSTS';
const HOST_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/u;

/**
 * Parses the comma-separated exact host names whose private addresses the link
 * preview may fetch (ADR-25 addendum, #435). Throws on anything that is not a
 * plain dotted host name, so a typo stops the process instead of being ignored.
 */
export function parseInternalHosts(
  value: string | undefined,
): ReadonlySet<string> {
  const names = (value ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  for (const name of names)
    if (!isHostName(name))
      throw new Error(`${VARIABLE}: not an exact host name: "${name}"`);
  return new Set(names);
}

function isHostName(name: string): boolean {
  if (!HOST_NAME.test(name)) return false;
  // The URL parser reads numeric forms ("192.168.1", "a.0x1") as IPv4.
  const url = `https://${name}`;
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return hostname === name && !isIP(hostname);
}
