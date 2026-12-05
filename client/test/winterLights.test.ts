/**
 * Cycle 08w, Brief WL (+ amendment A1: the fountain tree): the Town Square's winter decorations are
 * decoration only. Constraints 1-2 (no collision / world change; strands above head height; every part
 * below that inside its host's footprint), per-tier caps, the square's radius, determinism, colours, the
 * tree inside the fountain's footprint, and the shared tree module BL reuses.
 */
import { describe, expect, it } from 'vitest';
import { COLLIDERS, DECOR, FOUNTAIN, INTERACTABLES, getLocation, groundHeight, isWalkable } from '@elsewhere/shared';
import { FESTIVE_TREE, addFestiveTree, festiveStarRays, festiveTreeBulbs, festiveTreeMaxRadius, festiveTreeRadiusAt, festiveTreeShape, festiveTreeTriangles } from '../src/world/festiveTree.js';
import { GeoBuilder } from '../src/world/geom.js';
import {
  BULB_TRIANGLES,
  SQUARE_TREE,
  STRAND_CLEARANCE,
  WL_CAPS,
  buildWinterLightsGeometry,
  strandAt,
  triangleCount,
  treeGlowLift,
  TREE_GLOW,
  winterLightsLayout,
  type WlTier,
} from '../src/world/winterLightsLayout.js';

const TIERS: WlTier[] = ['high', 'phone', 'safe'];

/** FNV-1a of a JSON string (same fingerprint shape as server/src/http/api.ts worldDataHash). */
function fnv(src: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}
const r = (n: number) => Math.round(n * 1000) / 1000;

