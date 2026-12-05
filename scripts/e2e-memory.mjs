#!/usr/bin/env node
/**
 * Brief MM — know the server's memory; a Gazette that reads the whole week. Against the REAL production build.
 *
 *   npm run build && npm run e2e:memory
 *
 * One production server at a time on $MEMORY_PORT (2726) (scripts/lib/server.mjs): first one without ADMIN_TOKEN,
 * then the world (ADMIN_TOKEN, MEMORY_LIMIT_MB=1024) on a temp data dir seeded BEFORE it starts with 12,000 world
 * events through the persistence API (the built server/dist/persistence), spread over the 7 days before the seed;
 * the last one, a portal awakening by "Late Larch", ten minutes before the seed time.
 *
 * Named checks (exit 0 only if all pass):
 *  1. GET /api/admin/disk has the memory block and its line (machine 1024 MB from MEMORY_LIMIT_MB); without
 *     ADMIN_TOKEN configured 404 like an unknown route, with no / a wrong token 401 with only the error body
 *  2. POST /api/admin/gazette/compile over the seeded week: eventsRecorded 12,000 (the old read stopped at 5,000)
 *     and the event stamped in the week's last hour is cited (front page); GET /api/gazette serves the same issue
 *  3. A clean restart on the same data dir: weekPeak >= the value before the restart
 *  4. A restart with MEMORY_LIMIT_MB=400: the report says backupFitsNow false and GET /api/admin/backup refuses
 *     with the existing 413 "Not enough memory" text; a restart at 1024: backupFitsNow true and the backup is sent
 *  5. Two real browsers (A desktop 1440×900, B Pixel 7 touch) open the Gazette panel: both show the new issue
 *     with the full count (12000 events recorded) and the last-hour article; zero console errors
 * After all: every server's log is free of errors.
 *
 * Env: MEMORY_PORT, MEMORY_VERBOSE=1, MEMORY_SHOTS (screenshots dir; off by default), E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { assert, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');

const PORT = Number(process.env.MEMORY_PORT ?? 2726);
const VERBOSE = !!process.env.MEMORY_VERBOSE;
const SHOTS = process.env.MEMORY_SHOTS ? path.resolve(process.env.MEMORY_SHOTS) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ADMIN = `memory-admin-${randomBytes(12).toString('hex')}`;
const DATA_DIR = tempDir('elsewhere-memory-');
const MB = 1024 * 1024;
const DAY = 86_400_000;
const SEEDED = 12_000;
const log = (...x) => console.log('[memory]', ...x);

// Set (to empty = unset) so an outer environment never changes what this suite tests.
const baseEnv = {
  ADMIN_TOKEN: ADMIN,
  MEMORY_LIMIT_MB: '1024',
  MEMORY_WARN_PCT: '',
  MEMORY_PROFILE: '',
  BACKUP_MAX_MB: '',
  PRUNE_TRIVIA_DAYS: '',
  GAZETTE_INTERVAL_MINUTES: '10080',
};
const serverWith = (extra = {}, dataDir = DATA_DIR, label = 'world') =>
  createServer({ port: PORT, env: { ...baseEnv, ...extra }, dataDir, label, verbose: VERBOSE, logPrefix: `[memory] ${label}: ` });

const results = [];
const pageErrors = [];
const out = resultFile('memory', () => pageErrors);
const allLogs = [];
function record(name, ok, detail = '') {
  results.push({ name, ok });
  out.add(name, ok, detail);
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, `${detail ?? ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`.trim());
  } catch (err) {
    record(name, false, String(err?.message ?? err));
  }
}
async function stopKeep(h) {
  await h.stop();
  allLogs.push(...h.logs().map((l) => `${h.port}: ${l}`));
}

async function req(base, p, { token, method = 'GET', body } = {}) {
  const r = await fetch(base + p, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    /* binary */
  }
  return { status: r.status, headers: r.headers, buf, json };
}
/** One disk report per 10 s per server process: wait out the gap on the same process. */
let lastDisk = { proc: null, at: 0 };
async function disk(h) {
  if (lastDisk.proc === h.proc) {
    const wait = lastDisk.at + 10_500 - Date.now();
    if (wait > 0) await sleep(wait);
  }
  lastDisk = { proc: h.proc, at: Date.now() };
  const r = await req(h.url, '/api/admin/disk', { token: ADMIN });
  assert(r.status === 200, `disk ${r.status} ${r.buf.toString('utf8').slice(0, 200)}`);
  return r.json;
}

