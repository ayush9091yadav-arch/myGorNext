import { BlockList, isIP } from 'node:net';
import { DEVICE_BROWSERS, DEVICE_OSES, plainCity, UNKNOWN_DEVICE } from '@mygronext/shared';
import type { SessionKind } from './session.store.js';

/** Browser family a session is bound to (security design §4). Bearer (app) sessions are `app`. */
export type UaFamily =
  'chrome' | 'edge' | 'firefox' | 'safari' | 'samsung' | 'opera' | 'app' | 'other';
export const UA_FAMILIES = [
  'chrome',
  'edge',
  'firefox',
  'safari',
  'samsung',
  'opera',
  'app',
  'other',
] as const satisfies readonly UaFamily[];

export type Transport = 'cookie' | 'bearer';

interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
  ip: string;
}

function single(v: string | string[] | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Peers whose proxy headers are believed by default: loopback, RFC 1918 and IPv6 loopback/ULA. */
export const DEFAULT_TRUSTED_PROXY_CIDRS: readonly string[] = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '::1/128',
  'fc00::/7',
];

/** Decides whether the TCP peer (the socket address) is a proxy we run. */
export type TrustedPeer = (peer: string) => boolean;

/** A CIDR or a single address as [network, prefix]; null when it is neither. */
export function parseCidr(entry: string): [string, number, 'ipv4' | 'ipv6'] | null {
  const [addr = '', bits, extra] = entry.trim().split('/');
  if (extra !== undefined) return null;
  const kind = isIP(addr);
  if (kind === 0) return null;
  const max = kind === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : /^\d{1,3}$/.test(bits) ? Number(bits) : -1;
  if (prefix < 0 || prefix > max) return null;
  return [addr, prefix, kind === 4 ? 'ipv4' : 'ipv6'];
}

