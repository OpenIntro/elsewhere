/**
 * Per-address limits that live outside Express: the Colyseus matchmake routes (served by
 * Colyseus's own request listener, ahead of Express) and the websocket join, whose `onAuth`
 * context has no socket address of its own (its `ip` is the client-supplied first
 * X-Forwarded-For hop, so it is never used).
 *
 * One limiter for the HTTP routes and the join path, so `auth` is a single bucket per address
 * whether a guest is made by POST /api/session/guest or by joining without a valid token.
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { matchMaker } from '@colyseus/core';
import { RateLimiter } from '../moderation/rateLimit.js';
import { clientIp, rateLimitKey, type RequestLike } from './clientIp.js';

export const addressLimiter = new RateLimiter();

/**
 * Request header the upgrade guard writes the caller's rate-limit key into, for `onAuth` to read.
 * The name carries a per-process random part, so a client cannot send it itself.
 */
export const ADDRESS_KEY_HEADER = `x-elsewhere-addr-${randomBytes(8).toString('hex')}`;

/** Rate-limit key of a request: client address per http/clientIp.ts, IPv6 by /64. */
export function addressKey(req: RequestLike, trustProxy: boolean): string {
  return rateLimitKey(clientIp(req, trustProxy));
}

/** The key the upgrade guard stored on a websocket join (`'unknown'` when the guard is not installed). */
export function joinAddressKey(context: { headers?: { get(name: string): string | null } } | undefined): string {
  return context?.headers?.get(ADDRESS_KEY_HEADER) || 'unknown';
}

function isMatchmake(req: IncomingMessage): boolean {
  if (req.method !== 'POST') return false;
  const prefix = `/${matchMaker.controller.matchmakeRoute}/`;
  const raw = req.url ?? '/';
  if (raw.startsWith(prefix)) return true;
  try {
    return new URL(raw, 'http://local').pathname.startsWith(prefix);
  } catch {
    return false;
  }
}

/**
 * Cycle 10 (Brief MQ): the join limits of one POST /matchmake/* from `key`. Takes a `matchmake` token (60, 1/s:
 * households behind one address, the post-deploy reload wave) and then a `matchmakeBurst` token (10, 0.5/s: one
 * address cannot reserve enough seats in a burst to fill a room). Both are taken on every POST, so a refusal of
 * either still spends the other (a client that keeps hammering does not save up). Returns 0 when the join may go
 * on, else the larger of the two waits in ms (the 429's Retry-After).
 */
export function takeMatchmake(limiter: RateLimiter, key: string): number {
  const perMinute = limiter.take(key, 'matchmake');
  const burst = limiter.take(key, 'matchmakeBurst');
  return Math.max(perMinute, burst);
}

/**
 * Install on the HTTP server once Colyseus has bound its routes (after `listen()`):
 * - every websocket upgrade gets its address key in ADDRESS_KEY_HEADER;
 * - POST /matchmake/* takes a `matchmake` and a `matchmakeBurst` token per address (takeMatchmake), else 429
 *   (Retry-After) before Colyseus sees it, so a refused request reserves no seat.
 */
export function guardClientAddresses(server: Server, trustProxy: boolean, limiter: RateLimiter = addressLimiter): void {
  server.prependListener('upgrade', (req: IncomingMessage) => {
    req.headers[ADDRESS_KEY_HEADER] = addressKey(req, trustProxy);
  });

  const handlers = server.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (isMatchmake(req)) {
      const wait = takeMatchmake(limiter, addressKey(req, trustProxy));
      if (wait > 0) {
        const cors = { ...matchMaker.controller.DEFAULT_CORS_HEADERS, ...matchMaker.controller.getCorsHeaders(new Headers(req.headers as Record<string, string>)) };
        res.writeHead(429, { ...cors, 'content-type': 'application/json', 'retry-after': String(Math.ceil(wait / 1000)) });
        res.end(JSON.stringify({ code: 429, error: 'rate_limited: too many join attempts from this address; try again shortly' }));
        req.resume();
        return;
      }
    }
    for (const h of handlers) h.call(server, req, res);
  });
}
