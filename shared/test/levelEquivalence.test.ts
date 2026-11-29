/**
 * Brief SE (cycle 06): level-0 movement is byte-identical after the stairs engine landed.
 *
 * The fixture `fixtures/moves-level0.json` was RECORDED ON THE BASE COMMIT (c7fe967, before any
 * movement code changed) by running this file with `LEVEL0_RECORD=1`: 2,000 seeded moves (inputs
 * and outputs, every float) across the Town Square, every interior, a fixture house of built pieces
 * (with an upper storey, which must not affect level 0) and Cove Meadow, plus the sha256 of the
 * outputs of 20,000 more seeded moves. It is never re-recorded by a later change: if this test
 * fails, level-0 movement changed.
 *
 * After the change the same moves are replayed three ways: as before (no level argument), with an
 * explicit `level: 0`, and through a collision world that carries an upper-level provider.
 *
 * Re-recording (cycle 07, Brief MF; ARCHITECTURE.md "Movement fixtures"): only for a change to the
 * static colliders, and only through `node scripts/rerecord-movement-fixtures.mjs --dry` (prints every
 * direct change, each within 1.5 m of a new collider, and its knock-ons), then without `--dry`. The re-recorded
 * fixture keeps `previousSha256`, `previousRowsSha256`, `recordedAt`, `reason` and `changedRows`; the
 * "diff rule" test below enforces that only those rows differ from the previous recording.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  INTERIORS,
  PieceIndex,
  levelWorlds,
  type StairsPlacement,
  SPAWN_POINTS,
  COLLIDERS,
  createCollisionWorld,
  defaultCollisionWorld,
  groundHeight,
  isWalkable,
  meadowDecorColliders,
  pieceColliders,
  resolveMovement,
  type Collider,
  type CollisionWorld,
  type PieceKind,
  type PieceLike,
  type Vec2,
} from '@elsewhere/shared';
import { asJson, changedRowsOf, knockOnRuns, patchToPrevious, ruleViolations, sha256, type ChangedRow, type MoveGeometry } from './fixtureDiff.js';

const FIXTURE = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'moves-level0.json');
const R = CONFIG.movement.playerRadius;
const H = CONFIG.building.storeyHeight;

/** Deterministic generator (mulberry32). */
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Open meadow west of the Town Square (scripts/lib/cottage.mjs SITE). */
const SITE = { x: -18, z: 1 };

/** A 6 x 6 m room of built pieces at SITE (doorway south), furnished, with a second storey on top. */
export function fixtureHouse(): PieceLike[] {
  const out: PieceLike[] = [];
  let n = 0;
  const add = (kind: PieceKind, x: number, z: number, rot: number, level = 0) => {
    const y = groundHeight(SITE.x, SITE.z) + level * H;
    out.push({ id: `fx${n++}`, kind, x, z, rot, level, y, ownerId: 'fixture' });
  };
  for (const level of [0, 1]) {
    for (const dx of [-2, 0, 2]) {
      for (const dz of [-2, 0, 2]) add('floor', SITE.x + dx, SITE.z + dz, 0, level);
      add(level === 0 && dx === 0 ? 'doorway' : 'wall', SITE.x + dx, SITE.z - 3, 0, level);
      add(dx === 2 ? 'wall_window' : 'wall', SITE.x + dx, SITE.z + 3, 0, level);
      add('wall', SITE.x - 3, SITE.z + dx, 1, level);
      add('wall', SITE.x + 3, SITE.z + dx, 1, level);
    }
    add('table', SITE.x, SITE.z + 0.5, 0, level);
    add('chair', SITE.x - 1.2, SITE.z + 0.5, 1, level);
    add('bed', SITE.x + 1.8, SITE.z + 1.5, 0, level);
    add('bookshelf', SITE.x - 2.6, SITE.z + 2, 1, level);
  }
  // Outside: a short fence run and a planter on the meadow.
  add('fence', SITE.x - 6, SITE.z - 4, 0);
  add('fence', SITE.x - 4, SITE.z - 4, 0);
  add('planter', SITE.x + 5, SITE.z - 5, 1);
  add('pillar', SITE.x + 5, SITE.z + 5, 0);
  return out;
}

/** The collision world the fixture walks in: the static island plus the fixture house in its dynamic layer. */
export function fixtureWorld(): CollisionWorld {
  const cw = createCollisionWorld();
  for (const p of fixtureHouse()) {
    const cols = pieceColliders(p);
    if (cols.length) cw.dynamic.set(p.id, cols);
  }
  return cw;
}