/** Builds the peer test from CIDR entries (already validated by the config). */
export function trustedPeerFrom(cidrs: readonly string[]): TrustedPeer {
  const list = new BlockList();
  for (const c of cidrs) {
    const p = parseCidr(c);
    if (p !== null) list.addSubnet(p[0], p[1], p[2]);
  }
  return (peer) => {
    const bare = stripZone(peer);
    const kind = isIP(bare);
    if (kind === 0) return false;
    if (kind === 6) {
      // ::ffff:10.0.0.1 is the IPv4 peer 10.0.0.1 (dual-stack sockets report this form).
      const g = v6Groups(bare);
      if (g !== null && g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
        const [hi = 0, lo = 0] = g.slice(6);
        return list.check(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`, 'ipv4');
      }
    }
    return list.check(bare, kind === 4 ? 'ipv4' : 'ipv6');
  };
}

const defaultTrustedPeer = trustedPeerFrom(DEFAULT_TRUSTED_PROXY_CIDRS);

/**
 * The client address: the first entry of the trusted proxy header when one is configured, the
 * TCP peer is a trusted proxy and the header holds a valid IP, else the socket address. A header
 * from any other peer is attacker-controlled and ignored. Never reads a header that is not configured.
 */
export function clientIp(
  req: RequestLike,
  trustHeader: string | undefined,
  trusted: TrustedPeer = defaultTrustedPeer,
): string {
  if (trustHeader !== undefined && trusted(req.ip)) {
    const first = single(req.headers[trustHeader])?.split(',')[0]?.trim();
    if (first !== undefined && isIP(stripZone(first)) !== 0) return first;
  }
  return req.ip;
}

function stripZone(ip: string): string {
  const i = ip.indexOf('%');
  return i === -1 ? ip : ip.slice(0, i);
}

/** Eight 16-bit groups, or null when not IPv6. Embedded dotted IPv4 tails are folded in. */
function v6Groups(ip: string): number[] | null {
  let s = stripZone(ip).toLowerCase();
  if (isIP(s) !== 6) return null;
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.split('.').map(Number);
    s = `${s.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = s.split('::');
  const parse = (part: string) => (part === '' ? [] : part.split(':').map((h) => parseInt(h, 16)));
  const left = parse(head);
  if (rest === undefined) return left;
  const right = parse(rest);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/** RFC 5952 text: lower-case, no leading zeros, the longest (leftmost) zero run of 2+ as `::`. */
function v6Text(groups: number[]): string {
  let best = { at: -1, len: 1 };
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best.len) best = { at: i, len: j - i };
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (best.at === -1) return hex.join(':');
  return `${hex.slice(0, best.at).join(':')}::${hex.slice(best.at + best.len).join(':')}`;
}

function v4Keys(parts: number[]): { ipKey: string; netKey: string } {
  const [a, b, c, d] = parts;
  return { ipKey: `${a}.${b}.${c}.${d}`, netKey: `${a}.${b}.${c}.0/24` };
}

/**
 * Rate-limit keys (security design §3): IPv4 → the address and its /24; IPv6 → its /64 and
 * /48 in canonical form. An IPv4-mapped IPv6 address counts as the IPv4 address.
 */
export function ipKeys(ip: string): { ipKey: string; netKey: string } {
  if (isIP(ip) === 4) return v4Keys(ip.split('.').map(Number));
  const g = v6Groups(ip);
  if (g === null) return { ipKey: ip, netKey: ip };
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const [hi = 0, lo = 0] = g.slice(6);
    return v4Keys([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
  }
  const masked = (keep: number) => [...g.slice(0, keep), ...Array<number>(8 - keep).fill(0)];
  return { ipKey: `${v6Text(masked(4))}/64`, netKey: `${v6Text(masked(3))}/48` };
}

// Order matters: Edge, Opera and Samsung also carry "Chrome/", and Chrome carries "Safari/".
const FAMILY_RULES: readonly [RegExp, UaFamily][] = [
  [/\bEdg(e|A|iOS)?\//, 'edge'],
  [/\b(OPR|OPiOS|Opera)\//, 'opera'],
  [/\bSamsungBrowser\//, 'samsung'],
  [/\b(Firefox|FxiOS)\//, 'firefox'],
  [/\b(Chrome|CriOS|Chromium)\//, 'chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'safari'],
];

/** The browser family of a user agent (major versions are ignored). Never `app`. */
export function browserFamily(ua?: string): UaFamily {
  if (ua === undefined) return 'other';
  for (const [re, family] of FAMILY_RULES) if (re.test(ua)) return family;
  return 'other';
}

/** Typed to the shared vocabulary, which the worker checks again before an alert goes out. */
const FAMILY_NAME: Record<UaFamily, (typeof DEVICE_BROWSERS)[number] | null> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  samsung: 'Samsung Internet',
  opera: 'Opera',
  app: null,
  other: null,
};

const OS_RULES: readonly [RegExp, (typeof DEVICE_OSES)[number]][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bMacintosh\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
];

/** A short label for the device list, e.g. `Chrome on Windows`. */
export function deviceLabel(ua?: string): string {
  if (ua === undefined) return UNKNOWN_DEVICE;
  const browser = FAMILY_NAME[browserFamily(ua)];
  const os = OS_RULES.find(([re]) => re.test(ua))?.[1] ?? null;
  if (browser !== null && os !== null) return `${browser} on ${os}`;
  if (browser !== null) return browser;
  if (os !== null) return `Browser on ${os}`;
  return UNKNOWN_DEVICE;
}

const MOBILE_UA = /\b(Mobi|Android|iPhone|iPad|iPod)\b/;

/** Bearer (the app) or a mobile browser gets the `phone` lifetimes; anything else `pc`. */
export function sessionKindFor(ua: string | undefined, transport: Transport): SessionKind {
  if (transport === 'bearer') return 'phone';
  return ua !== undefined && MOBILE_UA.test(ua) ? 'phone' : 'pc';
}

/** ISO country from the configured edge header (e.g. cf-ipcountry), or null. */
export function country(
  req: Pick<RequestLike, 'headers' | 'ip'>,
  header?: string,
  trusted: TrustedPeer = defaultTrustedPeer,
): string | null {
  if (header === undefined || !trusted(req.ip)) return null;
  const v = single(req.headers[header])?.trim().toUpperCase();
  return v !== undefined && /^[A-Z]{2}$/.test(v) ? v : null;
}

/**
 * City from the configured edge header: plain letters, spaces, dots and hyphens, at most 40,
 * else null (security M3). It goes into a WhatsApp alert, so nothing else may get through.
 */
export function city(
  req: Pick<RequestLike, 'headers' | 'ip'>,
  header?: string,
  trusted: TrustedPeer = defaultTrustedPeer,
): string | null {
  if (header === undefined || !trusted(req.ip)) return null;
  return plainCity(single(req.headers[header]));
}
