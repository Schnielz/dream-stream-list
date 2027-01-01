import { BlockList, isIP } from 'node:net';

/**
 * Only public internet addresses may be reached by the egress services
 * (link preview, ADR-25; push relay, ADR-33).
 * Everything that could reach the Pi, the home network, Docker, Tailscale or
 * special-purpose ranges is refused.
 */
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT, Tailscale
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12], // includes Docker bridges
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(network, prefix, 'ipv4');

/**
 * RFC 1918 and CGNAT (VPN): the only non-public ranges the link preview may
 * reach, and only for listed hosts (ADR-25 addendum, #435). IPv4 only.
 */
const internal = new BlockList();
for (const [network, prefix] of [
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const)
  internal.addSubnet(network, prefix, 'ipv4');

export function isInternalAddress(address: string): boolean {
  return isIP(address) === 4 && internal.check(address, 'ipv4');
}

/** Global unicast IPv6 without ranges that embed or translate IPv4. */
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const blockedIpv6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['2001:10::', 28],
  ['2001:20::', 28],
] as const)
  blockedIpv6.addSubnet(network, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6)
    return (
      globalIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6')
    );
  return false;
}
