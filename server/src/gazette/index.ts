/**
 * The Elsewhere Gazette: every gazette interval (CONFIG.gazette.issueIntervalMs,
 * env GAZETTE_INTERVAL_MINUTES) an issue is compiled from the REAL World
 * Memory events of the period via templates.ts. Every article lists the
 * eventIds it was generated from. Nothing is invented: no events → no issue;
 * only trivia → a short "quiet stretch" issue.
 *
 * The compile cursor (end of the last compiled period) is persisted, so after
 * a restart the next issue picks up exactly where the last one ended.
 *
 * Brief MM: an issue reads the WHOLE period, in pages of GAZETTE_PAGE events (rangePage, id order), folding the
 * counts on the way; only the events of the kinds buildArticles reads (GAZETTE_KINDS) are kept for it. For a
 * period of at most 5,000 events the issue is exactly what the old single read (range(), 5,000 cap) produced.
 */
import { randomBytes } from 'node:crypto';
import {
  CONFIG,
  DISCOVERIES,
  ITEMS,
  LOCATIONS,
  worldTimeAt,
  type ClockParams,
  type DiscoveryId,
  type GazetteArticle,
  type GazetteIssue,
  type ItemId,
  type WorldEvent,
  type WorldEventKind,
} from '@elsewhere/shared';
import type { MemoryService } from '../memory/index.js';
import type { PersistenceService } from '../persistence/index.js';
import { TEMPLATES, joinNames, pick, render, type TemplateId } from './templates.js';

export interface GazetteService {
  list(limit: number, before?: string): Promise<GazetteIssue[]>;
  get(id: string): Promise<GazetteIssue | null>;
  /** Compile (and persist) an issue covering [periodStart, periodEnd). Returns null if nothing happened. */
  compileIssue(periodStart: number, periodEnd: number): Promise<GazetteIssue | null>;
  /** Compile from the persisted cursor up to now (what the schedule does). */
  compileDue(): Promise<GazetteIssue | null>;
  /**
   * Cycle 12 (Brief AL): the issue already compiled for exactly [periodStart, periodEnd), else null. Scans the latest
   * FIND_ISSUE_SCAN issues (newest first). Read only.
   */
  findIssueForPeriod(periodStart: number, periodEnd: number): Promise<GazetteIssue | null>;
  /** Begin the periodic compile schedule. */
  start(): void;
  stop(): void;
}

export interface GazetteOptions {
  intervalMs: number;
  clock: () => ClockParams;
  now?: () => number;
  /** Young-world first issue: compile `earlyDelayMs` after `earlyEvents` significant events (needs `memory`). */
  memory?: MemoryService;
  earlyEvents?: number;
  earlyDelayMs?: number;
}

const CURSOR_KEY = 'gazette:cursor';
/** Cycle 12 (Brief AL): how many of the latest issues findIssueForPeriod scans. */
export const FIND_ISSUE_SCAN = 50;
const BELL_SNAPSHOT_KEY = 'gazette:bellRings';
const placeName = (id?: string) => (id ? (LOCATIONS.find((l) => l.id === id)?.name ?? id) : 'the island');

const SECTION_ORDER: Record<GazetteArticle['section'], number> = { front_page: 0, mysteries: 1, town_news: 2, comings_and_goings: 3, small_moments: 4, by_the_numbers: 5 };

interface Draft {
  template: TemplateId;
  events: WorldEvent[];
  vars: Record<string, string | number>;
  weight: number;
  locationId?: WorldEvent['locationId'];
}

/**
 * Brief MM: every kind buildArticles reads with byKind (unit-tested against its source). compileIssue keeps only
 * these events for it; the counts it reports (events, residents, places, significance) are folded over every event.
 */
export const GAZETTE_KINDS = [
  'portal_awakened',
  'fountain_transformed',
  'bell_chorus',
  'secret_found',
  'milestone',
  'structure_roofed',
  'building_named',
  'home_made',
  'first_build',
  'project_completed',
  'project_stage',
  'poll_closed',
  'nets_mended',
  'notice_pinned',
  'guestbook_signed',
  'piano_played',
  'hearth_lit',
  'gathering',
  'gathering_held',
  'dance_party',
  'player_first_visit',
  'player_returned',
  'fountain_touched',
  'bell_rung',
  'sat_together',
  'mail_sent',
  'item_picked_up',
  'garden_bloom', // Brief SD
] as const satisfies readonly WorldEventKind[];
const GAZETTE_KIND_SET: ReadonlySet<string> = new Set(GAZETTE_KINDS);