interface Region {
  name: string;
  centre: Vec2;
  spread: number;
}
const REGIONS: Region[] = [
  { name: 'town', centre: SPAWN_POINTS[0]!.position, spread: 30 },
  { name: 'square', centre: { x: 0, z: 0 }, spread: 8 },
  ...INTERIORS.map((i) => ({ name: i.id, centre: i.inner.center, spread: Math.max(i.inner.halfWidth, i.inner.halfDepth) + 1 })),
  { name: 'house', centre: SITE, spread: 5 },
  { name: 'meadow', centre: { x: -27, z: 23.8 }, spread: 14 },
];

export interface Move {
  from: Vec2;
  to: Vec2;
  radius: number;
  /** Use the fixture world (true) or the process-wide default world (false). */
  fixture: boolean;
  /** A random probe point for isWalkable. */
  probe: Vec2;
}

/**
 * The seeded walk: a chain of moves (each starts where the last one ended), re-seated in a new
 * region every 25 moves, with per-frame steps, long hops, odd radii, non-finite targets and starts
 * in invalid places. `resolve` is the function under test; it returns the move's end point.
 */
export function walk(seed: number, count: number, step: (m: Move) => Vec2): void {
  const rnd = mulberry32(seed);
  let pos: Vec2 = { x: 0, z: 0 };
  let region = REGIONS[0]!;
  for (let i = 0; i < count; i++) {
    if (i % 25 === 0) {
      region = REGIONS[Math.floor(rnd() * REGIONS.length)]!;
      pos = { x: region.centre.x + (rnd() - 0.5) * 2 * region.spread, z: region.centre.z + (rnd() - 0.5) * 2 * region.spread };
    }
    const from = rnd() < 0.05 ? { x: region.centre.x + (rnd() - 0.5) * 2 * region.spread, z: region.centre.z + (rnd() - 0.5) * 2 * region.spread } : pos;
    const k = rnd();
    const len = k < 0.01 ? 0 : k < 0.7 ? rnd() * 0.6 : k < 0.9 ? rnd() * 3 : rnd() * 15;
    const a = rnd() * Math.PI * 2;
    const to = { x: from.x + Math.sin(a) * len, z: from.z + Math.cos(a) * len };
    if (rnd() < 0.01) to.x = Number.NaN;
    else if (rnd() < 0.005) to.z = Number.POSITIVE_INFINITY;
    const rr = rnd();
    const radius = rr < 0.85 ? R : rr < 0.9 ? 0.2 : rr < 0.95 ? 0.5 : 0.05;
    const fixture = rnd() < 0.8;
    const probe = { x: region.centre.x + (rnd() - 0.5) * 2 * region.spread, z: region.centre.z + (rnd() - 0.5) * 2 * region.spread };
    const out = step({ from, to, radius, fixture, probe });
    pos = Number.isFinite(out.x) && Number.isFinite(out.z) ? out : from;
  }
}

/** One row: inputs, then outputs (end point, walkable there, walkable at the probe). */
export type Row = [fx: number, fz: number, tx: number, tz: number, radius: number, fixture: 0 | 1, ox: number, oz: number, walkOut: 0 | 1, px: number, pz: number, walkProbe: 0 | 1];

type Mode = 'plain' | 'level0' | 'provider';

/**
 * `without`: static collider ids switched off for this run (in the fixture world and the process-wide
 * one), so the re-record can replay the island as the previous recording saw it (Brief MF).
 */
function run(seed: number, count: number, mode: Mode, without: readonly string[] = []): Row[] {
  const fw = fixtureWorld();
  const dw = defaultCollisionWorld();
  for (const id of without) {
    fw.disabled.add(id);
    dw.disabled.add(id);
  }
  const rows: Row[] = [];
  try {
    // `mode` selects how the SAME moves are called; the base commit only knows 'plain'.
    const call = mode === 'plain' ? plainCalls() : extendedCalls(mode, fw);
    walk(seed, count, (m) => {
      const w = m.fixture ? fw : undefined;
      const out = call.resolve(m.from, m.to, m.radius, w);
      rows.push([m.from.x, m.from.z, m.to.x, m.to.z, m.radius, m.fixture ? 1 : 0, out.x, out.z, call.walkable(out, m.radius, w) ? 1 : 0, m.probe.x, m.probe.z, call.walkable(m.probe, m.radius, w) ? 1 : 0]);
      return out;
    });
  } finally {
    for (const id of without) dw.disabled.delete(id);
  }
  return rows;
}

interface Calls {
  resolve: (from: Vec2, to: Vec2, radius: number, w?: CollisionWorld) => Vec2;
  walkable: (p: Vec2, radius: number, w?: CollisionWorld) => boolean;
}
function plainCalls(): Calls {
  return { resolve: (f, t, r, w) => resolveMovement(f, t, r, w), walkable: (p, r, w) => isWalkable(p, r, w) };
}
/**
 * After the stairs engine: the same calls with an explicit `level: 0`, and ('provider') through a
 * copy of the fixture world that also carries an upper-level provider over the fixture house (with
 * a flight of stairs at its door) — level 0 must not consult it.
 */
