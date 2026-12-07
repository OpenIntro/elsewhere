import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GazetteIssue, WorldEvent, WorldEventKind } from '@elsewhere/shared';
import { GAZETTE_KINDS, buildArticles, createGazette } from '../src/gazette/index.js';
import { createMemory } from '../src/memory/index.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';

const clock = () => ({ epochMs: 0, dayLengthMs: 48 * 60_000 });

describe('gazette', { timeout: 60_000 }, () => {
  it('compiles only from real recorded events in the period; quiet periods are honest; empty → no issue', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const m = createMemory(p);
    let now = 10_000_000;
    const g = createGazette(p, { intervalMs: 3_600_000, clock, now: () => now });

    expect(await g.compileIssue(0, now)).toBeNull();

    const before = await m.record({ kind: 'portal_awakened', actors: [{ profileId: 'x', name: 'Outsider' }], significance: 3, ts: 500, data: { awakenings: 1, first: true } });
    const f = await m.record({ kind: 'fountain_transformed', actors: [{ profileId: 'a', name: 'Alice' }, { profileId: 'b', name: 'Bob' }], locationId: 'town_square', significance: 3, ts: 2000, data: { stage: 1, contributions: 5, distinct: 3 } });
    const pa = await m.record({ kind: 'portal_awakened', actors: [{ profileId: 'a', name: 'Alice' }, { profileId: 'c', name: 'Cara' }], locationId: 'the_unknown', significance: 3, ts: 3000, data: { awakenings: 2, first: false } });
    const bell = await m.record({ kind: 'bell_rung', actors: [{ profileId: 'c', name: 'Cara' }], locationId: 'town_hall', significance: 0, ts: 3500 });
    const nv = await m.record({ kind: 'player_first_visit', actors: [{ profileId: 'd', name: 'Dan' }], significance: 1, ts: 3600 });

    const issue = (await g.compileIssue(1000, 5000))!;
    expect(issue.issueNumber).toBe(1);
    expect(issue.stats).toMatchObject({ eventsRecorded: 4, uniqueVisitors: 4, secretsFound: 0 });
    const real = new Set([f.id, pa.id, bell.id, nv.id]);
    for (const a of issue.articles) {
      for (const id of a.eventIds) expect(real.has(id)).toBe(true);
      expect(a.headline + a.body).not.toMatch(/[{}]/);
    }
    const text = JSON.stringify(issue);
    expect(text).not.toContain(before.id);
    expect(text).not.toContain('Outsider');
    expect(issue.articles[0]!.section).toBe('front_page');
    expect(issue.articles.find((a) => a.templateId === 'fountain_transformed')!.body).toMatch(/Alice and Bob/);
    expect(issue.articles.find((a) => a.templateId === 'portal_awakened')!.body).toMatch(/Alice and Cara/);
    expect(issue.articles.find((a) => a.templateId === 'newcomers')!.body).toMatch(/Dan/);
    expect((await g.list(5)).map((i) => i.id)).toEqual([issue.id]);
    expect((await g.get(issue.id))?.title).toBe(issue.title);

    // Quiet period: only trivia → one short honest article, no stats puffery.
    const t1 = await m.record({ kind: 'mail_sent', actors: [{ profileId: 'a', name: 'Alice' }], significance: 0, ts: 6000 });
    const quiet = (await g.compileIssue(5000, 7000))!;
    expect(quiet.articles).toHaveLength(1);
    expect(quiet.articles[0]).toMatchObject({ templateId: 'quiet', eventIds: [t1.id] });
    expect(quiet.issueNumber).toBe(2);

    // compileDue continues from the persisted cursor and yields nothing for an empty stretch.
    now = 8000;
    expect(await g.compileDue()).toBeNull();
    await p.close();
  });

  it('young world: the first issue appears soon after a few significant real events (not after a full interval), only once', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const m = createMemory(p);
    const g = createGazette(p, { intervalMs: 6 * 3_600_000, clock, memory: m, earlyEvents: 3, earlyDelayMs: 20 });
    g.start();
    const wait = () => new Promise((r) => setTimeout(r, 150));
    await m.record({ kind: 'player_first_visit', actors: [{ profileId: 'a', name: 'Alice' }], significance: 1 });
    await m.record({ kind: 'bell_rung', actors: [{ profileId: 'a', name: 'Alice' }], significance: 0 });
    await m.record({ kind: 'player_first_visit', actors: [{ profileId: 'b', name: 'Bob' }], significance: 1 });
    await wait();
    expect(await g.list(5)).toEqual([]); // 2 significant events: not yet
    const f = await m.record({ kind: 'fountain_transformed', actors: [{ profileId: 'a', name: 'Alice' }, { profileId: 'b', name: 'Bob' }], significance: 3, data: { stage: 1, contributions: 2, distinct: 2 } });
    await wait();
    const issues = await g.list(5);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.stats.eventsRecorded).toBe(4);
    expect(issues[0]!.articles.some((a) => a.eventIds.includes(f.id))).toBe(true);
    // After the first issue the normal cadence applies: no more early issues.
    for (let i = 0; i < 4; i++) await m.record({ kind: 'player_first_visit', actors: [{ profileId: `x${i}`, name: `X${i}` }], significance: 1 });
    await wait();
    expect(await g.list(5)).toHaveLength(1);
    g.stop();
    await p.close();
  });

  // Brief SD: the first flower of a kind in a season — counts only, never a name.
  it('garden_bloom renders the kind, the season and the count of waterers, and no name', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const m = createMemory(p);
    const g = createGazette(p, { intervalMs: 3_600_000, clock, now: () => 10_000 });
    // Even if an actor were ever recorded by mistake, the template has no slot for a name.
    const e = await m.record({ kind: 'garden_bloom', actors: [{ profileId: 'a', name: 'Alice' }], locationId: 'residential', objectId: 'garden_plot_1', significance: 1, ts: 2000, data: { kind: 'tulip', waterers: 3, season: 'spring' } });
    const issue = (await g.compileIssue(1000, 5000))!;
    const a = issue.articles.find((x) => x.templateId === 'garden_bloom')!;
    expect(a.eventIds).toEqual([e.id]);
    expect(a.headline + a.body).not.toMatch(/[{}]/);
    expect(a.body).toMatch(/tulip/);
    expect(a.body).toMatch(/spring/);
    expect(a.body).toMatch(/\b3 residents\b/);
    expect(a.headline + a.body).not.toContain('Alice');
    await p.close();
  });
});

