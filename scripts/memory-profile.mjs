#!/usr/bin/env node
/**
 * Brief MM — where the server's memory goes. Measures the REAL production build (`npm run build` first) on a
 * fresh world and on a seeded world, three runs by default, and prints a table (ranges across runs, the load
 * average next to each run) for docs/DEPLOY.md "If the machine runs out of memory".
 *
 *   npm run build && npm run memory-profile                 # 3 runs
 *   node scripts/memory-profile.mjs --runs 1 --json out.json
 *   MEMORY_PROFILE_NODE_OPTIONS=--max-old-space-size=256 node scripts/memory-profile.mjs --runs 1   # a heap cap
 *
 * Steps (process.memoryUsage(): rss, heapUsed, heapTotal, external, arrayBuffers):
 *  - `modules`, `pglite open`, `migrations`: a separate Node process that loads the built persistence layer
 *    and opens a data directory (the server does these inside persistence.init(), which logs nothing): for the
 *    fresh world another empty one (the server's own boot is the first boot on its empty directory, as on a new
 *    Fly volume), for the seeded world the seeded one before the server opens it (a restart);
 *  - from the server itself, only through its log (MEMORY_PROFILE=1: `[memory] step=… rss=…` once services are
 *    up, then a sample every second; never a route): `services`, `idle` (5 s later), `first room` (one protocol
 *    client joined), `pieces + home` (seeded world: a hut, two walls and a home placed through the real
 *    protocol, scripts/lib/seed.mjs), `10 clients` (ten protocol clients joined and moving a little),
 *    `gazette compile` (POST /api/admin/gazette/compile over the whole week), `disk report`
 *    (GET /api/admin/disk), `backup` (GET /api/admin/backup, downloaded and dropped);
 *  - `peak` per step: the highest VmRSS read from /proc every 100 ms while the step ran; `VmHWM` at the end.
 *
 * Seeded world: 12,000 world events appended through the persistence API (persistence.events.append) into a
 * temp data dir before the server starts, spread over this ISO week up to a minute ago.
 *
 * Env: MEMORY_PROFILE_PORT (default 2726, shared with e2e:memory: never run both at once), MEMORY_PROFILE_VERBOSE=1,
 * MEMORY_PROFILE_NODE_OPTIONS (passed to the server as NODE_OPTIONS, e.g. a heap cap).
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@colyseus/sdk';
import { CONFIG, PIECES, ROOM_NAME, natureBlocking } from '@elsewhere/shared';
import { builderClient } from './lib/seed.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const run = promisify(execFile);
const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (i < 0) return dflt;
  return args[i].includes('=') ? args[i].split('=').slice(1).join('=') : args[i + 1];
};
const RUNS = Number(argVal('--runs', 3));
const JSON_OUT = argVal('--json', null);
const PORT = Number(process.env.MEMORY_PROFILE_PORT ?? 2726);
const VERBOSE = !!process.env.MEMORY_PROFILE_VERBOSE;
const NODE_OPTIONS = process.env.MEMORY_PROFILE_NODE_OPTIONS ?? '';
const ADMIN = `memprof-${randomBytes(12).toString('hex')}`;
const MB = 1024 * 1024;
const DAY = 86_400_000;
const SEED_EVENTS = 12_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...x) => console.log('[memory-profile]', ...x);
const mb = (n) => (n === null || n === undefined ? '?' : Math.round(n / MB));
const load = () => os.loadavg().map((l) => l.toFixed(2)).join(' ');
const weekStartOf = (ms) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY;
};

/** The hut from e2e:helpers / e2e:disk (roofed, with a doorway): becomes a home. */
const V = (k) => PIECES[k].variants[0].id;
const HUT = [
  { kind: 'wall', x: -24, z: 17, rot: 0 },
  { kind: 'wall', x: -22, z: 17, rot: 0 },
  { kind: 'wall', x: -25, z: 18, rot: 1 },
  { kind: 'wall', x: -25, z: 20, rot: 1 },
  { kind: 'wall', x: -21, z: 18, rot: 1 },
  { kind: 'wall', x: -21, z: 20, rot: 1 },
  { kind: 'doorway', x: -24, z: 21, rot: 0 },
  { kind: 'wall_window', x: -22, z: 21, rot: 0 },
  { kind: 'house_roof', x: -23, z: 19, rot: 0, level: 1, params: { w: 4, d: 4, style: 'gable', pitch: 1 } },
  { kind: 'wall', x: -12, z: 26, rot: 0 },
  { kind: 'wall', x: -10, z: 26, rot: 0 },
].map((p) => ({ level: 0, ...p, variant: V(p.kind) }));
const HUT_RECT = { minX: -25.6, maxX: -20.4, minZ: 16.4, maxZ: 21.6 };

