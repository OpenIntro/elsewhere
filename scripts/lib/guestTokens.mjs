/**
 * Guest session tokens for test tooling (load scripts), obtained through the server's normal,
 * rate-limited routes: no server knob, no limit loosened, no trusted address.
 *
 * - `guestTokens(server, n, { cacheFile })` returns `n` guest tokens. Valid tokens are reused from
 *   `cacheFile`; the missing ones are created with POST /api/session/guest { name }, paced by the
 *   server's own answers (on 429 it waits the Retry-After the server sent, never less). A first run
 *   against a fresh server therefore creates guests at the server's guest rate (the per-address
 *   `auth` bucket: about 10 at once, then 1 per 5 s); later runs reuse them.
 * - Cached tokens are checked with GET /api/profile (Bearer): the per-address `rest` bucket, not
 *   `auth`. (POST /api/session/guest { token } would also validate a token, but every call takes an
 *   `auth` token, so re-checking 40 cached tokens would itself take minutes.)
 * - `matchmakePaced(server, room, options)` reserves a seat (POST /matchmake/joinOrCreate/<room>)
 *   and honours the guard's 429 + Retry-After the same way; hand the reservation to the SDK's
 *   `client.consumeSeatReservation(...)`.
 *
 * Every 429 is counted in `limitStats` so a script can report that the limits were met and honoured.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 429s met so far, per route, and the total time spent waiting on Retry-After. */
export const limitStats = { guest429: 0, rest429: 0, matchmake429: 0, waitedMs: 0 };

/** Default cache file for a server URL: e2e-results/guest-tokens-<host>-<port>.json (git-ignored). */
export function defaultTokenCache(server) {
  const u = new URL(server);
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return path.join(ROOT, 'e2e-results', `guest-tokens-${u.hostname}-${port}.json`);
}

function retryAfterMs(res) {
  const s = Number(res.headers.get('retry-after'));
  // The server always sends Retry-After with a 429; if it ever did not, wait a whole second.
  return (Number.isFinite(s) && s > 0 ? s : 1) * 1000;
}

/** fetch that waits out every 429 for exactly the server's Retry-After (never retries faster). */
async function pacedFetch(url, init, kind, log) {
  for (;;) {
    const res = await fetch(url, init);
    if (res.status !== 429) return res;
    await res.arrayBuffer().catch(() => undefined);
    const wait = retryAfterMs(res);
    limitStats[`${kind}429`]++;
    limitStats.waitedMs += wait;
    log?.(`429 from ${new URL(url).pathname} (${kind}); waiting Retry-After ${wait / 1000} s`);
    await sleep(wait);
  }
}

function readCache(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw?.tokens) ? raw.tokens.filter((t) => typeof t === 'string' && t.length > 0 && t.length < 4096) : [];
  } catch {
    return [];
  }
}

function writeCache(file, server, tokens) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ server, savedAt: new Date().toISOString(), tokens }, null, 1)}\n`);
}

/**
 * @param {string} server  http(s)://host:port
 * @param {number} n       tokens wanted
 * @param {{ cacheFile?: string, namePrefix?: string, log?: (msg: string) => void }} [opts]
 * @returns {Promise<{ tokens: string[], reused: number, created: number, ms: number }>}
 */
export async function guestTokens(server, n, opts = {}) {
  const cacheFile = opts.cacheFile ?? defaultTokenCache(server);
  const prefix = opts.namePrefix ?? 'Load';
  const log = opts.log;
  const t0 = Date.now();
  const cached = readCache(cacheFile);
  const tokens = [];
  // Check cached tokens one by one (sequential: the server's `rest` answers pace it).
  let checked = 0;
  for (; checked < cached.length && tokens.length < n; checked++) {
    const token = cached[checked];
    const res = await pacedFetch(`${server}/api/profile`, { headers: { authorization: `Bearer ${token}` } }, 'rest', log);
    await res.arrayBuffer().catch(() => undefined);
    if (res.ok) tokens.push(token);
  }
  const reused = tokens.length;
  // Cached tokens not needed this run stay in the cache unchecked; invalid ones are dropped.
  const keepUnchecked = cached.slice(checked);
  if (reused < n) log?.(`${reused} cached guest tokens valid; creating ${n - reused} at the server's guest rate (about 1 per 5 s after the first 10)`);
  while (tokens.length < n) {
    const res = await pacedFetch(
      `${server}/api/session/guest`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `${prefix} ${tokens.length + 1}` }) },
      'guest',
      log,
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok || typeof body.token !== 'string') throw new Error(`guest session failed: HTTP ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
    tokens.push(body.token);
    // Save as we go, so an interrupted first run still keeps what it paid for.
    writeCache(cacheFile, server, [...tokens, ...keepUnchecked]);
  }
  writeCache(cacheFile, server, [...tokens, ...keepUnchecked]);
  return { tokens, reused, created: tokens.length - reused, ms: Date.now() - t0 };
}

/**
 * Reserve a seat in `room` (POST /matchmake/joinOrCreate/<room>), waiting out the per-address
 * `matchmake` guard's 429 for its Retry-After. Returns the seat reservation for
 * `new Client(server).consumeSeatReservation(reservation)`.
 */
export async function matchmakePaced(server, room, options, log) {
  const res = await pacedFetch(
    `${server}/matchmake/joinOrCreate/${encodeURIComponent(room)}`,
    { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(options) },
    'matchmake',
    log,
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`matchmake failed: HTTP ${res.status} ${body.error ?? body.message ?? ''}`);
  return body;
}
