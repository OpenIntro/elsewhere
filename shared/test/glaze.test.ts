/**
 * Brief GZ: the Workshop's finale, "Glazes for the kiln" — the rules side.
 *  - project 7 is the last project and lists exactly the catalog variants flagged `unlockedBy: 'glazes'`;
 *  - each locked variant is refused ('locked', with its text) and accepted once the town has unlocked it;
 *  - every pre-existing kind × variant validates identically with and without `unlocked` (exhaustive).
 */
import { describe, expect, it } from 'vitest';
import {
  PIECES,
  PIECE_KINDS,
  PROJECTS,
  PieceIndex,
  clearableNature,
  refusalText,
  unlocksFrom,
  validatePlacement,
  variantLock,
  type PieceKind,
  type PieceLike,
  type PlacementContext,
  type PlaceRequest,
} from '../src/index.js';

const ME = 'me';
const ALL_CLEARED = new Set(clearableNature().keys());
const ROOF = { w: 4, d: 4, style: 'gable', pitch: 1 };
/** A flat, open meadow by the Residential District lane (shared/test/building.test.ts SITE). */
const SITE = { x: -17, z: 17 };
const NEW = new Map<PieceKind, string[]>([
  ['house_roof', ['seagreen', 'honey']],
  ['wall', ['painted_sage', 'oxblood']],
  ['wall_window', ['painted_sage', 'oxblood']],
  ['doorway', ['painted_sage', 'oxblood']],
  ['half_wall', ['painted_sage', 'oxblood']],
]);

function ctx(index: PieceIndex, extra: Partial<PlacementContext> = {}): PlacementContext {
  return { index, builderId: ME, builderPos: null, players: [], cleared: ALL_CLEARED, ...extra };
}
const req = (kind: PieceKind, variant: string, x: number, z: number, rot = 0, level = 0): PlaceRequest => ({ kind, variant, x, z, rot, level, ...(PIECES[kind].param === 'roof' ? { params: ROOF } : {}) });
let seq = 0;
function put(index: PieceIndex, r: PlaceRequest): PieceLike {
  const v = validatePlacement(r, ctx(index));
  if (!v.ok) throw new Error(`placement refused: ${v.reason} ${v.label ?? ''} for ${JSON.stringify(r)}`);
  const p: PieceLike = { id: `g${++seq}`, kind: v.kind, x: v.x, z: v.z, rot: v.rot, level: v.level, y: v.y, ownerId: ME, ...(v.params ? { params: v.params } : {}) };
  index.add(p);
  return p;
}
/** A 4 x 4 m room of your own walls (doorway on the south side) on the meadow at SITE, floored. */
function house(): PieceIndex {
  const ix = new PieceIndex();
  const x0 = SITE.x - 2;
  const z0 = SITE.z - 2;
  for (const dx of [1, 3]) {
    put(ix, req('wall', 'cream', x0 + dx, z0, 0));
    put(ix, req(dx === 1 ? 'doorway' : 'wall', 'cream', x0 + dx, z0 + 4, 0));
    put(ix, req('wall', 'cream', x0, z0 + dx, 1));
    put(ix, req('wall_window', 'cream', x0 + 4, z0 + dx, 1));
  }
  for (const dx of [1, 3]) for (const dz of [1, 3]) put(ix, req('floor', 'planks', x0 + dx, z0 + dz));
  return ix;
}

describe('glaze colours (Brief GZ): project 7', () => {
  it('is the last project and unlocks exactly the catalog variants flagged unlockedBy: glazes', () => {
    const last = PROJECTS[PROJECTS.length - 1]!;
    expect(PROJECTS).toHaveLength(7);
    expect(last.id).toBe('glazes');
    expect(last.name).toBe('Glazes for the kiln');
    expect(last.stageNames).toHaveLength(3);
    expect(PROJECTS.slice(0, -1).every((p) => !p.unlocks)).toBe(true);
    const listed = last.unlocks!.variants.map((v) => `${v.kind}:${v.variant}`).sort();
    const flagged = PIECE_KINDS.flatMap((k) => PIECES[k].variants.filter((v) => v.unlockedBy).map((v) => `${k}:${v.id}:${v.unlockedBy}`));
    expect(flagged.every((f) => f.endsWith(':glazes'))).toBe(true);
    expect(flagged.map((f) => f.split(':').slice(0, 2).join(':')).sort()).toEqual(listed);
    expect(listed).toEqual([...NEW].flatMap(([k, vs]) => vs.map((v) => `${k}:${v}`)).sort());
    // two roof colours and two wall colours, appended after every existing style (the wire sends variant indices)
    for (const [k, vs] of NEW) expect(PIECES[k].variants.slice(-2).map((v) => v.id)).toEqual(vs);
    expect(unlocksFrom(['square_lanterns', 'bridge_lanterns'])).toEqual([]);
    expect(unlocksFrom(PROJECTS.map((p) => p.id))).toEqual(['glazes']);
  });
});

