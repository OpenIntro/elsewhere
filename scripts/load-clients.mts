#!/usr/bin/env -S npx tsx --conditions=source
/**
 * Simulated load: N headless Colyseus SDK clients random-walking with valid
 * moves (shared resolveMovement, 15 Hz, adopting server corrections), and
 * optionally one real browser (Playwright, global install) that reports its
 * frame-time stats via window.__ELSEWHERE__.snapshot().frame.
 *
 *   npx tsx --conditions=source scripts/load-clients.mts [--clients 40] [--seconds 30]
 *       [--server http://localhost:2604] [--browser http://localhost:5184] [--spread-addresses]
 *
 * The bots join without a session token, so each one makes a new guest profile. Since cycle 08 (per-address
 * join limits) a server takes at most 10 such joins from one address (then 1 per 5 s): more than 10 bots
 * need --spread-addresses, which gives every bot its own X-Forwarded-For address, and a TEST server run
 * with TRUST_PROXY=1 (it then believes the last X-Forwarded-For entry; never use that without a real proxy
 * in front). Without the flag, a refused join is reported with this hint.
 *
 * Cycle 10 (Brief TS) — rejoin: a bot whose room closes or errors (a server restart, a dropped socket) stops
 * sending and joins again like a client would: after a jittered backoff (0.5-3 s), at most 5 join attempts,
 * through its own address (the same X-Forwarded-For with --spread-addresses). While the server does not answer
 * /api/health at all (it is restarting) the bot waits, polling health on the same backoff, without spending an
 * attempt or a matchmake POST. A 429 from the matchmake bucket counts as an attempt and is waited out
 * (Retry-After): bots never rejoin faster than the per-address buckets allow. The SDK's own same-session
 * reconnection is off for bots, so a restart is measured as the fresh join it is. The summary reports
 * `rejoined n/N` (bots back / bots dropped), the slowest rejoin (drop → moving again), corrections before the
 * first drop and after it, and the matchmake 429s seen while rejoining.
 *
 * Prints JSON with per-phase numbers. Exit code 0 unless the bots fail to join (or a dropped bot fails to rejoin).
 */
import { createRequire } from 'node:module';
import { Client, type Room } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C, isWalkable, resolveMovement, type CorrectionPayload } from '@elsewhere/shared';

const args = process.argv.slice(2);
const arg = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const N = Number(arg('clients', '40'));
const SECONDS = Number(arg('seconds', '30'));
const SERVER = arg('server', 'http://localhost:2604');
const BROWSER_URL = arg('browser', '');
const SPREAD = args.includes('--spread-addresses');
/** Bot i's own address (198.18.0.0/15, the benchmarking range), sent as X-Forwarded-For with --spread-addresses. */
const botAddress = (i: number) => `198.18.${Math.floor(i / 250) % 256}.${(i % 250) + 1}`;

interface Bot {
  i: number;
  client: Client;
  room: Room;
  /** In a room and sending (false from a drop until the rejoin has its position). */
  connected: boolean;
  /** When the current drop happened (performance.now()), or null. */
  droppedAt: number | null;
  rejoins: number;
  /** Why the last rejoin gave up, if it did. */
  gaveUp: string | null;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  turnAt: number;
  seq: number;
  speed: number;
  corrections: number;
  sent: number;
}

const log = (...a: unknown[]) => console.log('[load]', ...a);