const KINDS = ['bell_rung', 'fountain_touched', 'player_returned', 'door_opened', 'sign_read', 'item_picked_up', 'mail_sent', 'piano_played', 'guestbook_signed', 'player_first_visit', 'sat_together', 'light_toggled'];
const PLACES = ['town_square', 'cafe', 'general_store', 'town_hall', 'workshop', 'woods', 'waterfront'];

/** Child process: open the data dir with the built persistence layer; optionally seed events first. */
async function persistenceSteps(dataDir, seed) {
  const code = `
    const mem = (step) => { const u = process.memoryUsage(); console.log(JSON.stringify({ step, rss: u.rss, heapUsed: u.heapUsed, heapTotal: u.heapTotal, external: u.external, arrayBuffers: u.arrayBuffers })); };
    const { openDb } = await import(${JSON.stringify(path.join(ROOT, 'server/dist/persistence/db.js'))});
    const { migrate } = await import(${JSON.stringify(path.join(ROOT, 'server/dist/persistence/migrations.js'))});
    const { createPersistence } = await import(${JSON.stringify(path.join(ROOT, 'server/dist/persistence/index.js'))});
    mem('modules');
    const seed = ${JSON.stringify(seed)};
    if (seed) {
      // 12,000 events through the persistence API, spread over this week up to a minute ago.
      const p = createPersistence({ dataDir: ${JSON.stringify(dataDir)} });
      await p.init();
      const kinds = ${JSON.stringify(KINDS)}, places = ${JSON.stringify(PLACES)};
      const from = seed.from, span = seed.to - seed.from;
      for (let i = 0; i < seed.n; i++) {
        const ts = from + Math.floor((i * span) / seed.n);
        const k = i % 60;
        await p.events.append({ id: ts.toString(36).padStart(9, '0') + String(i).padStart(6, '0'), ts, kind: kinds[i % kinds.length], actors: [{ profileId: 'seed' + k, name: 'Seed ' + k }], locationId: places[i % places.length], data: { n: i }, significance: i % 97 === 0 ? 1 : 0 });
      }
      await p.close();
      console.log(JSON.stringify({ seeded: seed.n }));
    } else {
    const db = await openDb({ dataDir: ${JSON.stringify(dataDir)} });
    mem('pglite open');
    await migrate(db);
    mem('migrations');
    await db.close();
    }
  `;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], { cwd: ROOT, maxBuffer: 16 * MB });
  return stdout
    .trim()
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l));
}

function vmStatus(pid, field) {
  try {
    const m = new RegExp(`${field}:\\s+(\\d+) kB`).exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Number(m[1]) * 1024 : null;
  } catch {
    return null;
  }
}

const LINE = /\[memory\] step=(\w+) rss=(\d+) heapUsed=(\d+) heapTotal=(\d+) external=(\d+) arrayBuffers=(\d+)/;
const parse = (l) => {
  const m = LINE.exec(l);
  return m ? { step: m[1], rss: +m[2], heapUsed: +m[3], heapTotal: +m[4], external: +m[5], arrayBuffers: +m[6], at: Date.now() } : null;
};

/** Each visitor stands for its own address (TRUST_PROXY=1 on this server), as real visitors would. */
let visitor = 0;
async function guest(base, name) {
  const r = await fetch(`${base}/api/session/guest`, { method: 'POST', headers: { 'content-type': 'application/json', 'fly-client-ip': `198.51.100.${++visitor}` }, body: JSON.stringify({ name }) });
  if (!r.ok) throw new Error(`guest ${r.status}`);
  return (await r.json()).token;
}
async function protocolClient(base, name) {
  const token = await guest(base, name);
  const room = await new Client(base.replace(/^http/, 'ws')).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, token });
  room.onMessage('*', () => undefined);
  return room;
}
const admin = (base, p, init = {}) => fetch(base + p, { ...init, headers: { authorization: `Bearer ${ADMIN}`, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) } });