// ---------------------------------------------------------------------------
// Brief MM: the Gazette reads the whole period, page by page.
// ---------------------------------------------------------------------------

const ALL_KINDS: WorldEventKind[] = [
  'player_first_visit', 'player_returned', 'bell_rung', 'bell_chorus', 'fountain_touched', 'fountain_transformed', 'portal_rune_touched',
  'portal_awakened', 'portal_slept', 'secret_found', 'item_picked_up', 'item_dropped', 'light_toggled', 'door_opened', 'sign_read', 'mail_sent',
  'gathering', 'dance_party', 'sat_together', 'milestone', 'first_build', 'structure_roofed', 'building_named', 'home_made', 'piano_played',
  'notice_pinned', 'poll_closed', 'project_stage', 'project_completed', 'hearth_lit', 'guestbook_signed', 'nets_mended', 'gathering_held',
];
const PLACES = ['town_square', 'cafe', 'general_store', 'town_hall', 'workshop', 'woods', 'waterfront', undefined] as const;
const MILESTONES = ['midnight_bell', 'residents', 'place_visits', 'night_wanders', 'build_pieces', 'other'];

/** Deterministic pseudo-random events (every kind, actors, places, data the templates read). */
function makeEvents(n: number, fromTs: number, spanMs: number, seed: number, opts: { kinds?: readonly WorldEventKind[]; significance?: (k: WorldEventKind, r: number) => 0 | 1 | 2 | 3 } = {}): WorldEvent[] {
  let x = seed >>> 0 || 1;
  const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const kinds = opts.kinds ?? ALL_KINDS;
  const out: WorldEvent[] = [];
  for (let i = 0; i < n; i++) {
    const kind = kinds[Math.floor(rnd() * kinds.length)]!;
    const ts = fromTs + Math.floor((i * spanMs) / n);
    const actors = Array.from({ length: Math.floor(rnd() * 3) + (rnd() < 0.1 ? 0 : 1) }, () => {
      const k = Math.floor(rnd() * 60);
      return { profileId: `p${k}`, name: `Name${k}` };
    });
    const r = rnd();
    const significance = opts.significance ? opts.significance(kind, r) : ((r < 0.8 ? 0 : r < 0.93 ? 1 : r < 0.98 ? 2 : 3) as 0 | 1 | 2 | 3);
    const place = PLACES[Math.floor(rnd() * PLACES.length)];
    const data: Record<string, string | number | boolean> = {
      first: rnd() < 0.3,
      firstOnIsland: rnd() < 0.3,
      discoveryId: 'nothing',
      milestone: MILESTONES[Math.floor(rnd() * MILESTONES.length)]!,
      contributions: Math.floor(rnd() * 50),
      count: Math.floor(rnd() * 9),
      itemId: 'shell',
      name: `Thing ${i % 7}`,
      place: rnd() < 0.5 ? 'home' : 'town',
    };
    out.push({ id: `ev${String(ts).padStart(13, '0')}${String(i).padStart(6, '0')}`, ts, kind, actors, ...(place ? { locationId: place } : {}), data, significance } as WorldEvent);
  }
  return out;
}

