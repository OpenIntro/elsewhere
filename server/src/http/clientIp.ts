/**
 * The one place the server decides which address a request came from (per-IP rate limits).
 *
 * TRUST_PROXY off: the socket's peer address; forwarding headers are ignored (anyone can send them).
 * TRUST_PROXY on (one trusted proxy in front, e.g. Fly's edge):
 *   1. `Fly-Client-IP`, which Fly's proxy sets itself;
 *   2. else the LAST `X-Forwarded-For` entry — the one the proxy appended. Earlier entries are
 *      whatever the client sent and are never used.
 * Anything that is not a syntactically valid IP falls back to the socket address. IPv4-mapped
 * IPv6 (`::ffff:1.2.3.4`) becomes plain IPv4 so one client has one address.
 */
import { isIP } from 'node:net';

type HeaderValue = string | string[] | undefined;
export interface RequestLike {
  headers: Record<string, HeaderValue>;
  socket?: { remoteAddress?: string | undefined } | null;
}

/** Longest textual IPv6 (with an embedded IPv4 tail) is 45 chars; allow a zone id on top. */
const MAX_IP_LEN = 64;

/** A valid IP in canonical-ish form, or null. Strips an IPv6 zone id and unwraps IPv4-mapped IPv6. */
export function normalizeIp(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  let ip = raw.trim();
  if (!ip || ip.length > MAX_IP_LEN) return null;
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  const v = isIP(ip);
  if (v === 4) return ip;
  if (v !== 6) return null;
  ip = ip.toLowerCase();
  const full = expandIpv6(ip);
  if (full?.startsWith('0000:0000:0000:0000:0000:ffff:')) {
    const [hi, lo] = full.split(':').slice(6).map((g) => Number.parseInt(g, 16)) as [number, number];
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return ip;
}

/** Eight 4-digit groups for a valid IPv6 address (dotted IPv4 tail converted), else null. */
export function expandIpv6(ip: string): string | null {
  if (isIP(ip) !== 6) return null;
  let s = ip.toLowerCase();
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    s = s.slice(0, v4.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [head, tail] = s.includes('::') ? s.split('::') as [string, string] : [s, undefined];
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : Array<string>(8 - h.length - t.length).fill('0');
  const groups = [...h, ...fill, ...t];
  return groups.length === 8 ? groups.map((g) => g.padStart(4, '0')).join(':') : null;
}

function single(v: HeaderValue): string | undefined {
  // Node joins repeated X-Forwarded-For lines with ", " already; for others an array means duplicates.
  return Array.isArray(v) ? v.join(',') : v;
}

/** The client address of an HTTP request (or a websocket upgrade request). */
export function clientIp(req: RequestLike, trustProxy: boolean): string {
  const socketIp = normalizeIp(req.socket?.remoteAddress) ?? 'unknown';
  if (!trustProxy) return socketIp;
  const fly = single(req.headers['fly-client-ip']);
  if (fly !== undefined && !fly.includes(',')) {
    const ip = normalizeIp(fly);
    if (ip) return ip;
  }
  const xff = single(req.headers['x-forwarded-for']);
  if (xff !== undefined && xff.length <= 4096) {
    const last = xff.slice(xff.lastIndexOf(',') + 1);
    const ip = normalizeIp(last);
    if (ip) return ip;
  }
  return socketIp;
}

/**
 * The rate-limit bucket for an address: IPv4 as is; IPv6 by its /64, since one subscriber is
 * normally handed a whole /64 and could otherwise rotate through 2^64 addresses.
 */
export function rateLimitKey(ip: string): string {
  const full = expandIpv6(ip);
  return full ? `${full.split(':').slice(0, 4).join(':')}::/64` : ip;
}