/** Rejoin backoff (Brief TS): at most this many join attempts after a drop, 0.5-3 s apart (jittered). */
const REJOIN_TRIES = 5;
const rejoinDelay = (attempt: number) => Math.round(Math.max(500, Math.min(3000, 500 * 2 ** attempt) * (0.6 + Math.random() * 0.4)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
/** Before the first drop / after it (a restart mid-run): corrections, and moves sent. */
let firstDropAt: number | null = null;
const tally = { correctionsBefore: 0, correctionsAfter: 0, matchmake429: 0, rejoinMs: [] as number[] };

const botClient = (i: number) => new Client(SERVER, SPREAD ? { headers: { 'x-forwarded-for': botAddress(i) } } : undefined);

/** One join through the bot's own client (its own address with --spread-addresses). */
async function joinRoom(client: Client, i: number): Promise<Room> {
  try {
    return await client.joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, name: `Bot ${i + 1}` });
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (/rate_limited|429/.test(msg) && !SPREAD) throw new Error(`bot ${i + 1}: ${msg} — the server limits new guests per address; use --spread-addresses against a test server with TRUST_PROXY=1`);
    throw err;
  }
}

/** Wire a (re)joined room to its bot and wait for the bot's position in the synced state. */
async function attach(bot: Bot, room: Room): Promise<void> {
  bot.room = room;
  // Bots rejoin themselves (below): no same-session reconnection by the SDK.
  room.reconnection.enabled = false;
  for (const t of Object.values(S2C)) room.onMessage(t, () => undefined);
  room.onMessage(S2C.correction, (c: CorrectionPayload) => {
    if (bot.room !== room) return;
    bot.x = c.x;
    bot.z = c.z;
    bot.corrections++;
    if (firstDropAt === null) tally.correctionsBefore++;
    else tally.correctionsAfter++;
  });
  const lost = (why: string) => {
    if (stopping || bot.room !== room || !bot.connected) return;
    bot.connected = false;
    bot.droppedAt = performance.now();
    firstDropAt ??= bot.droppedAt;
    log(`bot ${bot.i + 1}: room closed (${why}); rejoining`);
    void rejoin(bot);
  };
  room.onLeave((code) => lost(`leave ${code}`));
  room.onError((code, message) => lost(`error ${code} ${message ?? ''}`.trim()));
  // Initial position from synced state.
  await new Promise<void>((resolve) => {
    const check = () => {
      const st = room.state as { players?: { get(id: string): { x: number; z: number } | undefined } };
      const me = st.players?.get(room.sessionId);
      if (me) {
        bot.x = me.x;
        bot.z = me.z;
        resolve();
      } else setTimeout(check, 50);
    };
    check();
  });
  bot.connected = true;
}

async function joinBot(i: number): Promise<Bot> {
  const client = botClient(i);
  const room = await joinRoom(client, i);
  const bot: Bot = { i, client, room, connected: false, droppedAt: null, rejoins: 0, gaveUp: null, x: 0, z: 0, dirX: 1, dirZ: 0, turnAt: 0, seq: 0, speed: Math.random() < 0.3 ? CONFIG.movement.runSpeed : CONFIG.movement.walkSpeed, corrections: 0, sent: 0 };
  await attach(bot, room);
  return bot;
}