async function insertEvents(p: PersistenceService, events: readonly WorldEvent[]) {
  for (let i = 0; i < events.length; i += 200) {
    const chunk = events.slice(i, i + 200);
    const params: unknown[] = [];
    const rows = chunk.map((e) => {
      params.push(e.id, e.ts, e.kind, JSON.stringify(e.actors), e.locationId ?? null, null, e.data ? JSON.stringify(e.data) : null, e.significance);
      const b = params.length - 8;
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8})`;
    });
    await p.sql.write(`INSERT INTO world_events (id, ts, kind, actors, location_id, object_id, data, significance) VALUES ${rows.join(',')}`, params);
  }
}

/** The compile as it was before Brief MM: one range() read (5,000 cap), every event passed to buildArticles. */
async function oldCompile(p: PersistenceService, from: number, to: number) {
  const events = await p.events.range(from, to);
  return {
    articles: buildArticles(events, clock(), { bellRings: 0 }),
    stats: {
      uniqueVisitors: new Set(events.flatMap((e) => e.actors.map((a) => a.profileId))).size,
      eventsRecorded: events.length,
      bellRings: 0,
      secretsFound: events.filter((e) => e.kind === 'secret_found').length,
    },
  };
}

describe('gazette reads the whole week (Brief MM)', { timeout: 120_000 }, () => {
  it('GAZETTE_KINDS is exactly the set of kinds buildArticles reads with byKind', () => {
    const src = buildArticles.toString();
    const read = new Set([...src.matchAll(/byKind\(\s*["'`](\w+)["'`]\s*\)/g)].map((m) => m[1]));
    expect(read.size).toBeGreaterThan(20);
    expect(new Set(GAZETTE_KINDS)).toEqual(read);
    // Every kind it does not read exists (a typo would never match an event).
    for (const k of ALL_KINDS.filter((k) => !read.has(k))) expect(ALL_KINDS).toContain(k);
  });

  it('weeks of at most 5,000 events: identical articles and stats compiled both ways (3,000 mixed; quiet; only unread kinds significant; 1,000; 5,000)', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const g = createGazette(p, { intervalMs: 3_600_000, clock, now: () => 1e12 });
    const unread = ALL_KINDS.filter((k) => !(GAZETTE_KINDS as readonly string[]).includes(k));
    const weeks: { name: string; from: number; events: WorldEvent[] }[] = [];
    const add = (name: string, n: number, seed: number, opts?: Parameters<typeof makeEvents>[4]) => {
      const from = 1e9 * (weeks.length + 1);
      weeks.push({ name, from, events: makeEvents(n, from, 7 * 86_400_000, seed, opts) });
    };
    add('3,000 mixed', 3000, 11);
    add('3,000 quiet', 3000, 12, { significance: () => 0 });
    add('significant only in unread kinds', 1500, 13, { significance: (k, r) => (unread.includes(k) && r < 0.2 ? 2 : 0) });
    add('exactly one page', 1000, 14);
    add('1,001', 1001, 15);
    add('5,000 mixed', 5000, 16);
    add('a few', 7, 17);
    for (const w of weeks) await insertEvents(p, w.events);
    for (const w of weeks) {
      const to = w.from + 7 * 86_400_000;
      const before = await oldCompile(p, w.from, to);
      const issue = (await g.compileIssue(w.from, to))!;
      expect(issue, w.name).not.toBeNull();
      expect(issue.stats, w.name).toEqual(before.stats);
      expect(issue.articles, w.name).toEqual(before.articles);
      expect(issue.stats.eventsRecorded, w.name).toBe(w.events.length);
    }
    // The quiet week really was quiet, the unread-kinds week really was not.
    expect((await g.list(50)).find((i) => i.stats.eventsRecorded === 3000 && i.articles.length === 1)?.articles[0]?.templateId).toBe('quiet');
    await p.close();
  });

  it('a 12,000-event week: every event counted, the week\'s last-hour event cited, read in pages of 1,000', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const from = 5e11;
    const week = 7 * 86_400_000;
    // Every kind but the portal's awakening (the heaviest article), which happens once, in the week's last hour.
    const events = makeEvents(11_999, from, week - 3_600_000, 21, { kinds: ALL_KINDS.filter((k) => k !== 'portal_awakened') });
    const last: WorldEvent = { id: `ev${String(from + week - 60_000).padStart(13, '0')}999999`, ts: from + week - 60_000, kind: 'portal_awakened', actors: [{ profileId: 'late', name: 'Late Larch' }], data: { awakenings: 3, first: false }, significance: 3 };
    await insertEvents(p, [...events, last]);
    const pageSizes: number[] = [];
    const rangePage = p.events.rangePage.bind(p.events);
    p.events.rangePage = async (a, b, after, limit) => {
      const page = await rangePage(a, b, after, limit);
      pageSizes.push(page.length);
      return page;
    };
    const range = vi.spyOn(p.events, 'range');
    const g = createGazette(p, { intervalMs: 3_600_000, clock, now: () => from + week });
    // Peak heap growth during the compile (reported, not asserted: the machine is shared).
    global.gc?.();
    const heap0 = process.memoryUsage().heapUsed;
    let peak = heap0;
    const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 5);
    const issue = (await g.compileIssue(from, from + week))!;
    clearInterval(sampler);
    peak = Math.max(peak, process.memoryUsage().heapUsed);
    console.log(`[gazette] 12,000-event week compiled: peak heap growth ${((peak - heap0) / 2 ** 20).toFixed(1)} MB, pages ${pageSizes.join(',')}`);
    expect(range).not.toHaveBeenCalled();
    expect(pageSizes).toEqual([...Array(12).fill(1000), 0]);
    expect(issue.stats.eventsRecorded).toBe(12_000);
    expect(issue.stats.uniqueVisitors).toBe(new Set([...events, last].flatMap((e) => e.actors.map((a) => a.profileId))).size);
    const cited = issue.articles.find((a) => a.eventIds.includes(last.id));
    expect(cited?.templateId).toBe('portal_awakened');
    expect(cited?.section).toBe('front_page');
    expect(cited?.headline + ' ' + cited?.body).toContain('Late Larch');
    expect(issue.articles.find((a) => a.templateId === 'numbers')?.body).toMatch(/^12000 events recorded\./);
    // The old single read stopped at 5,000 and never saw it.
    expect((await p.events.range(from, from + week)).some((e) => e.id === last.id)).toBe(false);
    await p.close();
  });

  it('rangePage: empty window, exactly 1,000, ties at both window edges, afterId past the end', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    expect(await p.events.rangePage(0, 1e15, null, 1000)).toEqual([]);
    const evs = Array.from({ length: 1000 }, (_, i) => ({ id: `r${String(i).padStart(5, '0')}`, ts: 1000 + (i % 10), kind: 'bell_rung', actors: [], significance: 0 }) as WorldEvent);
    // Ties at the edges: ts 999 (before), 1000 (from: in), 1009 (in), 1010 (to: out).
    const edges = [
      { id: 'r_before', ts: 999, kind: 'bell_rung', actors: [], significance: 0 },
      { id: 'r_to', ts: 1010, kind: 'bell_rung', actors: [], significance: 0 },
    ] as WorldEvent[];
    await insertEvents(p, [...evs, ...edges]);
    const first = await p.events.rangePage(1000, 1010, null, 1000);
    expect(first).toHaveLength(1000);
    expect(first.map((e) => e.id)).toEqual(evs.map((e) => e.id));
    expect(await p.events.rangePage(1000, 1010, first[999]!.id, 1000)).toEqual([]);
    expect(await p.events.rangePage(1000, 1010, 'zzz', 1000)).toEqual([]);
    expect((await p.events.rangePage(999, 1011, null, 2000)).map((e) => e.id)).toEqual(['r_before', ...evs.map((e) => e.id), 'r_to'].sort());
    expect((await p.events.rangePage(1000, 1001, null, 1000)).map((e) => e.ts)).toEqual(Array(100).fill(1000));
    const page2 = await p.events.rangePage(1000, 1010, 'r00499', 300);
    expect(page2.map((e) => e.id)).toEqual(evs.slice(500, 800).map((e) => e.id));
    // Same rows and order as range() wherever range() is not capped.
    expect(await p.events.rangePage(999, 1011, null, 5000)).toEqual(await p.events.range(999, 1011));
    await p.close();
  });

  it('young world: the early check counts significant events across pages (1,500 trivia first)', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const m = createMemory(p);
    const t = Date.now();
    await insertEvents(p, makeEvents(1500, t - 3_600_000, 1_000_000, 31, { significance: () => 0 }));
    const g = createGazette(p, { intervalMs: 6 * 3_600_000, clock, memory: m, earlyEvents: 2, earlyDelayMs: 20 });
    g.start();
    await m.record({ kind: 'player_first_visit', actors: [{ profileId: 'a', name: 'Alice' }], significance: 1 });
    await new Promise((r) => setTimeout(r, 150));
    expect(await g.list(5)).toEqual([]);
    await m.record({ kind: 'player_first_visit', actors: [{ profileId: 'b', name: 'Bob' }], significance: 1 });
    for (let i = 0; i < 40 && !(await g.list(5)).length; i++) await new Promise((r) => setTimeout(r, 50));
    const issues = await g.list(5);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.stats.eventsRecorded).toBe(1502);
    g.stop();
    await p.close();
  });
});

