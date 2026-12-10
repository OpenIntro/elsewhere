/**
 * Joined L roofs (cycle 05 LR): the roof tool puts ONE roof over an L-shaped
 * house; every other shape keeps today's rectangle roofs.
 *  - detection (detectRoofOutline / roofTargetAt) in four orientations and
 *    both chiralities; T and U shapes fall back to the rectangle;
 *  - the support rule per outline edge (five of six, porch allowed; owner
 *    only), with its own refusal;
 *  - params: round trip, fuzzed malformed params refused, rectangle params
 *    exactly as before (a frozen copy of the cycle 04 parser);
 *  - the notch is not roofed: footprintPartsOf, enclosureAt, houseFor, the
 *    roof clash rule;
 *  - an L on a slope (propped on its foundation).
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  PIECES,
  PieceIndex,
  ROOF_OVERHANG,
  ROOF_OVERHANGS,
  checkHouse,
  clearableNature,
  detectRoofOutline,
  enclosureAt,
  fitRoof,
  footprintOf,
  footprintPartsOf,
  groundRange,
  parseRoofParams,
  refusalText,
  roofOutlineEdges,
  roofParamsString,
  roofSpanAt,
  roofTargetAt,
  supportsOf,
  validatePlacement,
  type PieceLike,
  type PlaceRequest,
  type Rect,
  type RoofOutline,
  type RoofSpan,
  type Vec2,
} from '../src/index.js';

const ME = 'me';
const OTHER = 'other';
const ALL = new Set(clearableNature().keys());
const VARIANT = PIECES.house_roof.variants[0]!.id;
let seq = 0;

function ctx(index: PieceIndex, builderId = ME) {
  return { index, builderId, builderPos: null, players: [], cleared: ALL };
}
function req(kind: string, x: number, z: number, rot = 0, level = 0, extra: Partial<PlaceRequest> = {}): PlaceRequest {
  const k = kind as keyof typeof PIECES;
  return { kind, variant: PIECES[k]?.variants[0]!.id ?? 'x', x, z, rot, level, ...extra };
}
function put(ix: PieceIndex, r: PlaceRequest, owner = ME): PieceLike {
  const v = validatePlacement(r, ctx(ix, owner));
  if (!v.ok) throw new Error(`refused ${v.reason} ${v.label ?? ''} for ${JSON.stringify(r)}`);
  const p: PieceLike = { id: `l${++seq}`, kind: v.kind, x: v.x, z: v.z, rot: v.rot, level: v.level, y: v.y, ownerId: owner, ...(v.params ? { params: v.params } : {}) };
  ix.add(p);
  return p;
}

/** An L in world terms: bounding box (x0, z0)–(x0 + w, z0 + d), notch [corner, a, b] (corner 0: +X+Z, 1: −X+Z, 2: −X−Z, 3: +X−Z). */
interface LShape {
  x0: number;
  z0: number;
  w: number;
  d: number;
  outline: RoofOutline;
}
const SIGN: [number, number][] = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
/** The six corners of the L (world). */
function corners(s: LShape): Vec2[] {
  const [q, a, b] = s.outline;
  const [sx, sz] = SIGN[q]!;
  const cx = s.x0 + s.w / 2;
  const cz = s.z0 + s.d / 2;
  const X = (sx * s.w) / 2;
  const Z = (sz * s.d) / 2;
  const Xi = X - sx * a;
  const Zi = Z - sz * b;
  return [
    [-X, -Z],
    [X, -Z],
    [X, Zi],
    [Xi, Zi],
    [Xi, Z],
    [-X, Z],
  ].map(([x, z]) => ({ x: cx + x!, z: cz + z! }));
}
/** Wall requests along edge i of the L (2 m segments from its lower end; an odd edge ends in a 1 m gap). */
function edgeWalls(s: LShape, i: number, kindAt: (edge: number, k: number) => string | null = () => 'wall', level = 0): PlaceRequest[] {
  const cs = corners(s);
  const u = cs[i]!;
  const v = cs[(i + 1) % 6]!;
  const out: PlaceRequest[] = [];
  const horizontal = u.z === v.z;
  const lo = horizontal ? Math.min(u.x, v.x) : Math.min(u.z, v.z);
  const hi = horizontal ? Math.max(u.x, v.x) : Math.max(u.z, v.z);
  let k = 0;
  for (let t = lo + 1; t < hi; t += 2) {
    const kind = kindAt(i, k++);
    if (kind) out.push(horizontal ? req(kind, t, u.z, 0, level) : req(kind, u.x, t, 1, level));
  }
  return out;
}
function buildL(ix: PieceIndex, s: LShape, opts: { skip?: number[]; owner?: (edge: number) => string; kindAt?: (edge: number, k: number) => string | null } = {}): PieceLike[] {
  const out: PieceLike[] = [];
  for (let i = 0; i < 6; i++) {
    if (opts.skip?.includes(i)) continue;
    for (const r of edgeWalls(s, i, opts.kindAt ?? ((e, k) => (e === 0 && k === 0 ? 'doorway' : 'wall')))) out.push(put(ix, r, opts.owner?.(i) ?? ME));
  }
  return out;
}
const spanOf = (s: LShape, level = 1): RoofSpan => ({ x: s.x0 + s.w / 2, z: s.z0 + s.d / 2, sx: s.w, sz: s.d, level, outline: s.outline });
/** Points inside each wing (well away from the notch) and in the notch, world. */
function spots(s: LShape): { wingA: Vec2; wingB: Vec2; corner: Vec2; notch: Vec2 } {
  const [q, a, b] = s.outline;
  const [sx, sz] = SIGN[q]!;
  const cx = s.x0 + s.w / 2;
  const cz = s.z0 + s.d / 2;
  const X = (sx * s.w) / 2;
  const Z = (sz * s.d) / 2;
  return {
    wingA: { x: cx + X - sx * (a / 2), z: cz - Z + sz * ((s.d - b) / 2) },
    wingB: { x: cx - X + sx * ((s.w - a) / 2), z: cz + Z - sz * (b / 2) },
    corner: { x: cx - X + sx * 0.8, z: cz - Z + sz * 0.8 },
    notch: { x: cx + X - sx * (a / 2), z: cz + Z - sz * (b / 2) },
  };
}
const SITE = { x0: -26, z0: 16 };
/** The shapes: an L and its mirror image (the other chirality), each with the notch in all four corners. */
const SHAPES = [
  { w: 8, d: 6, a: 4, b: 2 },
  { w: 6, d: 8, a: 2, b: 4 },
];
function shapes(): LShape[] {
  const out: LShape[] = [];
  for (const sh of SHAPES) for (const q of [0, 1, 2, 3] as const) out.push({ ...SITE, w: sh.w, d: sh.d, outline: [q, sh.a, sh.b] });
  return out;
}
const name = (s: LShape) => `${s.w}x${s.d} notch ${s.outline.join(',')}`;

