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
 * The join limits of one POST /matchmake/* from `key` (cycle 10 Brief MQ; order changed in cycle 11 Brief JR).
 * Takes a `matchmakeBurst` token (10, 0.5/s: one address cannot reserve enough seats in a burst to fill a room)
 * FIRST; if the burst refuses, returns its wait and does not touch `matchmake`, so a refused join attempt never uses
 * up the address's per-minute allowance (a class behind one address that keeps retrying is not locked out for a
 * minute). Only when the burst grants is a `matchmake` token taken (60, 1/s: households behind one address, the
 * post-deploy reload wave); a refusal there returns its wait (the burst token is then spent, which only happens
 * after 60 seats in a minute). The burst grants at most 10 + 0.5/s, so the per-minute bucket is now a backstop.
 * Returns 0 when the join may go on, else the wait in ms (the 429's Retry-After).
 */
export function takeMatchmake(limiter: RateLimiter, key: string): number {
  const burst = limiter.take(key, 'matchmakeBurst');
  if (burst > 0) return burst;
  return limiter.take(key, 'matchmake');
}

/**
 * Install on the HTTP server once Colyseus has bound its routes (after `listen()`):
 * - every websocket upgrade gets its address key in ADDRESS_KEY_HEADER;
 * - POST /matchmake/* takes a `matchmakeBurst` token, then (only if granted) a `matchmake` token per address
 *   (takeMatchmake), else 429 (Retry-After; the text names the same number of seconds) before Colyseus sees it, so
 *   a refused request reserves no seat.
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
        const retryAfter = Math.ceil(wait / 1000);
        res.writeHead(429, { ...cors, 'content-type': 'application/json', 'retry-after': String(retryAfter) });
        res.end(JSON.stringify({ code: 429, error: `rate_limited: too many join attempts from this address; try again in ${retryAfter} s` }));
        req.resume();
        return;
      }
    }
    for (const h of handlers) h.call(server, req, res);
  });
}
