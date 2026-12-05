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
 * The `@colyseus/core` versions whose matchmake routes are known to be served from the HTTP
 * server's `request` listeners (what `guardClientAddresses` wraps). Upgrading Colyseus means
 * re-running server/test/joinLimits.test.ts and adding the new version here once it passes.
 */
export const MATCHMAKE_GUARD_CHECKED = ['0.18.30'] as const;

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
 * Install on the HTTP server once Colyseus has bound its routes (after `listen()`):
 * - every websocket upgrade gets its address key in ADDRESS_KEY_HEADER;
 * - POST /matchmake/* takes a `matchmake` token per address, else 429 (Retry-After).
 *
 * Returns how many `request` listeners it took over. Colyseus 0.18 serves matchmake from one of
 * them; 0 means matchmaking is not rate-limited (the caller logs an error; boot goes on).
 */
export function guardClientAddresses(server: Server, trustProxy: boolean, limiter: RateLimiter = addressLimiter): { wrapped: number } {
  server.prependListener('upgrade', (req: IncomingMessage) => {
    req.headers[ADDRESS_KEY_HEADER] = addressKey(req, trustProxy);
  });

  const handlers = server.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
  server.removeAllListeners('request');
  server.on('request', function matchmakeGuard(req: IncomingMessage, res: ServerResponse) {
    if (isMatchmake(req)) {
      const wait = limiter.take(addressKey(req, trustProxy), 'matchmake');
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
  return { wrapped: handlers.length };
}