/** One world (fresh or seeded): persistence steps, then the server's own steps. */
async function profileWorld(kind) {
  const dataDir = tempDir(`elsewhere-memprof-${kind}-`);
  const out = { kind, load: load(), steps: [] };
  const now = Date.now();
  if (kind === 'seeded') {
    const from = Math.max(weekStartOf(now), now - 6 * DAY);
    const t0 = Date.now();
    const r = await persistenceSteps(dataDir, { n: SEED_EVENTS, from, to: now - 60_000 });
    log(`seeded ${r.at(-1)?.seeded} events in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  // Fresh: the server's own boot is the first one on an empty directory (as on a new volume), so the separate
  // process measures opening a second empty directory. Seeded: both open the seeded directory (a restart).
  const stepsDir = kind === 'fresh' ? tempDir('elsewhere-memprof-fresh2-') : dataDir;
  for (const s of await persistenceSteps(stepsDir, null)) out.steps.push({ ...s, where: 'persistence process' });

  const h = createServer({
    port: PORT,
    dataDir,
    label: `memprof-${kind}`,
    verbose: VERBOSE,
    logPrefix: `[memory-profile] ${kind}: `,
    env: {
      ADMIN_TOKEN: ADMIN,
      TRUST_PROXY: '1',
      MEMORY_PROFILE: '1',
      MEMORY_LIMIT_MB: '',
      MEMORY_WARN_PCT: '',
      BUILD_RANGE: '400',
      BUILD_RATE_CAPACITY: '1000',
      BUILD_RATE_PER_SECOND: '1000',
      GAZETTE_INTERVAL_MINUTES: '10080',
      ...(NODE_OPTIONS ? { NODE_OPTIONS } : {}),
    },
  });
  const samples = [];
  await h.start();
  const pid = h.proc.pid;
  for (const l of h.logs()) {
    const s = parse(l);
    if (s) samples.push(s);
  }
  h.proc.stdout.on('data', (d) => {
    for (const l of String(d).split('\n')) {
      const s = parse(l);
      if (s) samples.push(s);
    }
  });
  const services = samples.find((s) => s.step === 'services');
  if (!services) throw new Error('no [memory] step=services line (is the build current? MEMORY_PROFILE=1 reached the server?)');
  out.steps.push({ ...services, where: 'server log' });

  /** Run `fn`, watching VmRSS every 100 ms; then take the first server sample at least 1.2 s after it ended. */
  async function step(name, fn) {
    let peak = vmStatus(pid, 'VmRSS') ?? 0;
    const watch = setInterval(() => (peak = Math.max(peak, vmStatus(pid, 'VmRSS') ?? 0)), 100);
    let detail;
    try {
      detail = await fn();
    } finally {
      clearInterval(watch);
    }
    const ended = Date.now();
    let s = null;
    for (let i = 0; i < 100 && !s; i++) {
      s = samples.find((x) => x.step === 'sample' && x.at >= ended + 1200) ?? null;
      if (!s) await sleep(100);
    }
    if (!s) throw new Error(`no server sample after ${name}`);
    peak = Math.max(peak, s.rss);
    out.steps.push({ ...s, step: name, peak, where: 'server log', ...(detail ? { detail } : {}) });
    log(`${kind} ${name}: rss ${mb(s.rss)} MB (peak ${mb(peak)}), heap ${mb(s.heapUsed)}/${mb(s.heapTotal)}, external ${mb(s.external)} (arrayBuffers ${mb(s.arrayBuffers)})${detail ? ` — ${detail}` : ''}`);
  }

  const rooms = [];
  try {
    await step('idle', () => sleep(5000));
    await step('first room', async () => {
      rooms.push(await protocolClient(h.url, 'Visitor 1'));
    });
    if (kind === 'seeded') {
      await step('pieces + home', async () => {
        const b = await builderClient(h.url, { name: 'Builder' });
        try {
          const cleared = new Set();
          for (let n = natureBlocking(HUT_RECT, cleared); n; n = natureBlocking(HUT_RECT, cleared)) {
            await b.clear(n.id);
            cleared.add(n.id);
          }
          const placed = [];
          for (const p of HUT) {
            const r = await b.place(p);
            if (r.ok) placed.push(r.pieceId);
          }
          const res = new Promise((resolve) => {
            const t = setTimeout(() => resolve(null), 10_000);
            b.room.onMessage('home_result', (m) => {
              clearTimeout(t);
              resolve(m);
            });
          });
          b.room.send('home_set', { pieceId: placed[6] });
          const hr = await res;
          return `${placed.length}/${HUT.length} pieces placed, home ${hr?.ok ? 'made' : `refused (${JSON.stringify(hr)})`}`;
        } finally {
          await b.leave();
        }
      });
    }
    await step('10 clients', async () => {
      for (let i = rooms.length; i < 10; i++) rooms.push(await protocolClient(h.url, `Visitor ${i + 1}`));
      // Joined and receiving the world's state for 5 s.
      await sleep(5000);
      return `${rooms.length} protocol clients joined`;
    });
    await step('gazette compile', async () => {
      const t = Date.now();
      const r = await admin(h.url, '/api/admin/gazette/compile', { method: 'POST', body: JSON.stringify({ periodStart: Math.max(weekStartOf(t), t - 6 * DAY) - 1, periodEnd: t }) });
      const j = await r.json();
      return `${r.status}, ${j.issue ? `eventsRecorded ${j.issue.stats.eventsRecorded}` : 'no issue (too few events)'} in ${Date.now() - t} ms`;
    });
    await step('disk report', async () => {
      const r = await admin(h.url, '/api/admin/disk');
      const j = await r.json();
      out.diskLine = j.line;
      out.memoryLine = j.memory?.line;
      return `${r.status}; directory ${mb(j.pgliteDir?.bytes)} MB`;
    });
    await step('backup', async () => {
      const t = Date.now();
      const r = await admin(h.url, '/api/admin/backup');
      const bytes = (await r.arrayBuffer()).byteLength;
      if (r.status !== 200) return `${r.status} (refused)`;
      return `${(bytes / MB).toFixed(1)} MB in ${Date.now() - t} ms`;
    });
    out.vmHwm = vmStatus(pid, 'VmHWM');
    out.backupLine = h.logs().find((l) => l.includes('[backup] sent')) ?? null;
    out.loadAfter = load();
  } finally {
    for (const r of rooms) await r.leave().catch(() => undefined);
    await h.stop();
  }
  const errors = h.logs().filter((l) => /error|unhandled/i.test(l) && !l.includes('[memory]'));
  if (errors.length) out.serverErrors = errors.slice(0, 5);
  return out;
}

function table(runs) {
  const order = [];
  const by = new Map();
  for (const r of runs) {
    for (const s of r.steps) {
      const key = `${r.kind}|${s.step}`;
      if (!by.has(key)) {
        by.set(key, []);
        order.push(key);
      }
      by.get(key).push(s);
    }
  }
  const range = (xs) => {
    const v = xs.filter((x) => x !== undefined && x !== null);
    if (!v.length) return '–';
    const lo = mb(Math.min(...v));
    const hi = mb(Math.max(...v));
    return lo === hi ? `${lo}` : `${lo}-${hi}`;
  };
  const lines = ['| World | Step | rss MB | peak MB | heapUsed MB | heapTotal MB | external MB | of which arrayBuffers MB |', '|---|---|---|---|---|---|---|---|'];
  for (const key of order) {
    const [world, step] = key.split('|');
    const xs = by.get(key);
    lines.push(`| ${world} | ${step} | ${range(xs.map((s) => s.rss))} | ${range(xs.map((s) => s.peak))} | ${range(xs.map((s) => s.heapUsed))} | ${range(xs.map((s) => s.heapTotal))} | ${range(xs.map((s) => s.external))} | ${range(xs.map((s) => s.arrayBuffers))} |`);
  }
  return lines.join('\n');
}

const all = [];
log(`${RUNS} run(s), port ${PORT}${NODE_OPTIONS ? `, server NODE_OPTIONS=${NODE_OPTIONS}` : ''}; machine ${os.cpus().length} CPUs, ${mb(os.totalmem())} MB`);
for (let i = 1; i <= RUNS; i++) {
  for (const kind of ['fresh', 'seeded']) {
    const t0 = Date.now();
    const r = await profileWorld(kind);
    r.run = i;
    r.seconds = Math.round((Date.now() - t0) / 1000);
    all.push(r);
    log(`run ${i} ${kind}: load average before ${r.load}, after ${r.loadAfter}; VmHWM ${mb(r.vmHwm)} MB; ${r.seconds} s${r.serverErrors ? `; server errors: ${r.serverErrors.join(' / ')}` : ''}`);
    if (r.memoryLine) log(`  ${r.memoryLine}`);
    if (r.backupLine) log(`  ${r.backupLine.replace(/^.*\[backup\]/, '[backup]')}`);
  }
}
console.log('\n' + table(all) + '\n');
console.log('| Run | World | load average (1/5/15 min) before | after | VmHWM MB |');
console.log('|---|---|---|---|---|');
for (const r of all) console.log(`| ${r.run} | ${r.kind} | ${r.load} | ${r.loadAfter} | ${mb(r.vmHwm)} |`);
if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify({ at: new Date().toISOString(), nodeOptions: NODE_OPTIONS || null, runs: all }, null, 2));
  log(`wrote ${JSON_OUT}`);
}