/** Seed the world before the server opens it: 12,000 events through the persistence API. */
async function seed() {
  const { createPersistence } = await import(path.join(ROOT, 'server/dist/persistence/index.js'));
  const p = createPersistence({ dataDir: DATA_DIR });
  await p.init();
  const now = Date.now();
  const from = now - 7 * DAY;
  const kinds = ['bell_rung', 'fountain_touched', 'player_returned', 'door_opened', 'sign_read', 'item_picked_up', 'mail_sent', 'piano_played', 'guestbook_signed', 'player_first_visit', 'sat_together', 'secret_found', 'bell_chorus', 'milestone'];
  const places = ['town_square', 'cafe', 'general_store', 'town_hall', 'workshop', 'woods', 'waterfront'];
  const id = (ts, i) => `${ts.toString(36).padStart(9, '0')}${String(i).padStart(6, '0')}`;
  for (let i = 0; i < SEEDED - 1; i++) {
    const ts = from + Math.floor((i * (7 * DAY - 2 * 3_600_000)) / (SEEDED - 1));
    const k = i % 80;
    await p.events.append({
      id: id(ts, i),
      ts,
      kind: kinds[i % kinds.length],
      actors: [{ profileId: `seed${k}`, name: `Seed ${k}` }],
      locationId: places[i % places.length],
      data: { milestone: 'none', firstOnIsland: false, discoveryId: 'none', voices: 2 },
      significance: i % 50 === 0 ? 1 : 0,
    });
  }
  const last = { id: id(now - 10 * 60_000, 999_999), ts: now - 10 * 60_000, kind: 'portal_awakened', actors: [{ profileId: 'late-larch', name: 'Late Larch' }], locationId: 'the_unknown', data: { awakenings: 4, first: false }, significance: 3 };
  await p.events.append(last);
  await p.close();
  return { from, to: now, last };
}