/** Is the server answering at all (a restart in progress answers nothing)? */
async function serverUp(): Promise<boolean> {
  try {
    return (await fetch(`${SERVER}/api/health`, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

/** Brief TS: join again after a drop, with backoff, at most REJOIN_TRIES attempts; waits while the server is down. */
async function rejoin(bot: Bot): Promise<void> {
  const t0 = bot.droppedAt ?? performance.now();
  let lastErr = '';
  for (let attempt = 0; attempt < REJOIN_TRIES && !stopping; ) {
    await sleep(rejoinDelay(attempt));
    if (stopping) return;
    // Down (restarting): wait for it on the same backoff; this spends no attempt and sends no matchmake POST.
    if (!(await serverUp())) {
      if (performance.now() - t0 > 120_000) {
        lastErr = 'server not back within 120 s';
        break;
      }
      continue;
    }
    attempt++;
    try {
      const room = await joinRoom(bot.client, bot.i);
      if (stopping) {
        await room.leave(true).catch(() => undefined);
        return;
      }
      await attach(bot, room);
      bot.rejoins++;
      bot.droppedAt = null;
      bot.turnAt = 0;
      tally.rejoinMs.push(Math.round(performance.now() - t0));
      return;
    } catch (err) {
      lastErr = String((err as Error)?.message ?? err);
      const code = (err as { code?: number })?.code;
      if (code === 429 || /rate_limited|429/.test(lastErr)) {
        tally.matchmake429++;
        // Never faster than the bucket: wait at least its Retry-After (seconds; the message does not carry it, so 1 s+).
        const ra = Number((err as { headers?: Record<string, string> })?.headers?.['retry-after']);
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000);
      }
    }
  }
  if (!stopping && !bot.connected) {
    bot.gaveUp = lastErr || 'stopped';
    log(`bot ${bot.i + 1}: gave up rejoining after ${REJOIN_TRIES} attempts: ${bot.gaveUp}`);
  }
}

function step(bot: Bot, dt: number, now: number): void {
  // Dropped (or rejoining): nothing is sent, so nothing is counted.
  if (!bot.connected) return;
  if (now > bot.turnAt) {
    const a = Math.random() * Math.PI * 2;
    bot.dirX = Math.sin(a);
    bot.dirZ = Math.cos(a);
    bot.turnAt = now + 1500 + Math.random() * 3500;
  }
  const to = { x: bot.x + bot.dirX * bot.speed * dt, z: bot.z + bot.dirZ * bot.speed * dt };
  const next = resolveMovement({ x: bot.x, z: bot.z }, to);
  if (Math.hypot(next.x - bot.x, next.z - bot.z) < bot.speed * dt * 0.3 || !isWalkable(next)) bot.turnAt = 0; // blocked: turn
  // Keep the crowd around the plaza so the browser sees them.
  if (Math.hypot(next.x, next.z - 2) > 26) {
    bot.dirX = -next.x / Math.hypot(next.x, next.z - 2);
    bot.dirZ = -(next.z - 2) / Math.hypot(next.x, next.z - 2);
  }
  bot.x = next.x;
  bot.z = next.z;
  bot.seq++;
  bot.sent++;
  try {
    bot.room.send(C2S.move, { x: bot.x, z: bot.z, rot: Math.atan2(bot.dirX, bot.dirZ), anim: bot.speed > 4 ? 'run' : 'walk', seq: bot.seq });
  } catch {
    /* the socket just closed: onLeave marks the bot dropped */
  }
}

async function loadPlaywright(): Promise<typeof import('playwright')> {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    return import('playwright');
  }
}

type FrameStats = { n: number; avg: number; p95: number; max: number; over50: number };

const bots: Bot[] = [];
let browser: import('playwright').Browser | null = null;
try {
  let page: import('playwright').Page | null = null;
  if (BROWSER_URL) {
    const { chromium } = await loadPlaywright();
    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    const ctx = await browser.newContext({ viewport: { width: 960, height: 640 } });
    page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(BROWSER_URL);
    await page.waitForFunction(() => window.__ELSEWHERE__?.snapshot().connection === 'connected', null, { timeout: 30_000 });
    await new Promise((r) => setTimeout(r, 4000));
    const base = (await page.evaluate(() => window.__ELSEWHERE__!.snapshot().frame)) as FrameStats;
    log('browser baseline (alone):', JSON.stringify(base));
    (globalThis as { __errors?: string[] }).__errors = errors;
  }

  const t0 = Date.now();
  for (let i = 0; i < N; i += 10) {
    const batch = await Promise.all(Array.from({ length: Math.min(10, N - i) }, (_, k) => joinBot(i + k)));
    bots.push(...batch);
  }
  log(`${bots.length} bots joined in ${Date.now() - t0} ms`);

  const interval = 1000 / CONFIG.movement.sendRateHz;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    for (const b of bots) step(b, dt, now);
  }, interval);

  const samples: { t: number; frame: FrameStats; players: number; remotesVisible: number; connection: string }[] = [];
  const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 5000));
    if (page) {
      const s = (await page.evaluate(() => {
        const snap = window.__ELSEWHERE__!.snapshot();
        return { perf: snap.perf, frame: snap.frame, players: snap.players.length, remotes: (snap.remotes as { visible: boolean }[]).filter((r) => r.visible).length, connection: snap.connection };
      })) as { perf: Record<string, { avgMs: number; maxMs: number }>; frame: FrameStats; players: number; remotes: number; connection: string };
      samples.push({ t: Math.round((Date.now() - t0) / 1000), frame: s.frame, players: s.players, remotesVisible: s.remotes, connection: s.connection });
      log(`t=${samples.at(-1)!.t}s players=${s.players} visibleRemotes=${s.remotes} frame avg=${s.frame.avg.toFixed(1)}ms p95=${s.frame.p95.toFixed(1)}ms max=${s.frame.max.toFixed(1)}ms >50ms=${s.frame.over50}/${s.frame.n} | CPU per frame: ${Object.entries(s.perf ?? {}).map(([k, v]) => `${k} ${v.avgMs.toFixed(2)}ms (max ${v.maxMs.toFixed(1)})`).join(', ')}`);
    } else {
      log(`t=${Math.round((Date.now() - t0) / 1000)}s bots=${bots.length} connected=${bots.filter((b) => b.connected).length}`);
    }
  }
  clearInterval(timer);

  if (page) {
    // Responsiveness: a key press while loaded must move the player promptly.
    const before = (await page.evaluate(() => window.__ELSEWHERE__!.snapshot().local)) as { x: number; z: number };
    const tPress = Date.now();
    await page.keyboard.down('KeyS');
    await page.waitForFunction(
      (b) => {
        const l = window.__ELSEWHERE__!.snapshot().local;
        return Math.hypot(l.x - b.x, l.z - b.z) > 0.3;
      },
      before,
      { timeout: 5000 },
    );
    const latency = Date.now() - tPress;
    await page.keyboard.up('KeyS');
    log(`input→movement latency under load: ${latency} ms (includes Playwright round trips)`);
  }
  const corrections = bots.reduce((a, b) => a + b.corrections, 0);
  const sent = bots.reduce((a, b) => a + b.sent, 0);
  log(`bot moves sent=${sent} corrections=${corrections} (${((corrections / Math.max(1, sent)) * 100).toFixed(2)}%)`);
  // Brief TS: who dropped, who is back, how long the slowest took.
  const dropped = bots.filter((b) => b.rejoins > 0 || b.droppedAt !== null || b.gaveUp);
  const back = dropped.filter((b) => b.connected);
  const slowest = tally.rejoinMs.length ? Math.max(...tally.rejoinMs) : null;
  const rejoin = { dropped: dropped.length, rejoined: back.length, slowestMs: slowest, correctionsBefore: tally.correctionsBefore, correctionsAfter: tally.correctionsAfter, matchmake429: tally.matchmake429, gaveUp: dropped.filter((b) => b.gaveUp).map((b) => `bot ${b.i + 1}: ${b.gaveUp}`).slice(0, 5) };
  log(`rejoined ${back.length}/${dropped.length}${slowest !== null ? `, slowest ${(slowest / 1000).toFixed(1)} s` : ''}; corrections before the first drop ${tally.correctionsBefore}, after ${tally.correctionsAfter}; matchmake 429 while rejoining ${tally.matchmake429}`);
  if (back.length < dropped.length) process.exitCode = 1;
  const errors = (globalThis as { __errors?: string[] }).__errors ?? [];
  log(`browser console errors: ${errors.length}`, errors.slice(0, 5));
  console.log(JSON.stringify({ clients: bots.length, seconds: SECONDS, samples, corrections, sent, rejoin, consoleErrors: errors.length }, null, 1));
} catch (err) {
  console.error('[load] FAIL', err);
  process.exitCode = 1;
} finally {
  stopping = true;
  await Promise.all(bots.map((b) => b.room.leave(true).catch(() => undefined)));
  await browser?.close();
}
