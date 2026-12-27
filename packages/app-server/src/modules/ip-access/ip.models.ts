import { isIP } from 'node:net';

export { formatRange, getIpBucket, isIpInRange, isPrivateIp, normalizeIp, parseRange };

type Ip = { version: 4 | 6; value: bigint };
export type PrefixLengths = { ipv4PrefixLength: number; ipv6PrefixLength: number };
export type IpRange = Ip & { prefixLength: number };

const getBitCount = (version: 4 | 6) => version === 4 ? 32 : 128;
// Larger ranges are most likely typing mistakes, and would block a good part of the internet
const MIN_PREFIX_LENGTHS = { 4: 8, 6: 16 };

function parseIp({ text }: { text: string }): Ip | null {
  // Without brackets nor zone id
  const ip = text.trim().replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '');
  const version = isIP(ip);

  if (version === 4) {
    return { version, value: ip.split('.').reduce((value, byte) => (value << 8n) | BigInt(byte), 0n) };
  }

  if (version !== 6) {
    return null;
  }

  // The URL parser gives the canonical form, without embedded dotted IPv4
  const [head = '', tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::');
  const headGroups = head.split(':').filter(Boolean);
  const tailGroups = (tail ?? '').split(':').filter(Boolean);
  const zeros = Array.from({ length: 8 - headGroups.length - tailGroups.length }, () => '0');
  const value = [...headGroups, ...zeros, ...tailGroups].reduce((value, group) => (value << 16n) | BigInt(`0x${group}`), 0n);

  // IPv4 clients of a dual-stack socket appear as ::ffff:1.2.3.4
  return value >> 32n === 0xFFFFn ? { version: 4, value: value & 0xFFFFFFFFn } : { version: 6, value };
}

function formatIp({ version, value }: Ip): string {
  if (version === 4) {
    return [24n, 16n, 8n, 0n].map(shift => (value >> shift) & 0xFFn).join('.');
  }

  const groups = Array.from({ length: 8 }, (_, i) => ((value >> BigInt(112 - 16 * i)) & 0xFFFFn).toString(16));

  return new URL(`http://[${groups.join(':')}]`).hostname.slice(1, -1);
}

function truncate({ version, value, prefixLength }: IpRange): IpRange {
  const hostBits = BigInt(getBitCount(version) - prefixLength);

  return { version, value: (value >> hostBits) << hostBits, prefixLength };
}

function normalizeIp({ text }: { text: string }) {
  const ip = parseIp({ text });

  return ip ? formatIp(ip) : null;
}

// Accepts an address or a CIDR range. The prefix lengths are the network a single address stands for, by default only itself.
function parseRange({ text, ipv4PrefixLength = 32, ipv6PrefixLength = 128 }: { text: string } & Partial<PrefixLengths>): IpRange | null {
  const [address = '', prefix, ...rest] = text.trim().split('/');
  const ip = parseIp({ text: address });

  if (!ip || rest.length > 0 || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) {
    return null;
  }

  // The prefix of an IPv4-mapped address counts from the IPv6 one
  const isMapped = ip.version === 4 && address.includes(':');
  const defaultPrefixLength = ip.version === 4 ? ipv4PrefixLength : ipv6PrefixLength;
  const prefixLength = prefix === undefined ? defaultPrefixLength : Number(prefix) - (isMapped ? 96 : 0);

  if (prefixLength < MIN_PREFIX_LENGTHS[ip.version] || prefixLength > getBitCount(ip.version)) {
    return null;
  }

  return truncate({ ...ip, prefixLength });
}

function formatRange({ range }: { range: IpRange }) {
  return range.prefixLength === getBitCount(range.version) ? formatIp(range) : `${formatIp(range)}/${range.prefixLength}`;
}

function isIpInRange({ ip, range }: { ip: string; range: IpRange }) {
  const parsedIp = parseIp({ text: ip });

  return parsedIp !== null
    && parsedIp.version === range.version
    && truncate({ ...parsedIp, prefixLength: range.prefixLength }).value === range.value;
}

// The network a client belongs to
function getIpBucket({ ip, ipv4PrefixLength, ipv6PrefixLength }: { ip: string } & PrefixLengths) {
  const range = parseRange({ text: ip, ipv4PrefixLength, ipv6PrefixLength });

  return range ? formatRange({ range }) : ip;
}

const privateRanges = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '::1/128', 'fe80::/16']
  .map(text => parseRange({ text })!);

function isPrivateIp({ ip }: { ip: string }) {
  // fc00::/7 is shorter than the ranges accepted by parseRange
  return /^f[cd][\da-f]{2}:/i.test(ip) || privateRanges.some(range => isIpInRange({ ip, range }));
}