let server = null;
let browser = null;
let week = null;
let issue = null;
const suiteStart = Date.now();
try {
  const t0 = Date.now();
  week = await seed();
  log(`seeded ${SEEDED} events in ${((Date.now() - t0) / 1000).toFixed(1)} s into ${DATA_DIR}`);

  await check('1. the memory block and line on GET /api/admin/disk; 404 without ADMIN_TOKEN configured, 401 with no or a wrong token', async () => {
    const bare = serverWith({ ADMIN_TOKEN: '' }, tempDir('elsewhere-memory-bare-'), 'no-token');
    await bare.start();
    try {
      const unknown = await req(bare.url, '/api/admin/nothing-here');
      for (const token of [undefined, ADMIN]) {
        const r = await req(bare.url, '/api/admin/disk', { token });
        assert(r.status === 404, `no ADMIN_TOKEN: ${r.status}`);
        assert(r.buf.equals(unknown.buf), `no ADMIN_TOKEN: body differs from an unknown route: ${r.buf.toString('utf8').slice(0, 200)}`);
      }
    } finally {
      await stopKeep(bare);
    }
    server = serverWith();
    await server.start();
    for (const token of [undefined, 'wrong-token-0123456789abcdef', `${ADMIN}x`]) {
      const r = await req(server.url, '/api/admin/disk', { token });
      assert(r.status === 401, `token ${token ? 'wrong' : 'missing'}: ${r.status}`);
      assert(JSON.stringify(r.json) === JSON.stringify({ error: { code: 'unauthorized', message: 'Admin token required' } }), `401 body: ${r.buf.toString('utf8').slice(0, 200)}`);
    }
    const d = await disk(server);
    const m = d.memory;
    assert(m && typeof m.line === 'string', `no memory block: ${JSON.stringify(d).slice(0, 300)}`);
    const keys = Object.keys(m).sort().join(',');
    assert(keys === 'arrayBuffers,backupFitsNow,external,heapTotal,heapUsed,line,machineBytes,machineSource,peakSinceBoot,rss,warnPct,weekPeak,weekStart', `memory keys: ${keys}`);
    assert(m.machineBytes === 1024 * MB && m.machineSource === 'MEMORY_LIMIT_MB', `machine ${m.machineBytes} from ${m.machineSource}`);
    assert(m.rss > 0 && m.peakSinceBoot >= m.rss && m.weekPeak >= m.peakSinceBoot && m.warnPct === 80, `numbers ${JSON.stringify(m)}`);
    assert(/^Memory: \d+ MB of 1\.0 GB \(\d+ %\); peak this week \d+ MB \(since Mon \d+ \w{3}, 00:00 UTC\); JavaScript heap \d+ MB, outside the heap \d+ MB \(the Node process only\)\. A backup would (not )?fit now/.test(m.line), `line: ${m.line}`);
    return `"${m.line}"`;
  });

  await check('2. a seeded 12,000-event week compiles whole: eventsRecorded 12,000 and the last-hour event cited', async () => {
    assert(server, 'no server');
    const t = Date.now();
    const r = await req(server.url, '/api/admin/gazette/compile', { token: ADMIN, method: 'POST', body: { periodStart: week.from, periodEnd: week.to } });
    assert(r.status === 200 && r.json?.issue, `compile ${r.status} ${r.buf.toString('utf8').slice(0, 200)}`);
    issue = r.json.issue;
    assert(issue.stats.eventsRecorded === SEEDED, `eventsRecorded ${issue.stats.eventsRecorded}`);
    const cited = issue.articles.find((a) => a.eventIds.includes(week.last.id));
    assert(cited, `the last-hour event ${week.last.id} is cited by no article: ${issue.articles.map((a) => a.templateId).join(', ')}`);
    assert(cited.section === 'front_page' && `${cited.headline} ${cited.body}`.includes('Late Larch'), `cited as ${cited.templateId}/${cited.section}: ${cited.body}`);
    const numbers = issue.articles.find((a) => a.templateId === 'numbers');
    assert(numbers?.body.startsWith(`${SEEDED} events recorded.`), `numbers: ${numbers?.body}`);
    const pub = await req(server.url, '/api/gazette?limit=1');
    const latest = pub.json?.issues?.[0] ?? pub.json?.[0];
    assert(latest?.id === issue.id && latest.stats.eventsRecorded === SEEDED, `public latest ${JSON.stringify(latest)?.slice(0, 200)}`);
    return `issue No. ${issue.issueNumber} in ${Date.now() - t} ms: ${issue.stats.eventsRecorded} events, ${issue.stats.uniqueVisitors} residents, ${issue.articles.length} articles; front page "${cited.headline}"`;
  });

  await check('3. a clean restart on the same data dir keeps this week\'s peak (weekPeak >= before)', async () => {
    assert(server, 'no server');
    const before = (await disk(server)).memory;
    await stopKeep(server);
    server = serverWith();
    await server.start();
    const after = (await disk(server)).memory;
    assert(after.weekStart === before.weekStart, `week changed ${before.weekStart} → ${after.weekStart} (run across Monday 00:00 UTC?)`);
    assert(after.weekPeak >= before.weekPeak, `weekPeak ${after.weekPeak} < ${before.weekPeak} before the restart`);
    return `before: rss ${Math.round(before.rss / MB)} MB, weekPeak ${Math.round(before.weekPeak / MB)} MB; after: rss ${Math.round(after.rss / MB)} MB, since boot ${Math.round(after.peakSinceBoot / MB)} MB, weekPeak ${Math.round(after.weekPeak / MB)} MB`;
  });

  await check('4. MEMORY_LIMIT_MB=400: backupFitsNow false and the backup refused (413); at 1024 it fits and is sent', async () => {
    assert(server, 'no server');
    await stopKeep(server);
    server = serverWith({ MEMORY_LIMIT_MB: '400' });
    await server.start();
    const small = await disk(server);
    assert(small.memory.machineBytes === 400 * MB, `machine ${small.memory.machineBytes}`);
    assert(small.memory.backupFitsNow === false, `backupFitsNow ${small.memory.backupFitsNow} (rss ${Math.round(small.memory.rss / MB)} MB, directory ${Math.round(small.pgliteDir.bytes / MB)} MB)`);
    assert(/A backup would not fit now/.test(small.memory.line), `line: ${small.memory.line}`);
    const refused = await req(server.url, '/api/admin/backup', { token: ADMIN });
    assert(refused.status === 413, `backup at 400 MB: ${refused.status}`);
    assert(/^Not enough memory for a backup right now: the server uses \d+ MB and the backup needs about \d+ MB more \(limit 340 MB\)\. Try again when fewer people are on\.$/.test(refused.json?.error?.message ?? ''), `413 text: ${refused.buf.toString('utf8').slice(0, 300)}`);
    assert(!refused.headers.get('content-disposition'), 'attachment header on a refusal');
    await stopKeep(server);
    server = serverWith();
    await server.start();
    const big = await disk(server);
    assert(big.memory.backupFitsNow === true, `backupFitsNow at 1024: ${big.memory.backupFitsNow} (rss ${Math.round(big.memory.rss / MB)} MB, directory ${Math.round(big.pgliteDir.bytes / MB)} MB)`);
    const ok = await req(server.url, '/api/admin/backup', { token: ADMIN });
    assert(ok.status === 200 && ok.buf[0] === 0x1f && ok.buf[1] === 0x8b, `backup at 1024 MB: ${ok.status}`);
    const tar = gunzipSync(ok.buf);
    return `400 MB: rss ${Math.round(small.memory.rss / MB)} MB + 2 × ${Math.round(small.pgliteDir.bytes / MB)} MB > 340 MB → 413 "${refused.json.error.message}"; 1024 MB: backup ${(ok.buf.length / MB).toFixed(1)} MB (tar ${(tar.length / MB).toFixed(1)} MB)`;
  });

  await check('5. desktop and Pixel 7 open the Gazette: the new issue with the full count; zero console errors', async () => {
    assert(server && issue, 'no server or issue');
    browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, suite: 'memory' });
    const LOW_GFX = `try { localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
    const ready = (s) => s?.connection === 'connected' && s.local?.ready && (s.frame?.window ?? s.frame?.n ?? 0) > 0;
    const pages = [];
    for (const [label, opts] of [
      ['A(desktop)', { viewport: { width: 1440, height: 900 } }],
      ['B(phone)', { ...devices['Pixel 7'] }],
    ]) {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(LOW_GFX);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
      });
      await page.goto(`${server.url}/?autojoin=1`);
      pages.push({ label, page, touch: label.startsWith('B') });
    }
    const seen = [];
    for (const { label, page, touch } of pages) {
      await waitSnap(page, ready, `${label} ready`);
      if (touch) await page.tap('[data-testid=nav-gazette]');
      else await page.click('[data-testid=nav-gazette]');
      await page.waitForSelector('[data-testid=gazette-issue]', { timeout: 15_000 });
      const text = await page.textContent('[data-testid=gazette-issue]');
      assert(text.includes(`No. ${issue.issueNumber}`), `${label}: not issue No. ${issue.issueNumber}: ${text.slice(0, 200)}`);
      assert(text.includes(`${SEEDED} events recorded`), `${label}: no "${SEEDED} events recorded" in the panel: ${text.slice(0, 400)}`);
      assert(text.includes('Late Larch'), `${label}: the last-hour article is missing`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `gazette-${touch ? 'phone' : 'desktop'}.png`) });
      seen.push(`${label} No. ${issue.issueNumber}`);
      assert((await snap(page))?.connection === 'connected', `${label} disconnected`);
    }
    await sleep(1000);
    assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `${seen.join('; ')}: "${SEEDED} events recorded" and the front page on both; 0 console errors`;
  });
} catch (err) {
  record('script', false, String(err?.stack ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  if (server) await stopKeep(server).catch(() => undefined);
}

const errors = allLogs.filter((l) => /\berror\b|unhandled|exception/i.test(l));
record('server logs free of errors', errors.length === 0, errors.length ? errors.slice(0, 5).join(' | ') : `${allLogs.length} lines`);
const failed = results.filter((r) => !r.ok).length;
log(`${results.length - failed}/${results.length} checks passed (${((Date.now() - suiteStart) / 1000).toFixed(0)} s)`);
process.exit(failed ? 1 : 0);