function extendedCalls(mode: Mode, fw: CollisionWorld): Calls {
  let pw = fw;
  if (mode === 'provider') {
    const index = new PieceIndex();
    for (const p of fixtureHouse()) index.add(p);
    const stairs: StairsPlacement[] = [{ id: 'st', x: SITE.x + 1, z: SITE.z - 4.5, rot: 2, level: 0, y: groundHeight(SITE.x, SITE.z) }];
    pw = { ...fw, levels: levelWorlds(index, stairs) };
  }
  return {
    resolve: (f, t, r, w) => resolveMovement(f, t, r, w === fw ? pw : w, 0),
    walkable: (p, r, w) => isWalkable(p, r, w === fw ? pw : w, 0),
  };
}

const sha = (rows: readonly Row[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');

/** The fixture file: the recording, plus (after a re-record, Brief MF) the previous hashes and the changed rows. */
interface Fixture {
  baseCommit: string;
  count: number;
  rows: unknown[];
  hashCount: number;
  sha256: string;
  /** COLLIDERS.length when (re-)recorded; absent: 424, the cycle 05 island the base commit had. */
  colliderCount?: number;
  previousSha256?: string;
  previousRowsSha256?: string;
  recordedAt?: string;
  reason?: string;
  changedRows?: ChangedRow[];
}
const loadFixture = () => JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as Fixture;

/** A row's move: from, target, end; its probe point when the probe's answer changed. */
function geometry(row: unknown, _i: number, _which: 'old' | 'new', probeChanged: boolean): MoveGeometry {
  const r = row as (number | null)[];
  const pt = (x: number | null | undefined, z: number | null | undefined) => (x == null || z == null ? null : { x, z });
  return { from: pt(r[0], r[1])!, to: pt(r[2], r[3]), end: pt(r[6], r[7])!, probe: probeChanged ? pt(r[9], r[10]) : null };
}
const probeChanged = (a: unknown, b: unknown) => (a as unknown[])[11] !== (b as unknown[])[11];

describe('level-0 movement equivalence (fixture recorded on the base commit)', { timeout: 120_000 }, () => {
  const recorded = () => {
    const rows = run(0x5e5e, 2000, 'plain');
    const big = run(0xc6c6, 20_000, 'plain');
    return { count: rows.length, rows, hashCount: big.length, sha256: sha(big) };
  };
  if (process.env.LEVEL0_RECORD) {
    const r = recorded();
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(FIXTURE, JSON.stringify({ baseCommit: 'c7fe967', ...r }) + '\n');
  }
  const fixture = loadFixture();

  it('the fixture covers the town, interiors, built pieces and the meadow, blocked and open moves', () => {
    expect(fixture.baseCommit).toBe('c7fe967');
    expect(fixture.count).toBe(2000);
    expect(fixture.hashCount).toBe(20_000);
    const rows = fixture.rows as (number | null)[][];
    const moved = rows.filter((r) => r[6] !== r[0] || r[7] !== r[1]).length;
    const blocked = rows.filter((r) => r[2] !== null && r[3] !== null && Number.isFinite(r[2]) && (Math.abs((r[6] as number) - (r[2] as number)) > 1e-3 || Math.abs((r[7] as number) - (r[3] as number)) > 1e-3)).length;
    expect(moved).toBeGreaterThan(1000);
    expect(blocked).toBeGreaterThan(200);
    // Some moves end inside the fixture house (built pieces) and some in the meadow.
    expect(rows.some((r) => Math.abs((r[6] as number) - SITE.x) < 2.8 && Math.abs((r[7] as number) - SITE.z) < 2.8)).toBe(true);
    expect(rows.some((r) => Math.hypot((r[6] as number) + 27, (r[7] as number) - 23.8) < 10)).toBe(true);
  });

  for (const mode of ['plain', 'level0', 'provider'] as const) {
    it(`2,000 recorded moves match exactly (${mode})`, () => {
      expect(JSON.parse(JSON.stringify(run(0x5e5e, 2000, mode)))).toEqual(fixture.rows);
    });
    it(`sha256 of 20,000 seeded moves matches (${mode})`, () => {
      expect(sha(run(0xc6c6, 20_000, mode))).toBe(fixture.sha256);
    });
  }

  // Brief MF (cycle 07): the diff rule (shared/test/fixtureDiff.ts). Replaying with the meadow posts
  // switched off reproduces the previous recording; the stored changedRows are exactly the diff between
  // that replay and today's; rebuilding the previous recording from today's moves and changedRows gives
  // the previous hashes; every direct change is within 1.5 m of a MEADOW_DECOR collider and every
  // knock-on follows a direct change in its 25-move segment.
  it('diff rule: only moves at a meadow post (and their knock-ons until the re-seat) differ from the previous recording', () => {
    const changed = fixture.changedRows ?? [];
    const d = diffAgainst(COLLIDERS.slice(424));
    expect(sha(d.prevBig)).toBe(fixture.previousSha256 ?? fixture.sha256);
    expect(sha256(d.prevRows)).toBe(fixture.previousRowsSha256 ?? sha256(fixture.rows));
    expect(asJson(d.changedRows)).toEqual(changed);
    expect(sha256(patchToPrevious(d.rows, changed, 'rows'))).toBe(fixture.previousRowsSha256 ?? sha256(fixture.rows));
    expect(sha(patchToPrevious(d.big, changed, 'hash') as Row[])).toBe(fixture.previousSha256 ?? fixture.sha256);
    const posts = meadowDecorColliders();
    expect(ruleViolations(changed, posts, SEGMENT)).toEqual([]);
    for (const c of changed.filter((c) => c.direct)) expect(posts.map((p) => p.id)).toContain(c.collider);
    console.log(`[levelEquivalence] direct changes vs the previous recording: ${changed.filter((c) => c.direct).map((c) => `${c.set}#${c.index} ${c.distance.toFixed(2)} m from ${c.collider}`).join('; ') || 'none'}; knock-on runs: ${knockOnRuns(changed, SEGMENT).map((r) => `${r.set}#${r.start}-${r.end}`).join(', ') || 'none'}`);
  });
});

/** The shared walk re-seats every 25 moves (`walk`). */
const SEGMENT = 25;

/** Replays the fixture's moves with `added` switched off (the previous island) and on the current tree, and diffs them. */
function diffAgainst(added: readonly Collider[]) {
  const without = added.map((c) => c.id);
  const prevRows = run(0x5e5e, 2000, 'plain', without);
  const prevBig = run(0xc6c6, 20_000, 'plain', without);
  const rows = run(0x5e5e, 2000, 'plain');
  const big = run(0xc6c6, 20_000, 'plain');
  // A row's starting state is its inputs (from, to, radius, world): the walk carries only the position.
  const startChanged = (a: Row[], b: Row[]) => (i: number) => JSON.stringify(a[i]!.slice(0, 6)) !== JSON.stringify(b[i]!.slice(0, 6));
  const changedRows = [
    ...changedRowsOf('rows', prevRows, rows, geometry, probeChanged, added, startChanged(prevRows, rows)),
    ...changedRowsOf('hash', prevBig, big, geometry, probeChanged, added, startChanged(prevBig, big)),
  ];
  return { prevRows, prevBig, rows, big, changedRows };
}

// Brief MF: the re-record hook (scripts/rerecord-movement-fixtures.mjs runs only this, with -t re-record).
describe.runIf(process.env.MOVES_FIXTURE_REPORT)('re-record (scripts/rerecord-movement-fixtures.mjs)', { timeout: 300_000 }, () => {
  it('re-record: replays the previous colliders and the current tree, and reports the changed rows', () => {
    const fixture = loadFixture();
    const added = COLLIDERS.slice(fixture.colliderCount ?? 424);
    const { prevRows, prevBig, rows, big, changedRows } = diffAgainst(added);
    const reproduced = sha(prevBig) === fixture.sha256 && sha256(prevRows) === sha256(fixture.rows);
    const violations = ruleViolations(changedRows, added, SEGMENT);
    const report = { fixture: 'shared/test/fixtures/moves-level0.json', segment: SEGMENT, reproduced, newColliders: added.map((c) => c.id), previousSha256: fixture.sha256, sha256: sha(big), changedRows, knockOnRuns: knockOnRuns(changedRows, SEGMENT), violations };
    fs.writeFileSync(path.join(process.env.MOVES_FIXTURE_REPORT!, 'moves-level0.json'), JSON.stringify(report, null, 1));
    if (process.env.MOVES_FIXTURE_WRITE && reproduced && changedRows.length && violations.length === 0) {
      const next: Fixture = {
        baseCommit: fixture.baseCommit,
        count: rows.length,
        rows: asJson(rows),
        hashCount: big.length,
        sha256: sha(big),
        colliderCount: COLLIDERS.length,
        previousSha256: fixture.sha256,
        previousRowsSha256: sha256(fixture.rows),
        recordedAt: process.env.MOVES_FIXTURE_COMMIT ?? 'unknown',
        reason: process.env.MOVES_FIXTURE_REASON ?? '',
        changedRows,
      };
      fs.writeFileSync(FIXTURE, JSON.stringify(next) + '\n');
    }
  });
});