describe('L roofs: detection', () => {
  it('an L in four orientations and both chiralities: one roof, wherever in the house the cursor points', () => {
    for (const s of shapes()) {
      const ix = new PieceIndex();
      buildL(ix, s);
      const want = spanOf(s);
      const sp = spots(s);
      for (const p of [sp.wingA, sp.wingB, sp.corner]) {
        expect(roofTargetAt(ix, ME, [p]), `${name(s)} probe ${p.x},${p.z}`).toEqual(want);
        expect(detectRoofOutline(ix, ME, p, 0), name(s)).toEqual(want);
      }
      // Deep in the notch (outside the house) it is no L roof.
      expect(roofTargetAt(ix, ME, [sp.notch])?.outline, `${name(s)} from the notch`).toBeUndefined();
      // The rectangle-only finder is unchanged: one wing.
      expect(roofSpanAt(ix, ME, [sp.wingA])?.outline).toBeUndefined();
      for (const style of ['gable', 'hip'] as const)
        for (const rot of [0, 1]) {
          const res = fitRoof(want, rot, style, 1, VARIANT, ctx(ix));
          expect(res.ok, `${name(s)} ${style}: ${res.ok ? '' : refusalText(res.reason, res.label)}`).toBe(true);
          if (!res.ok) continue;
          expect(res.rot).toBe(0);
          const r = parseRoofParams(res.params)!;
          expect(r.outline).toEqual(s.outline);
          expect([r.w, r.d]).toEqual([s.w, s.d]);
          // The ghost's offer is exactly what the server's predicate accepts.
          expect(validatePlacement({ kind: 'house_roof', variant: VARIANT, x: res.x, z: res.z, rot: res.rot, level: res.level, params: r }, ctx(ix))).toEqual(res);
        }
    }
  }, 15_000); // Cycle 13 VT: 1.10 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)

  it('T and U shapes fall back to the rectangle roofs (with the hint), as do a rectangle house and an L split by a wall', () => {
    // T: a 6 x 2 bar along X (z 16..18) and a 2 x 4 stem below its middle (x -24..-22, z 18..22).
    const t = new PieceIndex();
    for (const x of [-25, -23, -21]) put(t, req('wall', x, 16, 0));
    for (const x of [-25, -19 - 2 + 0]) put(t, req('wall', x, 18, 0));
    put(t, req('wall', -26, 17, 1));
    put(t, req('wall', -20, 17, 1));
    for (const z of [19, 21]) {
      put(t, req('wall', -24, z, 1));
      put(t, req('wall', -22, z, 1));
    }
    put(t, req('wall', -23, 22, 0));
    for (const p of [{ x: -23, z: 17 }, { x: -23, z: 20 }, { x: -25, z: 17 }])
      for (let level = 0; level < 3; level++) expect(detectRoofOutline(t, ME, p, level), `T at ${p.x},${p.z}`).toBeNull();
    expect(roofTargetAt(t, ME, [{ x: -23, z: 20 }])?.outline).toBeUndefined();
    // U: 6 x 6 (z 16..22) with a 2 x 4 bay cut into the middle of its south side.
    const u = new PieceIndex();
    for (const x of [-25, -23, -21]) put(u, req('wall', x, 16, 0));
    put(u, req('wall', -25, 22, 0));
    put(u, req('wall', -21, 22, 0));
    put(u, req('wall', -23, 18, 0));
    for (const z of [17, 19, 21]) {
      put(u, req('wall', -26, z, 1));
      put(u, req('wall', -20, z, 1));
    }
    for (const z of [19, 21]) {
      put(u, req('wall', -24, z, 1));
      put(u, req('wall', -22, z, 1));
    }
    for (const p of [{ x: -25, z: 20 }, { x: -21, z: 20 }, { x: -23, z: 17 }]) {
      for (let level = 0; level < 3; level++) expect(detectRoofOutline(u, ME, p, level), `U at ${p.x},${p.z}`).toBeNull();
      expect(roofTargetAt(u, ME, [p])?.outline).toBeUndefined();
    }
    // A rectangle house with an L-shaped partition inside: the rectangle (a room in the corner, not a notch).
    const rect = new PieceIndex();
    const L: LShape = { x0: -26, z0: 16, w: 8, d: 6, outline: [0, 4, 2] };
    buildL(rect, L);
    put(rect, req('wall', -21, 22, 0));
    put(rect, req('wall', -19, 22, 0));
    put(rect, req('wall', -18, 21, 1));
    expect(detectRoofOutline(rect, ME, spots(L).wingA, 0)).toBeNull();
    expect(roofTargetAt(rect, ME, [spots(L).wingA])).toEqual({ x: -22, z: 19, sx: 8, sz: 6, level: 1 });
    // An L with a wall across between its wings: two rooms, roofed one by one.
    const split = new PieceIndex();
    buildL(split, L);
    put(split, req('wall', -25, 20, 0));
    put(split, req('wall', -23, 20, 0));
    expect(detectRoofOutline(split, ME, spots(L).wingA, 0)).toBeNull();
    expect(roofTargetAt(split, ME, [spots(L).wingA])?.outline).toBeUndefined();
  });

  it('an L already half roofed the old way (two rectangle roofs) keeps the rectangle tool for its other wing', () => {
    const L: LShape = { x0: -26, z0: 16, w: 8, d: 6, outline: [0, 4, 2] };
    const ix = new PieceIndex();
    buildL(ix, L);
    // Wing A: x -26..-18, z 16..20 (ridge along X).
    const wingA = roofSpanAt(ix, ME, [spots(L).wingA])!;
    expect(wingA).toEqual({ x: -22, z: 18, sx: 8, sz: 4, level: 1 });
    const a = fitRoof(wingA, 1, 'gable', 1, VARIANT, ctx(ix));
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    ix.add({ id: 'wingA', kind: 'house_roof', x: a.x, z: a.z, rot: a.rot, level: a.level, y: a.y, ownerId: ME, params: a.params! });
    // The other wing: exactly what the rectangle tool offered before.
    const b = roofTargetAt(ix, ME, [spots(L).wingB]);
    expect(b?.outline).toBeUndefined();
    expect(b).toEqual(roofSpanAt(ix, ME, [spots(L).wingB]));
  });
});