/** Brief MM: events read per page when an issue folds its period. */
export const GAZETTE_PAGE = 1000;

/** Pure: build articles from events (exported for tests). */
export function buildArticles(events: readonly WorldEvent[], clock: ClockParams, extras: { bellRings?: number } = {}): GazetteArticle[] {
  const when = (ts: number) => {
    const t = worldTimeAt(ts, clock);
    const phase = { morning: 'one morning', midday: 'around midday', golden_hour: 'in the golden hour', dusk: 'at dusk', night: 'in the night' }[t.phase];
    return `${phase} of world-day ${t.day}`;
  };
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const namesOf = (evs: readonly WorldEvent[]) => joinNames(evs.flatMap((e) => e.actors.map((a) => a.name)));
  const drafts: Draft[] = [];
  const byKind = (k: WorldEvent['kind']) => events.filter((e) => e.kind === k);
  const one = (template: TemplateId, e: WorldEvent, vars: Record<string, string | number>, weight: number) =>
    drafts.push({ template, events: [e], vars: { time: when(e.ts), Time: cap(when(e.ts)), names: namesOf([e]), name: e.actors[0]?.name ?? 'someone', place: placeName(e.locationId), ...vars }, weight, ...(e.locationId ? { locationId: e.locationId } : {}) });
  const many = (template: TemplateId, evs: WorldEvent[], vars: Record<string, string | number>, weight: number) => {
    if (evs.length) drafts.push({ template, events: evs, vars: { names: namesOf(evs), count: evs.length, ...vars }, weight });
  };

  for (const e of byKind('portal_awakened')) {
    one(e.data?.first === true ? 'portal_awakened_first' : 'portal_awakened', e, { awakenings: Number(e.data?.awakenings ?? 1) }, 100);
  }
  for (const e of byKind('fountain_transformed')) {
    one('fountain_transformed', e, { stage: Number(e.data?.stage ?? 0), count: Number(e.data?.contributions ?? 0), n: Number(e.data?.distinct ?? e.actors.length) }, 90);
  }
  for (const e of byKind('bell_chorus')) one('bell_chorus', e, { voices: Number(e.data?.voices ?? e.actors.length) }, 60);
  const secrets = byKind('secret_found');
  for (const e of secrets.filter((s) => s.data?.firstOnIsland === true)) {
    one('secret_first', e, { discovery: DISCOVERIES[String(e.data?.discoveryId) as DiscoveryId]?.name ?? 'something' }, 55);
  }
  many('secrets_more', secrets.filter((s) => s.data?.firstOnIsland !== true), {}, 20);
  for (const e of byKind('milestone')) {
    const m = String(e.data?.milestone ?? '');
    if (m === 'midnight_bell') one('midnight_bell', e, { n: Number(e.data?.worldDay ?? 0) }, 50);
    else if (m === 'residents') one('residents', e, { count: Number(e.data?.contributions ?? 0) }, 45);
    else if (m === 'place_visits') one('place_visits', e, { count: Number(e.data?.contributions ?? 0) }, 30);
    else if (m === 'night_wanders') one('night_wanders', e, { count: Number(e.data?.contributions ?? 0) }, 30);
    else if (m === 'build_pieces') one('build_pieces', e, { count: Number(e.data?.contributions ?? 0) }, 32);
  }
  for (const e of byKind('structure_roofed')) one('structure_roofed', e, { count: Number(e.data?.walls ?? 0) }, 52);
  for (const e of byKind('building_named')) one('building_named', e, { title: String(e.data?.name ?? 'a house') }, 50);
  for (const e of byKind('home_made')) one('home_made', e, { title: String(e.data?.name || 'the house they built') }, 46);
  many('first_build', byKind('first_build'), {}, 22);
  // Building activities (all real players' actions; keepers never appear as actors).
  const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
  for (const e of byKind('project_completed')) one('project_completed', e, { project: lower(String(e.data?.name ?? 'a town project')), outcome: String(e.data?.outcome ?? 'Something new stands outside'), n: e.actors.length }, 95);
  for (const e of byKind('project_stage')) one('project_stage', e, { project: lower(String(e.data?.name ?? 'the town project')), stage: Number(e.data?.stage ?? 0), stages: Number(e.data?.stages ?? 0), stageName: String(e.data?.stageName ?? 'Progress') }, 38);
  for (const e of byKind('poll_closed')) one('poll_closed', e, { question: String(e.data?.question ?? ''), result: String(e.data?.result ?? ''), tallies: String(e.data?.tallies ?? ''), count: Number(e.data?.votes ?? e.actors.length) }, 48);
  for (const e of byKind('nets_mended')) one('nets_mended', e, { count: Number(e.data?.nets ?? 1) }, 28);
  many('notices', byKind('notice_pinned'), {}, 11);
  many('guestbooks', byKind('guestbook_signed'), {}, 9);
  many('piano', byKind('piano_played'), {}, 8);
  many('hearths', byKind('hearth_lit'), {}, 5);
  for (const e of byKind('gathering')) one('gathering', e, { count: Number(e.data?.count ?? e.actors.length) }, 40);
  for (const e of byKind('gathering_held')) { const at = e.data?.place === 'home' ? (e.locationId ? `a home near ${placeName(e.locationId).replace(/^The /, 'the ')}` : 'a home on the island') : placeName(e.locationId).replace(/^The /, 'the '); one('gathering_held', e, { count: Number(e.data?.count ?? 0), place: at, Place: at.charAt(0).toUpperCase() + at.slice(1), names: '' }, 42); } // Brief GA: place + count only
  for (const e of byKind('garden_bloom')) { const kind = String(e.data?.kind ?? 'flower'); const season = String(e.data?.season ?? 'the year'); one('garden_bloom', e, { kind, Kind: cap(kind), season, Season: cap(season), count: Number(e.data?.waterers ?? 0), names: '', name: '' }, 41); } // Brief SD: kind + count only (no actors)
  for (const e of byKind('dance_party')) one('dance_party', e, { count: Number(e.data?.count ?? e.actors.length) }, 35);
  many('newcomers', byKind('player_first_visit'), {}, 25);
  many('returning', byKind('player_returned'), {}, 8);
  many('fountain_touches', byKind('fountain_touched'), {}, 12);
  many('bell_rung', byKind('bell_rung'), {}, 10);
  const benches = byKind('sat_together');
  if (benches[0]) one('sat_together', benches[benches.length - 1]!, {}, 9);
  many('mail_sent', byKind('mail_sent'), {}, 7);
  const items = byKind('item_picked_up');
  many('items', items, { item: joinNames(items.map((e) => ITEMS[String(e.data?.itemId) as ItemId]?.name.toLowerCase() ?? 'a thing'), 4) }, 6);

  const max = CONFIG.gazette.maxArticlesPerIssue;
  const significant = events.some((e) => e.significance >= 1);
  let chosen = drafts.sort((a, b) => b.weight - a.weight).slice(0, Math.max(1, max - 1));
  if (!significant) {
    // Honest quiet issue: one line, no puffing up.
    chosen = [{ template: 'quiet', events: [...events], vars: { count: events.length }, weight: 0 }];
  }

  const uniqueVisitors = new Set(events.flatMap((e) => e.actors.map((a) => a.profileId))).size;
  const facts: string[] = [`${uniqueVisitors} resident(s) took part.`];
  if (extras.bellRings !== undefined && extras.bellRings > 0) facts.push(`The bell rang ${extras.bellRings} time(s).`);
  if (secrets.length) facts.push(`${secrets.length} secret(s) found.`);
  const places = new Map<string, number>();
  for (const e of events) if (e.locationId) places.set(e.locationId, (places.get(e.locationId) ?? 0) + 1);
  const busiest = [...places].sort((a, b) => b[1] - a[1])[0];
  if (busiest && places.size > 1) facts.push(`Busiest place: ${placeName(busiest[0])} (${busiest[1]} recorded moments).`);
  if (significant) chosen.push({ template: 'numbers', events: [], vars: { count: events.length, n: facts.join(' ') }, weight: -1 });

  return chosen
    .map((d): GazetteArticle => {
      const tpl = TEMPLATES[d.template];
      const ids = d.events.map((e) => e.id);
      const seed = ids.join('|') || d.template;
      const article: GazetteArticle = {
        id: `art_${d.template}_${(ids[0] ?? 'stats').slice(-8)}`,
        section: tpl.section,
        headline: render(pick(tpl.headlines, seed), d.vars),
        body: render(pick(tpl.bodies, seed + '#'), d.vars),
        eventIds: ids,
        templateId: tpl.id,
      };
      if (d.locationId) article.locationId = d.locationId;
      return article;
    })
    .sort((a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section]);
}

