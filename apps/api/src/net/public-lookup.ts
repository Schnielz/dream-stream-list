import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';

export type DnsLookup = (
  hostname: string,
  options: { all: true; verbatim: boolean },
  callback: (
    error: NodeJS.ErrnoException | null,
    addresses: LookupAddress[],
  ) => void,
) => void;

/**
 * DNS lookup that only ever hands allowed (public) addresses to the socket.
 * The socket connects to exactly the checked address, so DNS rebinding
 * cannot slip in. Shared by the link preview (ADR-25) and the push relay
 * (ADR-33); the address policy is injected by the caller, `resolve` only by
 * tests.
 */
export function createPublicLookup(
  isAllowedAddress: (address: string) => boolean,
  refuse: () => Error,
  resolve: DnsLookup = dnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true, verbatim: true }, (error, list) => {
      if (error) return callback(error, '', 4);
      if (
        !list.length ||
        list.some((entry) => !isAllowedAddress(entry.address))
      )
        return callback(refuse(), '', 4);
      const wanted = options.family === 6 ? 6 : options.family === 4 ? 4 : 0;
      const usable = wanted
        ? list.filter((entry) => entry.family === wanted)
        : list;
      if (!usable.length) return callback(refuse(), '', 4);
      if (options.all) return callback(null, usable);
      const first = usable[0]!;
      callback(null, first.address, first.family);
    });
  };
}