describe('L roofs: support per outline edge', () => {
  const L: LShape = { x0: -26, z0: 16, w: 8, d: 6, outline: [2, 4, 2] };
  const params = { w: 8, d: 6, style: 'gable', pitch: 1, outline: L.outline };
  const roofReq = (level = 1) => ({ kind: 'house_roof', variant: VARIANT, x: L.x0 + 4, z: L.z0 + 3, rot: 0, level, params });
  it('one side open (a porch, any of the six): still one L roof; two open: refused, naming them', () => {
    for (let open = 0; open < 6; open++) {
      const ix = new PieceIndex();
      buildL(ix, L, { skip: [open], kindAt: () => 'wall' });
      expect(validatePlacement(roofReq(), ctx(ix)).ok, `edge ${open} open`).toBe(true);
      const sp = spots(L);
      expect(roofTargetAt(ix, ME, [sp.corner]), `edge ${open} open`).toEqual(spanOf(L));
    }
    const ix = new PieceIndex();
    buildL(ix, L, { skip: [0, 2], kindAt: () => 'wall' });
    const r = validatePlacement(roofReq(), ctx(ix));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('unsupported');
      expect(refusalText(r.reason, r.label)).toMatch(/^An L roof needs your walls on five of its six sides — the (north|south|west|east)( and (north|south|west|east))? sides? (is|are) open$/);
    }
    expect(detectRoofOutline(ix, ME, spots(L).corner, 0)).toBeNull();
  });
  it('rests on your own walls only (someone else’s walls along an edge do not count)', () => {
    const ix = new PieceIndex();
    buildL(ix, L, { owner: (e) => (e === 1 || e === 3 ? OTHER : ME), kindAt: () => 'wall' });
    const r = validatePlacement(roofReq(), ctx(ix));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('not_your_support');
    expect(detectRoofOutline(ix, ME, spots(L).corner, 0)).toBeNull();
    // With one of the six someone else's it rests on the other five (and only on yours).
    const one = new PieceIndex();
    buildL(one, L, { owner: (e) => (e === 3 ? OTHER : ME), kindAt: () => 'wall' });
    const ok = validatePlacement(roofReq(), ctx(one));
    expect(ok.ok).toBe(true);
    const sup = supportsOf(one, { ...roofReq(), kind: 'house_roof', params: roofParamsString({ ...params, style: 'gable', pitch: 1 }) });
    expect(sup.length).toBeGreaterThan(0);
    // Every wall along the outline holds it (the notch walls included), none of the other owner's counts for the rule.
    const outlineWalls = [...one.all()].filter((q) => q.level === 0);
    expect(sup.length).toBe(outlineWalls.length);
  });
  it('supportsOf finds the walls along all six edges — the notch walls too — and not a partition inside', () => {
    const ix = new PieceIndex();
    const walls = buildL(ix, L, { kindAt: () => 'wall' });
    // A partition standing inside wing A (which runs the full width, z from the notch to the far side).
    const part = put(ix, req('wall', L.x0 + 1, L.z0 + 4, 1));
    const sup = supportsOf(ix, { kind: 'house_roof', x: L.x0 + 4, z: L.z0 + 3, rot: 0, level: 1, params: roofParamsString({ ...params, style: 'gable', pitch: 1 }) });
    expect(new Set(sup.map((q) => q.id))).toEqual(new Set(walls.map((q) => q.id)));
    expect(sup.some((q) => q.id === part.id)).toBe(false);
  });
});