// ---------------------------------------------------------------------------
// Cycle 12 (Brief AL): one issue per explicit period (the admin compile handler and findIssueForPeriod)
// ---------------------------------------------------------------------------

describe('findIssueForPeriod', { timeout: 60_000 }, () => {
  it('finds only the issue of exactly that period, among the latest 50; read only (cursor untouched)', async () => {
    const p = createPersistence({ dataDir: 'memory://' });
    await p.init();
    const m = createMemory(p);
    const g = createGazette(p, { intervalMs: 3_600_000, clock, now: () => 1e9 });
    await m.record({ kind: 'bell_rung', actors: [{ profileId: 'a', name: 'Alice' }], locationId: 'town_hall', significance: 0, ts: 2000 });
    expect(await g.findIssueForPeriod(1000, 5000)).toBeNull();
    const issue = (await g.compileIssue(1000, 5000))!;
    await p.worldState.setKv('gazette:cursor', 123);
    expect((await g.findIssueForPeriod(1000, 5000))?.id).toBe(issue.id);
    expect(await g.findIssueForPeriod(1000, 5001)).toBeNull();
    expect(await g.findIssueForPeriod(999, 5000)).toBeNull();
    expect(await p.worldState.getKv('gazette:cursor')).toBe(123);
    await p.close();
  });
});