describe('Brief WL: winter lights layout', () => {
  it('constraint 1: COLLIDERS, INTERACTABLES and DECOR are the values at 0deacf8 (the layout reads them, never changes them)', () => {
    // Fingerprints recorded at 0deacf8 (and 8aaa901, which does not touch shared/src/world).
    const before = {
      colliders: fnv(JSON.stringify(COLLIDERS.map((c) => (c.shape === 'circle' ? [c.id, r(c.x), r(c.z), r(c.radius)] : [c.id, r(c.x), r(c.z), r(c.halfWidth), r(c.halfDepth), r(c.yaw)])))),
      interactables: fnv(JSON.stringify(INTERACTABLES.map((i) => [i.id, r(i.position.x), r(i.position.z), i.radius ?? null]))),
      decor: fnv(JSON.stringify(DECOR.map((d) => [d.id, r(d.position.x), r(d.position.z), r(d.yaw), d.shape]))),
      counts: [COLLIDERS.length, INTERACTABLES.length, DECOR.length],
    };
    for (const t of TIERS) winterLightsLayout(t);
    buildWinterLightsGeometry(winterLightsLayout('high'));
    const after = {
      colliders: fnv(JSON.stringify(COLLIDERS.map((c) => (c.shape === 'circle' ? [c.id, r(c.x), r(c.z), r(c.radius)] : [c.id, r(c.x), r(c.z), r(c.halfWidth), r(c.halfDepth), r(c.yaw)])))),
      interactables: fnv(JSON.stringify(INTERACTABLES.map((i) => [i.id, r(i.position.x), r(i.position.z), i.radius ?? null]))),
      decor: fnv(JSON.stringify(DECOR.map((d) => [d.id, r(d.position.x), r(d.position.z), r(d.yaw), d.shape]))),
      counts: [COLLIDERS.length, INTERACTABLES.length, DECOR.length],
    };
    expect(after).toEqual(before);
    expect(before).toEqual(BASE_FINGERPRINT);
  });

  it('constraint 2: every strand point is ≥ 2.8 m above groundHeight (cords and the bulbs hanging from them)', () => {
    const L = winterLightsLayout('high');
    expect(L.strands.length).toBe(10);
    let worst = Infinity;
    for (const s of L.strands) {
      for (let i = 0; i <= 400; i++) {
        const p = strandAt(s, i / 400);
        const c = p.y - 0.014 - groundHeight(p.x, p.z);
        worst = Math.min(worst, c);
        expect(c).toBeGreaterThanOrEqual(STRAND_CLEARANCE);
      }
    }
    for (const b of L.bulbs.filter((b) => b.group === 'posts' || b.group === 'canopy')) {
      const c = b.y - b.sy - groundHeight(b.x, b.z);
      worst = Math.min(worst, c);
      expect(c).toBeGreaterThanOrEqual(STRAND_CLEARANCE);
    }
    console.log(`[winterLights] lowest strand point / strand bulb: ${worst.toFixed(2)} m above the ground`);
  });

  it('constraint 2: every part below the clearance sits inside its host footprint (+0.05 m)', () => {
    const cart = DECOR.find((d) => d.id === 'decor_flower_cart')!;
    for (const t of TIERS) {
      const L = winterLightsLayout(t);
      const hosts = new Set(L.parts.map((p) => p.host));
      expect([...hosts].sort()).toEqual(['decor_flower_cart', 'fountain', 'light_square_1', 'light_square_2', 'light_square_3', 'light_square_4', 'light_square_5']);
      for (const p of L.parts) {
        if (p.y0 - groundHeight(p.x, p.z) >= STRAND_CLEARANCE) continue;
        if (p.host === 'fountain') {
          expect(Math.hypot(p.x - FOUNTAIN.position.x, p.z - FOUNTAIN.position.z) + p.r, `${t} ${p.label}`).toBeLessThanOrEqual(FOUNTAIN.basinRadius + 0.05);
        } else if (p.host === 'decor_flower_cart') {
          if (cart.shape.type !== 'box') throw new Error('cart is not a box');
          const dx = p.x - cart.position.x;
          const dz = p.z - cart.position.z;
          const c = Math.cos(cart.yaw);
          const s = Math.sin(cart.yaw);
          const lx = dx * c - dz * s;
          const lz = dx * s + dz * c;
          expect(Math.abs(lx) + p.r, `${t} cart ${p.label} x`).toBeLessThanOrEqual(cart.shape.halfWidth + 0.05);
          expect(Math.abs(lz) + p.r, `${t} cart ${p.label} z`).toBeLessThanOrEqual(cart.shape.halfDepth + 0.05);
        } else {
          const col = COLLIDERS.find((c) => c.id === `col_${p.host}`)!;
          expect(col.shape).toBe('circle');
          if (col.shape !== 'circle') continue;
          expect(Math.hypot(p.x - col.x, p.z - col.z) + p.r, `${t} ${p.host} ${p.label}`).toBeLessThanOrEqual(col.radius + 0.05);
        }
      }
    }
  });

  it('A1: the tree, its deck and its star stand inside the fountain basin; nothing of it is over walkable ground', () => {
    const L = winterLightsLayout('high');
    const tree = L.parts.find((p) => p.label === 'tree')!;
    const deck = L.parts.find((p) => p.label === 'deck')!;
    expect(tree.r).toBeLessThan(FOUNTAIN.basinRadius - 0.4);
    expect(deck.r).toBeLessThan(FOUNTAIN.basinRadius);
    const H = tree.y1 - (tree.y0 - (L.tree.baseY - groundHeight(L.tree.x, L.tree.z)));
    expect(L.tree.height).toBe(SQUARE_TREE.height);
    // 6-7 m from the ground to the tip of the star.
    const tip = L.tree.baseY + L.tree.height - groundHeight(FOUNTAIN.position.x, FOUNTAIN.position.z);
    expect(tip).toBeGreaterThanOrEqual(6);
    expect(tip).toBeLessThanOrEqual(7.2);
    void H;
    // Every tree / deck / star point's ground projection is in the fountain's collider (not walkable).
    for (const p of L.parts.filter((x) => x.host === 'fountain')) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = p.x + Math.cos(a) * p.r;
        const z = p.z + Math.sin(a) * p.r;
        expect(isWalkable({ x, z }), `${p.label} edge at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(false);
      }
    }
    // The star tops the tree; the garland is on the foliage.
    const star = L.bulbs.filter((b) => b.group === 'star');
    expect(star.length).toBe(6);
    expect(Math.max(...star.map((b) => b.y))).toBeGreaterThan(L.tree.baseY + festiveTreeShape(SQUARE_TREE.height).apex);
    expect(L.bulbs.filter((b) => b.group === 'tree').length).toBeGreaterThanOrEqual(20);
  });

  it('bulbs and halos per tier within the caps; phone is every other bulb; star kept on every tier', () => {
    const counts: Record<string, unknown> = {};
    for (const t of TIERS) {
      const L = winterLightsLayout(t);
      expect(L.bulbs.length, t).toBeLessThanOrEqual(WL_CAPS[t].bulbs);
      expect(L.halos.length, t).toBeLessThanOrEqual(WL_CAPS[t].halos);
      expect(L.bulbs.filter((b) => b.group === 'star').length).toBe(6);
      counts[t] = { bulbs: L.bulbs.length, halos: L.halos.length, groups: Object.fromEntries(['posts', 'canopy', 'rim', 'tree', 'star'].map((g) => [g, L.bulbs.filter((b) => b.group === g).length])) };
    }
    const high = winterLightsLayout('high').bulbs.filter((b) => b.group !== 'star').length;
    const phone = winterLightsLayout('phone').bulbs.filter((b) => b.group !== 'star').length;
    expect(phone).toBeLessThanOrEqual(Math.ceil(high / 2) + 5);
    console.log('[winterLights] bulbs', JSON.stringify(counts));
  });

  it('triangles per tier within the budget (merged geometry + bulbs × 20 + halos × 2)', () => {
    const out: Record<string, number> = {};
    for (const t of TIERS) {
      const L = winterLightsLayout(t);
      const solid = triangleCount(buildWinterLightsGeometry(L));
      const total = solid + L.bulbs.length * BULB_TRIANGLES + L.halos.length * 2;
      out[`${t}.solid`] = solid;
      out[`${t}.total`] = total;
      expect(total, t).toBeLessThanOrEqual(WL_CAPS[t].triangles);
    }
    console.log('[winterLights] triangles', JSON.stringify(out));
  });

  it("the tree's night glow lifts only its needles (not the cords, deck or parcels), most near the bulbs", () => {
    for (const t of TIERS) {
      const L = winterLightsLayout(t);
      const geo = buildWinterLightsGeometry(L);
      const g = treeGlowLift(geo, L);
      const col = geo.attributes.color!;
      expect(g.index.length, t).toBeGreaterThan(100);
      for (let k = 0; k < g.index.length; k++) {
        const i = g.index[k]!;
        expect(col.getY(i)).toBeGreaterThan(col.getX(i)); // green needles only
        expect(g.lift[k]).toBeGreaterThanOrEqual(TREE_GLOW.all - 1e-6);
        expect(g.lift[k]).toBeLessThanOrEqual(TREE_GLOW.all + TREE_GLOW.nearBulb + 1e-6);
      }
      expect(Math.max(...g.lift)).toBeGreaterThan(TREE_GLOW.all + TREE_GLOW.nearBulb * 0.5);
      expect(g.start).toBe(g.index[0]);
      expect(g.end).toBe(g.index[g.index.length - 1]! + 1);
    }
  });

  it('every bulb is within the Town Square radius + 1 m', () => {
    const sq = getLocation('town_square');
    for (const t of TIERS) for (const b of winterLightsLayout(t).bulbs) expect(Math.hypot(b.x - sq.center.x, b.z - sq.center.z)).toBeLessThanOrEqual(sq.radius + 1);
  });

  it('deterministic: the same layout and geometry twice', () => {
    for (const t of TIERS) {
      const a = winterLightsLayout(t);
      const b = winterLightsLayout(t);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      const ga = buildWinterLightsGeometry(a).attributes.position!.array;
      const gb = buildWinterLightsGeometry(b).attributes.position!.array;
      expect(Array.from(ga)).toEqual(Array.from(gb));
    }
  });

  it('colours: warm white between the posts; warm, red, green and gold on the canopy and tree; a gold star; no blue-white', () => {
    const L = winterLightsLayout('high');
    const set = (g: string) => new Set(L.bulbs.filter((b) => b.group === g).map((b) => b.color));
    expect([...set('posts')]).toEqual(['#ffc77a']);
    expect([...set('canopy')].sort()).toEqual([...FESTIVE_TREE.bulbs].sort());
    expect([...set('tree')].sort()).toEqual([...FESTIVE_TREE.bulbs].sort());
    expect([...set('star')]).toEqual([FESTIVE_TREE.star]);
    for (const b of L.bulbs) {
      const n = parseInt(b.color.slice(1), 16);
      const [R, G, B] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      expect(B >= Math.max(R, G) - 8, `${b.group} ${b.color} is blue / blue-white`).toBe(false);
    }
  });
});

describe('A1: festiveTree.ts (shared with the buildable holiday tree)', () => {
  it('scales with the height; the foliage is widest at the bottom and narrows to the apex', () => {
    for (const h of [1.6, 6]) {
      const s = festiveTreeShape(h);
      expect(s.height).toBe(h);
      expect(s.star.y + s.star.r).toBeCloseTo(h, 5);
      expect(festiveTreeMaxRadius(s)).toBeCloseTo(FESTIVE_TREE.baseRadius * h, 5);
      let prev = Infinity;
      for (let y = s.foliageY0 + 0.01; y < s.apex; y += h / 50) {
        const r = festiveTreeRadiusAt(s, y);
        expect(r).toBeGreaterThan(0);
        expect(r).toBeLessThanOrEqual(prev + 0.6 * h); // tiers overlap; never wider than the base lip
        prev = r;
      }
      expect(festiveTreeRadiusAt(s, s.apex + 0.01)).toBe(0);
    }
  });

  it('geometry triangles match festiveTreeTriangles for every detail; bulbs on the surface; star rays', () => {
    for (const d of ['mini', 'low', 'high'] as const) {
      const B = new GeoBuilder(1);
      addFestiveTree(B, 1.6, { detail: d });
      expect(triangleCount(B.build().get('solid')!), d).toBe(festiveTreeTriangles(d));
    }
    const s = festiveTreeShape(1.6);
    const bulbs = festiveTreeBulbs(1.6, 20);
    expect(bulbs.length).toBe(20);
    for (const b of bulbs) {
      const rr = Math.hypot(b.x, b.z);
      expect(rr).toBeGreaterThan(festiveTreeRadiusAt(s, b.y) * 0.9);
      expect(rr).toBeLessThanOrEqual(festiveTreeMaxRadius(s) + 0.05);
    }
    const rays = festiveStarRays(1.6, 0.3);
    expect(rays.length).toBe(6);
    for (const r of rays) expect(Math.hypot(r.x, r.y - s.star.y, r.z)).toBeLessThanOrEqual(s.star.r);
  });
});

/** Fingerprints of the shared world data at 0deacf8 (recorded by this test at 8aaa901). */
const BASE_FINGERPRINT = {
  colliders: 'fc103870',
  // Cycle 10 SD (R7): + the Seed House garden's 7 outdoor stations (colliders and decor unchanged).
  interactables: 'eca15001',
  decor: '3614cdcd',
  counts: [431, 147, 17],
};