describe('glaze colours (Brief GZ): the lock', () => {
  const ix = house();
  const none = new Set<string>();
  const glazes = new Set(['glazes']);

  it('each locked variant is refused with its text and accepted once unlocked', () => {
    const x0 = SITE.x - 2;
    const cases: PlaceRequest[] = [
      ...['seagreen', 'honey'].map((v) => req('house_roof', v, SITE.x, SITE.z, 0, 1)),
      // the upper storey's walls on the room's walls (a half wall stands on the ground only); and on open ground beside it
      ...(['wall', 'wall_window', 'doorway', 'half_wall'] as const).flatMap((k) => ['painted_sage', 'oxblood'].flatMap((v) => [...(k === 'half_wall' ? [] : [req(k, v, x0 + 1, SITE.z - 2, 0, 1)]), req(k, v, SITE.x + 5, SITE.z + 5, 0, 0)])),
    ];
    expect(cases).toHaveLength(16);
    for (const r of cases) {
      const refused = validatePlacement(r, ctx(ix, { unlocked: none }));
      expect(refused, JSON.stringify(r)).toEqual({ ok: false, reason: 'locked', label: 'Glazes for the kiln' });
      expect(refusalText('locked', 'Glazes for the kiln')).toBe('Made at the Workshop — the town unlocks it by finishing “Glazes for the kiln”');
      // another project's unlock id does not open it
      expect(validatePlacement(r, ctx(ix, { unlocked: new Set(['square_lanterns']) })).ok).toBe(false);
      const ok = validatePlacement(r, ctx(ix, { unlocked: glazes }));
      expect(ok.ok, `${JSON.stringify(r)} → ${JSON.stringify(ok)}`).toBe(true);
      // and it is judged like the first (always available) style of the same kind
      const plain = validatePlacement({ ...r, variant: PIECES[r.kind as PieceKind].variants[0]!.id }, ctx(ix, { unlocked: glazes }));
      expect({ ...ok, variant: '' }).toEqual({ ...plain, variant: '' });
    }
    expect(refusalText('locked')).toMatch(/^Made at the Workshop/);
  });

  it('the lock is the first statement: it answers before any other rule (a forged far-away request)', () => {
    const far = req('house_roof', 'seagreen', 9999, 9999, 7, 9);
    expect(validatePlacement(far, ctx(ix, { unlocked: none }))).toMatchObject({ ok: false, reason: 'locked' });
    expect(validatePlacement(far, ctx(ix, { unlocked: glazes })).ok).toBe(false);
    expect(variantLock(req('wall', 'cream', 0, 0), none)).toBeNull();
    expect(variantLock({ kind: 'nope', variant: 'seagreen', x: 0, z: 0, rot: 0, level: 0 }, none)).toBeNull();
    expect(variantLock({ kind: 'house_roof', variant: 42, x: 0, z: 0, rot: 0, level: 0 }, none)).toBeNull();
    expect(variantLock(req('house_roof', 'seagreen', 0, 0), undefined)).toBeNull();
  });

  it('every pre-existing kind × variant validates identically with and without `unlocked` (exhaustive)', () => {
    const empty = new PieceIndex();
    // On the open meadow and in / on the room: ground and upper storeys, both turns, inside, on the walls, beside it.
    const spots = [
      { x: SITE.x, z: SITE.z },
      { x: SITE.x - 1, z: SITE.z - 2 },
      { x: SITE.x - 2, z: SITE.z - 1 },
      { x: SITE.x + 0.5, z: SITE.z + 0.5 },
      { x: SITE.x + 5, z: SITE.z + 5 },
    ];
    let n = 0;
    let ok = 0;
    const reasons = new Set<string>();
    for (const kind of PIECE_KINDS) {
      const d = PIECES[kind];
      for (const v of d.variants) {
        if (v.unlockedBy) continue;
        for (const index of [empty, ix])
          for (const s of spots)
            for (let level = d.minLevel; level <= Math.min(d.maxLevel, 2); level++)
              for (const rot of [0, 1]) {
                const r = req(kind, v.id, s.x, s.z, rot, level);
                const without = validatePlacement(r, ctx(index));
                expect(validatePlacement(r, ctx(index, { unlocked: none })), `${kind}:${v.id} ${JSON.stringify(r)}`).toEqual(without);
                expect(validatePlacement(r, ctx(index, { unlocked: glazes })), `${kind}:${v.id} ${JSON.stringify(r)}`).toEqual(without);
                n++;
                if (without.ok) ok++;
                else reasons.add(without.reason);
              }
      }
    }
    // the comparison covered real accepted placements and a spread of refusals, never the new one
    expect(n).toBeGreaterThan(3000);
    expect(ok).toBeGreaterThan(200);
    expect(reasons.size).toBeGreaterThan(3);
    expect(reasons.has('locked')).toBe(false);
  }, 180_000);
});