describe('POST /api/admin/gazette/compile with an explicit period (real server)', { timeout: 60_000 }, () => {
  const ADMIN = 'gazette-admin-token-0123456789';
  const prevToken = process.env.ADMIN_TOKEN;
  let base = '';
  let svc: { memory: ReturnType<typeof createMemory>; persistence: PersistenceService; gazette: { stop(): void; compileDue: () => Promise<unknown> } } | null = null;
  let stop: () => Promise<void> = async () => {};

  beforeAll(async () => {
    process.env.ADMIN_TOKEN = ADMIN;
    const { defineRoom, defineServer } = await import('@colyseus/core');
    const { WebSocketTransport } = await import('@colyseus/ws-transport');
    const { createApiRouter } = await import('../src/http/api.js');
    const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
    const { initServices } = await import('../src/services.js');
    const { ROOM_NAME } = await import('@elsewhere/shared');
    const s = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    svc = s as unknown as typeof svc;
    const transport = new WebSocketTransport();
    const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(WorldRoom) }, transport, greet: false, gracefullyShutdown: false, express: (app) => app.use(createApiRouter()) });
    await server.listen(0);
    base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
    stop = async () => {
      await server.gracefullyShutdown(false);
      s.gazette.stop();
      await s.persistence.close();
    };
  }, 60_000);
  afterAll(async () => {
    await stop();
    if (prevToken === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevToken;
  }, 60_000);

  const compile = async (body: unknown) => {
    const res = await fetch(`${base}/api/admin/gazette/compile`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN}` }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { issue: GazetteIssue | null; existing?: true } };
  };
  const listed = async () => ((await (await fetch(`${base}/api/gazette?limit=50`)).json()) as { issues: GazetteIssue[] }).issues;

  it('6. three compiles of one period → one issue (the 2nd and 3rd existing: true); two at once → one; replace: true → a new issue; the due path unchanged', async () => {
    const t = Date.now();
    const from = t - 3_600_000;
    for (let i = 0; i < 3; i++) await svc!.memory.record({ kind: 'bell_rung', actors: [{ profileId: `p${i}`, name: `Ringer ${i}` }], locationId: 'town_hall', significance: 0, ts: from + 60_000 * (i + 1) });
    const period = { periodStart: from, periodEnd: t };
    const cursorBefore = await svc!.persistence.worldState.getKv<number>('gazette:cursor');
    const a = await compile(period);
    expect(a.status).toBe(200);
    expect(a.body.existing).toBeUndefined();
    expect(a.body.issue?.periodStart).toBe(from);
    const cursorAfterFirst = await svc!.persistence.worldState.getKv<number>('gazette:cursor');
    expect(cursorAfterFirst).toBe(t);
    expect(cursorAfterFirst).not.toBe(cursorBefore);
    await svc!.persistence.worldState.setKv('gazette:cursor', t - 5);
    const b = await compile(period);
    const c = await compile(period);
    for (const r of [b, c]) {
      expect(r.status).toBe(200);
      expect(r.body.existing).toBe(true);
      expect(r.body.issue?.id).toBe(a.body.issue?.id);
    }
    // The cursor is untouched by an existing answer.
    expect(await svc!.persistence.worldState.getKv<number>('gazette:cursor')).toBe(t - 5);
    expect((await listed()).filter((i) => i.periodStart === from && i.periodEnd === t)).toHaveLength(1);
    // Two at once of a new period: one issue.
    const other = { periodStart: from - 1, periodEnd: t };
    const [x, y] = await Promise.all([compile(other), compile(other)]);
    expect([x.body.existing ?? false, y.body.existing ?? false].sort()).toEqual([false, true]);
    expect(x.body.issue?.id).toBe(y.body.issue?.id);
    expect((await listed()).filter((i) => i.periodStart === from - 1)).toHaveLength(1);
    // replace: true compiles as before: a new issue for the same period.
    const r = await compile({ ...period, replace: true });
    expect(r.body.existing).toBeUndefined();
    expect(r.body.issue?.id).not.toBe(a.body.issue?.id);
    expect((await listed()).filter((i) => i.periodStart === from && i.periodEnd === t)).toHaveLength(2);
    // No period: the scheduler's path (compileDue) as today: nothing new since the cursor → null, no `existing`.
    await svc!.persistence.worldState.setKv('gazette:cursor', Date.now() + 1000);
    const due = await compile({});
    expect(due.status).toBe(200);
    expect(due.body).toEqual({ issue: null });
  });
});