export function createGazette(persistence: PersistenceService, options: GazetteOptions): GazetteService {
  const now = options.now ?? Date.now;
  let timer: NodeJS.Timeout | null = null;
  let compiling: Promise<GazetteIssue | null> | null = null;
  let earlyTimer: NodeJS.Timeout | null = null;
  let earlyDone = false;
  let unsubscribe: (() => void) | null = null;
  const earlyEvents = options.earlyEvents ?? CONFIG.gazette.earlyIssueSignificantEvents;
  const earlyDelayMs = options.earlyDelayMs ?? CONFIG.gazette.earlyIssueDelayMs;

  /** Until a first issue exists: once enough significant REAL events are on record, publish soon. */
  async function checkEarly(): Promise<void> {
    if (earlyDone || earlyTimer) return;
    if (await persistence.gazette.latest()) {
      earlyDone = true;
      return;
    }
    const from = (await persistence.worldState.getKv<number>(CURSOR_KEY)) ?? 0;
    // Brief MM: counted page by page, stopping as soon as there are enough.
    let significant = 0;
    count: for await (const page of pages(from, now() + 1)) {
      for (const e of page) if (e.significance >= 1 && ++significant >= earlyEvents) break count;
    }
    if (significant < earlyEvents || earlyTimer) return;
    earlyTimer = setTimeout(() => {
      void compileDue()
        .then((issue) => {
          if (issue) earlyDone = true;
        })
        .catch((err) => console.error('[gazette] early compile failed', err))
        .finally(() => {
          earlyTimer = null;
        });
    }, earlyDelayMs);
    earlyTimer.unref();
  }

  /** Brief MM: the period's events, one page at a time (id order, as range() read them). */
  async function* pages(from: number, to: number): AsyncGenerator<WorldEvent[]> {
    let after: string | null = null;
    for (;;) {
      const page = await persistence.events.rangePage(from, to, after, GAZETTE_PAGE);
      if (page.length) yield page;
      if (page.length < GAZETTE_PAGE) return;
      after = page[page.length - 1]!.id;
    }
  }

  /**
   * Brief MM: fold a period page by page. Counts cover every event; `kept` holds only GAZETTE_KINDS events;
   * `quiet` holds every event while none is significant (a quiet issue cites them all) and is dropped at the
   * first significant one; `witness` is the first significant event of a kind buildArticles does not read.
   */
  async function foldPeriod(from: number, to: number) {
    let count = 0;
    let secrets = 0;
    let maxSignificance = 0;
    let keptSignificant = false;
    let witness: WorldEvent | null = null;
    let quiet: WorldEvent[] | null = [];
    const visitors = new Set<string>();
    const places = new Map<string, number>();
    const kept: WorldEvent[] = [];
    for await (const page of pages(from, to)) {
      for (const e of page) {
        count++;
        for (const a of e.actors) visitors.add(a.profileId);
        if (e.kind === 'secret_found') secrets++;
        if (e.locationId) places.set(e.locationId, (places.get(e.locationId) ?? 0) + 1);
        if (e.significance > maxSignificance) maxSignificance = e.significance;
        if (GAZETTE_KIND_SET.has(e.kind)) {
          kept.push(e);
          if (e.significance >= 1) keptSignificant = true;
        } else if (e.significance >= 1 && !witness) witness = e;
        if (quiet) {
          if (e.significance >= 1) quiet = null;
          else quiet.push(e);
        }
      }
    }
    return { count, secrets, maxSignificance, keptSignificant, witness, quiet, visitors, places, kept };
  }

  async function compileIssue(periodStart: number, periodEnd: number): Promise<GazetteIssue | null> {
    const fold = await foldPeriod(periodStart, periodEnd);
    await persistence.worldState.setKv(CURSOR_KEY, periodEnd);
    if (fold.count < CONFIG.gazette.minEventsForIssue) return null;
    const bell = (await persistence.worldState.loadObjects()).find((o) => o.id === 'bell_town_hall');
    const prevBell = (await persistence.worldState.getKv<number>(BELL_SNAPSHOT_KEY)) ?? 0;
    const bellRings = bell ? Math.max(0, bell.value - prevBell) : 0;
    if (bell) await persistence.worldState.setKv(BELL_SNAPSHOT_KEY, bell.value);
    const clock = options.clock();
    let articles: GazetteArticle[];
    if (fold.quiet) {
      // No significant event: buildArticles' quiet issue cites every event of the period.
      articles = buildArticles(fold.quiet, clock, { bellRings });
    } else {
      // The witness only tells buildArticles the period was significant (its kind is never read).
      const events = fold.keptSignificant || !fold.witness ? fold.kept : [...fold.kept, fold.witness];
      // "By the Numbers" is the one article that counts every event: rendered again from the fold.
      const facts: string[] = [`${fold.visitors.size} resident(s) took part.`];
      if (bellRings > 0) facts.push(`The bell rang ${bellRings} time(s).`);
      if (fold.secrets) facts.push(`${fold.secrets} secret(s) found.`);
      const busiest = [...fold.places].sort((a, b) => b[1] - a[1])[0];
      if (busiest && fold.places.size > 1) facts.push(`Busiest place: ${placeName(busiest[0])} (${busiest[1]} recorded moments).`);
      const vars = { count: fold.count, n: facts.join(' ') };
      const numbers = TEMPLATES.numbers;
      articles = buildArticles(events, clock, { bellRings }).map((a) =>
        a.templateId === numbers.id ? { ...a, headline: render(pick(numbers.headlines, numbers.id), vars), body: render(pick(numbers.bodies, `${numbers.id}#`), vars) } : a,
      );
    }
    const latest = await persistence.gazette.latest();
    const issueNumber = (latest?.issueNumber ?? 0) + 1;
    const t = worldTimeAt(periodEnd, clock);
    const mood = fold.maxSignificance >= 2 ? 'Big news' : fold.maxSignificance >= 1 ? 'Island notes' : 'A quiet stretch';
    const issue: GazetteIssue = {
      id: `gz_${String(issueNumber).padStart(5, '0')}_${randomBytes(3).toString('hex')}`,
      issueNumber,
      publishedAt: now(),
      periodStart,
      periodEnd,
      title: `Vol. ${1 + Math.floor((issueNumber - 1) / 100)}, No. ${issueNumber} — ${mood}, world-day ${t.day}`,
      articles,
      stats: {
        uniqueVisitors: fold.visitors.size,
        eventsRecorded: fold.count,
        bellRings,
        secretsFound: fold.secrets,
      },
    };
    await persistence.gazette.save(issue);
    return issue;
  }

  async function compileDue(): Promise<GazetteIssue | null> {
    if (compiling) return compiling;
    compiling = (async () => {
      const end = now();
      const cursor = (await persistence.worldState.getKv<number>(CURSOR_KEY)) ?? (await persistence.events.firstTs()) ?? end;
      if (cursor >= end) return null;
      return compileIssue(cursor, end);
    })().finally(() => {
      compiling = null;
    });
    return compiling;
  }

  return {
    list: (limit, before) => persistence.gazette.list(Math.min(50, Math.max(1, limit)), before),
    get: (id) => persistence.gazette.get(id),
    compileIssue,
    compileDue,
    async findIssueForPeriod(periodStart, periodEnd) {
      const issues = await persistence.gazette.list(FIND_ISSUE_SCAN);
      return issues.find((i) => i.periodStart === periodStart && i.periodEnd === periodEnd) ?? null;
    },
    start() {
      if (timer) return;
      const run = () => void compileDue().catch((err) => console.error('[gazette] compile failed', err));
      // Catch up if the last period ended more than one interval ago (e.g. server was down).
      void (async () => {
        const cursor = await persistence.worldState.getKv<number>(CURSOR_KEY);
        if (cursor !== null && now() - cursor >= options.intervalMs) run();
      })().catch(() => undefined);
      timer = setInterval(run, Math.max(10_000, options.intervalMs));
      timer.unref();
      if (options.memory) {
        unsubscribe = options.memory.subscribe((e) => {
          if (!earlyDone && e.significance >= 1) void checkEarly().catch((err) => console.error('[gazette] early check failed', err));
        });
        void checkEarly().catch(() => undefined);
      }
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      if (earlyTimer) clearTimeout(earlyTimer);
      earlyTimer = null;
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