/** parseRoofParams as it was in cycle 04 (frozen copy): rectangle params must read exactly as before. */
function legacyParse(v: unknown) {
  let o: unknown = v;
  if (typeof v === 'string') {
    try {
      o = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const { minSpan, maxSpan } = CONFIG.building.roof;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= minSpan && n <= maxSpan;
  if (!ok(r.w) || !ok(r.d)) return null;
  const style = r.style ?? r.s;
  if (style !== 'gable' && style !== 'hip') return null;
  const pitch = r.pitch ?? r.p;
  if (pitch !== 0 && pitch !== 1) return null;
  const over = r.overhang ?? r.o ?? ROOF_OVERHANG;
  if (typeof over !== 'number' || !ROOF_OVERHANGS.includes(over)) return null;
  return { w: r.w, d: r.d, style, pitch, overhang: over };
}
function legacyString(r: { w: number; d: number; style: string; pitch: number; overhang?: number }): string {
  const o = r.overhang ?? ROOF_OVERHANG;
  return JSON.stringify({ w: r.w, d: r.d, s: r.style, p: r.pitch, ...(o !== ROOF_OVERHANG ? { o } : {}) });
}

describe('L roofs: params', () => {
  let s = 1234567;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const JUNK: unknown[] = [0, 1, 2, 3, 4, -1, 0.5, 1.5, 2, 6, 12, 99, NaN, Infinity, '1', null, true, [], {}, [1], 'x', 1e9, -0];
  it('round-trips: object → stored string → the same params; the tool’s and the server’s forms agree', () => {
    for (const [w, d, a, b] of [[8, 6, 4, 2], [6, 8, 2, 4], [12, 12, 10, 10], [4, 4, 2, 2], [5, 7, 3, 3]] as const)
      for (const q of [0, 1, 2, 3] as const)
        for (const o of ROOF_OVERHANGS) {
          const r = parseRoofParams({ w, d, style: 'hip', pitch: 0, overhang: o, outline: [q, a, b] })!;
          expect(r, `${w}x${d} ${a},${b}`).not.toBeNull();
          const str = roofParamsString(r);
          expect(parseRoofParams(str)).toEqual(r);
          expect(roofParamsString(parseRoofParams(str)!)).toBe(str);
          // Short keys (as the client sends them back from a stored string) read the same.
          expect(parseRoofParams(JSON.parse(str))).toEqual(r);
        }
    expect(roofParamsString({ w: 8, d: 6, style: 'gable', pitch: 1, outline: [3, 4, 2] })).toBe('{"w":8,"d":6,"s":"gable","p":1,"l":[3,4,2]}');
  });
  it('fuzzed malformed outlines are refused (never thrown), and only real Ls with wings ≥ 2 m pass', () => {
    let passed = 0;
    for (let i = 0; i < 5000; i++) {
      const w = pick([2, 3, 4, 6, 8, 12, 13, 0, 'x']);
      const d = pick([2, 3, 4, 6, 8, 12, 13, 1.5]);
      const l = rnd() < 0.15 ? pick(JUNK) : rnd() < 0.1 ? [pick(JUNK), pick(JUNK), pick(JUNK), pick(JUNK)].slice(0, Math.floor(rnd() * 5)) : [pick(JUNK), pick(JUNK), pick(JUNK)];
      const raw = rnd() < 0.5 ? { w, d, style: 'gable', pitch: 1, outline: l } : JSON.stringify({ w, d, s: 'hip', p: 0, l });
      let r: ReturnType<typeof parseRoofParams> = null;
      expect(() => (r = parseRoofParams(raw))).not.toThrow();
      const got = r as ReturnType<typeof parseRoofParams>;
      if (!got) continue;
      passed++;
      const [q, a, b] = got.outline!;
      expect([0, 1, 2, 3]).toContain(q);
      expect(Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= 1).toBe(true);
      expect(got.w - a).toBeGreaterThanOrEqual(CONFIG.building.roof.minSpan);
      expect(got.d - b).toBeGreaterThanOrEqual(CONFIG.building.roof.minSpan);
      // Placed, it validates by the ordinary rules (no throw), whatever it is over.
      expect(() => validatePlacement({ kind: 'house_roof', variant: VARIANT, x: -22, z: 16, rot: 0, level: 1, params: got }, ctx(new PieceIndex()))).not.toThrow();
    }
    expect(passed).toBeGreaterThan(0);
    for (const bad of [[0, 0, 2], [0, 7, 2], [4, 2, 2], [0, 2.5, 2], [0, 2, 2, 2], '0,2,2', { q: 0, a: 2, b: 2 }, [0, 2, 5]]) expect(parseRoofParams({ w: 8, d: 6, style: 'gable', pitch: 1, outline: bad }), JSON.stringify(bad)).toBeNull();
    // Each wing at least as long as it is wide (a fat block with a tab is no L).
    expect(parseRoofParams({ w: 4, d: 10, style: 'gable', pitch: 1, outline: [0, 2, 2] })).toBeNull();
  });
  it('rectangle params read, store and validate exactly as before (frozen cycle 04 parser; no migration)', () => {
    for (let i = 0; i < 3000; i++) {
      const raw: Record<string, unknown> = { w: pick([1, 2, 3, 4.5, 6, 12, 13, '4']), d: pick([2, 5, 12, 0]) };
      if (rnd() < 0.5) raw.style = pick(['gable', 'hip', 'flat', 1]);
      else raw.s = pick(['gable', 'hip', null]);
      if (rnd() < 0.5) raw.pitch = pick([0, 1, 2, '1']);
      else raw.p = pick([0, 1]);
      if (rnd() < 0.5) raw[rnd() < 0.5 ? 'overhang' : 'o'] = pick([...ROOF_OVERHANGS, 0.3, -1]);
      const v = rnd() < 0.5 ? raw : JSON.stringify(raw);
      const now = parseRoofParams(v);
      expect(now, JSON.stringify(v)).toEqual(legacyParse(v));
      if (now) {
        expect(now.outline).toBeUndefined();
        expect(roofParamsString(now)).toBe(legacyString(now));
      }
    }
    // A rectangle roof's parts are its footprint; its edges rule (3 of 4) is unchanged.
    const p = { kind: 'house_roof' as const, x: -22, z: 16, rot: 1, params: '{"w":4,"d":6,"s":"hip","p":0}' };
    expect(footprintPartsOf(p)).toEqual([footprintOf(p)]);
    expect(roofOutlineEdges(p)).toEqual([]);
  });
});

const areaOf = (r: Rect) => (r.maxX - r.minX) * (r.maxZ - r.minZ);
function roofL(ix: PieceIndex, s: LShape, style: 'gable' | 'hip' = 'gable'): PieceLike {
  const res = fitRoof(spanOf(s), 0, style, 1, VARIANT, ctx(ix));
  if (!res.ok) throw new Error(`L roof refused: ${refusalText(res.reason, res.label)}`);
  const p: PieceLike = { id: `roof${++seq}`, kind: 'house_roof', x: res.x, z: res.z, rot: res.rot, level: res.level, y: res.y, ownerId: ME, params: res.params! };
  ix.add(p);
  return p;
}

describe('L roofs: the notch is not roofed', () => {
  it('footprintPartsOf: two disjoint rectangles whose union is the L', () => {
    for (const s of shapes()) {
      const ix = new PieceIndex();
      buildL(ix, s);
      const roof = roofL(ix, s);
      const parts = footprintPartsOf(roof);
      expect(parts.length).toBe(2);
      expect(parts[0]!.maxX <= parts[1]!.minX || parts[1]!.maxX <= parts[0]!.minX || parts[0]!.maxZ <= parts[1]!.minZ || parts[1]!.maxZ <= parts[0]!.minZ, name(s)).toBe(true);
      expect(areaOf(parts[0]!) + areaOf(parts[1]!)).toBe(s.w * s.d - s.outline[1] * s.outline[2]);
      // The bounding box stays the footprint (index, range, picking).
      expect(footprintOf(roof)).toEqual({ minX: s.x0, maxX: s.x0 + s.w, minZ: s.z0, maxZ: s.z0 + s.d });
      const n = spots(s).notch;
      expect(parts.some((r) => n.x > r.minX && n.x < r.maxX && n.z > r.minZ && n.z < r.maxZ)).toBe(false);
    }
  });
  it('enclosureAt: null in the notch (outside the L), the L room inside each wing', () => {
    for (const s of shapes()) {
      const ix = new PieceIndex();
      buildL(ix, s);
      const roof = roofL(ix, s, s.outline[0] % 2 ? 'hip' : 'gable');
      const sp = spots(s);
      expect(enclosureAt(ix, sp.notch), `${name(s)} notch`).toBeNull();
      // Standing just outside a notch wall, in the notch.
      const [q, a, b] = s.outline;
      const [sx, sz] = SIGN[q]!;
      const inner = { x: s.x0 + s.w / 2 + (sx * s.w) / 2 - sx * a, z: s.z0 + s.d / 2 + (sz * s.d) / 2 - sz * b };
      expect(enclosureAt(ix, { x: inner.x + sx * 0.6, z: inner.z + sz * 1.2 }), `${name(s)} by the notch wall`).toBeNull();
      for (const p of [sp.wingA, sp.wingB, sp.corner]) {
        const e = enclosureAt(ix, p)!;
        expect(e, `${name(s)} at ${p.x},${p.z}`).not.toBeNull();
        expect(e.kind).toBe('roofed');
        expect(e.parts).toEqual(footprintPartsOf(roof));
        expect(e.above).toContain(roof.id);
        // Every wall of the L is on its outline (notch walls with their normals pointing into the notch).
        expect(e.walls.length).toBe([...ix.all()].filter((w) => w.level === 0).length);
        expect(e.inner).toEqual([]);
      }
    }
  });
  it('houseFor: an L under one roof is a home, with the doorway on any of its outer walls', () => {
    for (const s of shapes().slice(0, 4)) {
      for (let edge = 0; edge < 6; edge++) {
        const ix = new PieceIndex();
        const walls = buildL(ix, s, { kindAt: (e, k) => (e === edge && k === 0 ? 'doorway' : 'wall') });
        const roof = roofL(ix, s);
        const door = walls.find((w) => w.kind === 'doorway')!;
        const r = checkHouse([...ix.all()], door.id);
        expect(r.ok, `${name(s)} door on edge ${edge}: ${r.ok ? '' : r.reason}`).toBe(true);
        if (!r.ok) continue;
        expect(r.house.roofPieceIds).toEqual([roof.id]);
        expect(r.house.doorPieceId).toBe(door.id);
        expect(r.house.parts.length).toBe(2);
        expect(r.house.wallPieceIds.length).toBe(walls.length);
        // From any wall of it, the same house.
        for (const w of walls) expect(checkHouse([...ix.all()], w.id).ok).toBe(true);
      }
    }
  });
  it('roof clash rule: a roof over a hut in the notch is fine; one over most of the L is not', () => {
    const s: LShape = { x0: -26, z0: 16, w: 8, d: 6, outline: [0, 4, 2] };
    const ix = new PieceIndex();
    buildL(ix, s);
    roofL(ix, s);
    // A hut filling the notch (x -22..-18, z 20..22): its own two outer walls, the L's notch walls on the other sides.
    for (const x of [-21, -19]) put(ix, req('wall', x, 22, 0));
    put(ix, req('wall', -18, 21, 1));
    const hut = { kind: 'house_roof', variant: VARIANT, x: -20, z: 21, rot: 1, level: 1, params: { w: 2, d: 4, style: 'gable', pitch: 1 } };
    const r = validatePlacement(hut, ctx(ix));
    expect(r.ok, r.ok ? '' : `${r.reason} ${r.label ?? ''}`).toBe(true);
    // Over the bounding box (as one rectangle roof would be): it overlaps the L almost wholly.
    const big = validatePlacement({ kind: 'house_roof', variant: VARIANT, x: -22, z: 19, rot: 1, level: 1, params: { w: 6, d: 8, style: 'gable', pitch: 1 } }, ctx(ix));
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.reason).toBe('overlap');
  });
});

describe('L roofs on a slope', () => {
  it('a propped L (its walls on one stone foundation level): one roof, one level, a home', () => {
    // Scan the rolling ground of Cove Meadow for a site where a whole 8 x 6 L stands propped.
    let found: { ix: PieceIndex; s: LShape; walls: PieceLike[]; rise: number } | null = null;
    for (let dx = 0; dx <= 8 && !found; dx += 2)
      for (let dz = 0; dz <= 8 && !found; dz += 2) {
        const s: LShape = { x0: -58 + dx, z0: 34 + dz, w: 8, d: 6, outline: [1, 4, 2] };
        const rise = groundRange({ minX: s.x0, maxX: s.x0 + s.w, minZ: s.z0, maxZ: s.z0 + s.d });
        if (rise.max - rise.min < 0.4) continue;
        const ix = new PieceIndex();
        try {
          const walls = buildL(ix, s);
          found = { ix, s, walls, rise: rise.max - rise.min };
        } catch {
          // Not this site (too steep, or something in the way).
        }
      }
    expect(found, 'a sloped site for an L').not.toBeNull();
    const { ix, s, walls, rise } = found!;
    expect(rise).toBeGreaterThan(0.4);
    expect(new Set(walls.map((w) => w.y)).size, 'every wall on one level').toBe(1);
    const span = roofTargetAt(ix, ME, [spots(s).corner]);
    expect(span).toEqual(spanOf(s));
    const roof = roofL(ix, s);
    expect(roof.y).toBeCloseTo(walls[0]!.y + CONFIG.building.storeyHeight, 6);
    const door = walls.find((w) => w.kind === 'doorway')!;
    expect(checkHouse([...ix.all()], door.id).ok).toBe(true);
  });
});
