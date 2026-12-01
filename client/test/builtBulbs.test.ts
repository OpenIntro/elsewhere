/**
 * Cycle 08w, Brief BL: the built lights' bulb layout (client/src/build/bulbLayout.ts) and the new pieces'
 * meshes (client/src/build/seasonalMeshes.ts).
 *  - bulbs per kind and per rotation stay within the piece's footprint / mount band;
 *  - caps per tier (2,048 / 512 / 256), nearest to the focus first, deterministic;
 *  - pieces hidden or cut by the built-interior cutaway give no bulbs;
 *  - per-piece mesh caps (triangles and bulbs) and buckets (no new material: solid / glow only).
 */
import { describe, expect, it } from 'vitest';
import { PIECES, WALL_HALF, footprintOf, type PieceKind } from '@elsewhere/shared';
import { BULB_CAPS, BULB_KINDS, BULB_TRIS, FESTIVE_MIX, bulbBrightness, bulbLevel, bulbSpots, layoutBulbs, type BulbPiece } from '../src/build/bulbLayout.js';
import { templateFor, templateTriangles } from '../src/build/meshes.js';
import { GLOW_AT } from '../src/build/meshes2.js';
import { FESTIVE_TREE, festiveStarRays, festiveTreeBulbs } from '../src/world/festiveTree.js';

const NEW_KINDS = ['string_lights', 'wall_lantern', 'wreath', 'holiday_tree', 'snowman'] as const;
const TOL = 0.035;

describe('bulb spots per kind', () => {
  it('counts: string lights 10, wreath 8, holiday tree 20 (14 garland + the star\'s 6); lantern and snowman none (the lantern is a lamp)', () => {
    for (const v of PIECES.string_lights.variants) expect(bulbSpots('string_lights', v.id)).toHaveLength(10);
    for (const v of PIECES.wreath.variants) expect(bulbSpots('wreath', v.id)).toHaveLength(8);
    for (const v of PIECES.holiday_tree.variants) expect(bulbSpots('holiday_tree', v.id)).toHaveLength(20);
    expect(bulbSpots('wall_lantern', 'iron')).toHaveLength(0);
    expect(bulbSpots('snowman', 'tophat')).toHaveLength(0);
    expect([...BULB_KINDS].sort()).toEqual(['holiday_tree', 'string_lights', 'wreath']);
  });
  it('colours: one colour per plain variant, the festive mix (warm, red, green, gold) cycling, the star gold', () => {
    expect(new Set(bulbSpots('string_lights', 'warm').map((b) => b.color))).toEqual(new Set([PIECES.string_lights.variants[0]!.colors.accent]));
    expect(new Set(bulbSpots('string_lights', 'icy').map((b) => b.color))).toEqual(new Set(['#bfe2ff']));
    expect(new Set(bulbSpots('string_lights', 'festive').map((b) => b.color))).toEqual(new Set(FESTIVE_MIX));
    const tree = bulbSpots('holiday_tree', 'festive');
    const star = tree.filter((b) => b.ray);
    expect(star).toHaveLength(6);
    for (const b of star) expect(b.color).toBe(FESTIVE_TREE.star);
    expect(Math.min(...star.map((b) => b.y))).toBeGreaterThan(Math.max(...tree.filter((b) => !b.ray).map((b) => b.y)));
    // The same garland and star as the Town Square tree's module, on the pot.
    expect(tree.filter((b) => !b.ray).map((b) => [b.x, b.y, b.z])).toEqual(festiveTreeBulbs(1.2, 14, { detail: 'mini', turns: 2.5 }).map((b) => [b.x, 0.3 + b.y, b.z]));
    expect(star.map((b) => b.y)).toEqual(festiveStarRays(1.2).map((r) => 0.3 + r.y));
    for (const b of [...bulbSpots('string_lights', 'festive'), ...tree]) expect(b.color).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('local frame: mount bulbs in their mount band on the wall face; tree bulbs inside the 0.8 m footprint and under 1.6 m', () => {
    for (const kind of ['string_lights', 'wreath'] as const) {
      const m = PIECES[kind].mount!;
      for (const b of bulbSpots(kind, PIECES[kind].variants[1]!.id)) {
        expect(Math.abs(b.x)).toBeLessThanOrEqual(PIECES[kind].w / 2);
        expect(b.y - b.size).toBeGreaterThanOrEqual(m.y0 - 1e-9);
        expect(b.y + b.size).toBeLessThanOrEqual(m.y1 + 1e-9);
        expect(b.z).toBeGreaterThan(WALL_HALF);
        expect(b.z).toBeLessThanOrEqual(WALL_HALF + m.depth + TOL);
      }
    }
    for (const b of bulbSpots('holiday_tree', 'warm')) {
      // The fir is the Town Square tree's shape: its lowest boughs may reach a few cm past the 0.8 m collider box.
      expect(Math.hypot(b.x, b.z) + b.size).toBeLessThanOrEqual(PIECES.holiday_tree.w / 2 + 0.05);
      expect(b.y + b.size).toBeLessThanOrEqual(PIECES.holiday_tree.h);
      expect(b.y).toBeGreaterThan(0.3); // above the pot
    }
  });
  it('every rotation: world bulbs fall inside the placed piece’s footprint (mounts: off the wall face, on the right side)', () => {
    for (const kind of ['string_lights', 'wreath', 'holiday_tree'] as const)
      for (let rot = 0; rot < 4; rot++) {
        const p: BulbPiece = { id: `${kind}${rot}`, kind, variant: PIECES[kind].variants[0]!.id, x: 10, y: 3, z: -6, rot };
        const fp = footprintOf(p);
        const { bulbs } = layoutBulbs([p], { x: 0, z: 0 }, 9999);
        expect(bulbs.length).toBe(bulbSpots(kind, p.variant).length);
        for (const b of bulbs) {
          expect(b.x, `${kind} rot ${rot}`).toBeGreaterThanOrEqual(fp.minX - TOL);
          expect(b.x).toBeLessThanOrEqual(fp.maxX + TOL);
          expect(b.z).toBeGreaterThanOrEqual(fp.minZ - TOL);
          expect(b.z).toBeLessThanOrEqual(fp.maxZ + TOL);
          expect(b.y).toBeGreaterThan(p.y);
        }
      }
  });
});

describe('layoutBulbs: caps, nearest first, the cutaway', () => {
  /** A street of string lights every 2 m along x, 10 bulbs each. */
  const street = (n: number): BulbPiece[] => Array.from({ length: n }, (_, i) => ({ id: `s${String(i).padStart(4, '0')}`, kind: 'string_lights' as const, variant: 'festive', x: i * 2, y: 0, z: 0, rot: 0 }));
  it('caps per tier: 2,048 / 512 / 256, never more', () => {
    expect(BULB_CAPS).toEqual({ high: 2048, phone: 512, safe: 256 });
    const all = street(300); // 3,000 bulbs
    for (const tier of ['high', 'phone', 'safe'] as const) {
      const l = layoutBulbs(all, { x: 0, z: 0 }, BULB_CAPS[tier]);
      expect(l.bulbs).toHaveLength(BULB_CAPS[tier]);
      expect(l.wanted).toBe(3000);
      expect(l.pieces).toBe(300);
    }
    expect(layoutBulbs(street(3), { x: 0, z: 0 }, 256).bulbs).toHaveLength(30);
  });
  it('nearest to the focus first (whole pieces in distance order), deterministic', () => {
    const all = street(100);
    const focus = { x: 120, z: 0 };
    const l = layoutBulbs(all, focus, 256);
    const ids = [...new Set(l.bulbs.map((b) => b.id))];
    expect(ids[0]).toBe('s0060');
    const d = (id: string) => Math.abs(Number(id.slice(1)) * 2 - focus.x);
    for (let i = 1; i < ids.length; i++) expect(d(ids[i]!)).toBeGreaterThanOrEqual(d(ids[i - 1]!));
    // Every chosen piece is nearer than (or as near as) every piece left out.
    const left = all.filter((p) => !ids.includes(p.id));
    expect(Math.max(...ids.slice(0, -1).map(d))).toBeLessThanOrEqual(Math.min(...left.map((p) => d(p.id))));
    expect(layoutBulbs([...all].reverse(), focus, 256)).toEqual(l);
  });
  it('hidden or cut pieces give no bulbs; other kinds give none', () => {
    const all: BulbPiece[] = [...street(3), { id: 'tree', kind: 'holiday_tree', variant: 'warm', x: 1, y: 0, z: 4, rot: 0 }, { id: 'lan', kind: 'wall_lantern', variant: 'iron', x: 0, y: 0, z: 2, rot: 0 }, { id: 'sm', kind: 'snowman', variant: 'woolly', x: 3, y: 0, z: 3, rot: 0 }];
    expect(layoutBulbs(all, { x: 0, z: 0 }, 2048).bulbs).toHaveLength(50);
    const l = layoutBulbs(all, { x: 0, z: 0 }, 2048, new Set(['s0001']), new Set(['tree']));
    expect(l.bulbs).toHaveLength(20);
    expect(new Set(l.bulbs.map((b) => b.id))).toEqual(new Set(['s0000', 's0002']));
    expect(l.pieces).toBe(2);
  });
  it('lit from dusk: dim glass by day, bright at night', () => {
    expect(bulbLevel(0)).toBe(0);
    expect(bulbLevel(0.03)).toBe(0);
    expect(bulbLevel(1)).toBe(1);
    expect(bulbBrightness(0)).toBeLessThan(0.5);
    expect(bulbBrightness(1)).toBeGreaterThan(2);
  });
});

describe('meshes of the new pieces', () => {
  const TRIS: Record<(typeof NEW_KINDS)[number], number> = { string_lights: 300, wall_lantern: 250, wreath: 400, holiday_tree: 700, snowman: 450 };
  it('within the per-piece triangle caps, every variant; only the existing buckets (solid; the lantern’s glass in glow)', () => {
    console.log(`[builtBulbs] triangles per piece: ${NEW_KINDS.map((k) => `${k} ${PIECES[k].variants.map((v) => templateTriangles(templateFor(k, v.id))).join('/')}`).join(', ')}`);
    for (const kind of NEW_KINDS)
      for (const v of PIECES[kind].variants) {
        const t = templateFor(kind as PieceKind, v.id);
        const tris = templateTriangles(t);
        expect(tris, `${kind}:${v.id}`).toBeGreaterThan(20);
        expect(tris, `${kind}:${v.id}`).toBeLessThanOrEqual(TRIS[kind]);
        expect([...t.keys()].sort(), kind).toEqual(kind === 'wall_lantern' ? ['glow', 'solid'] : ['solid']);
      }
  });
  it('the staged scene of the budget (20 string lights, 4 wreaths, 4 trees, 3 lanterns, 3 snowmen) stays within ≤ +12,000 (high) / ≤ +8,000 (phone, safe) triangles', () => {
    const tri = (k: PieceKind, i = 0) => templateTriangles(templateFor(k, PIECES[k].variants[i % PIECES[k].variants.length]!.id));
    const mesh = 20 * tri('string_lights') + 4 * tri('wreath') + 4 * tri('holiday_tree') + 3 * tri('wall_lantern') + [0, 1, 2].reduce((n, i) => n + tri('snowman', i), 0);
    const bulbs = 20 * bulbSpots('string_lights', 'festive').length + 4 * bulbSpots('wreath', 'red').length + 4 * bulbSpots('holiday_tree', 'festive').length;
    const total = { high: mesh + bulbs * BULB_TRIS.high, phone: mesh + bulbs * BULB_TRIS.phone, safe: mesh + bulbs * BULB_TRIS.safe };
    console.log(`[builtBulbs] staged scene: ${mesh} mesh triangles + ${bulbs} bulbs → ${JSON.stringify(total)}`);
    expect(total.high).toBeLessThanOrEqual(12_000);
    expect(total.phone).toBeLessThanOrEqual(8_000);
    expect(total.safe).toBeLessThanOrEqual(8_000);
    expect(bulbs).toBeLessThanOrEqual(BULB_CAPS.safe * 2); // every bulb drawn on high and phone; safe draws the nearest 256
  });
  it('the three snowman looks differ (their hats); within 1.35 m and the 0.7 m footprint', () => {
    const tris = PIECES.snowman.variants.map((v) => templateTriangles(templateFor('snowman', v.id)));
    expect(new Set(tris).size).toBeGreaterThan(1);
    for (const v of PIECES.snowman.variants) {
      const g = templateFor('snowman', v.id).get('solid')!;
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(b.max.y).toBeLessThanOrEqual(PIECES.snowman.h + 0.01);
      expect(b.min.y).toBeGreaterThanOrEqual(-0.05);
      // Stick arms reach a little past the collider, never past the footprint by much.
      expect(Math.max(-b.min.x, b.max.x)).toBeLessThanOrEqual(PIECES.snowman.w / 2 + 0.2);
    }
  });
  it('the lantern glows where its glass is (halo and point light: GLOW_AT, like the garden lamp)', () => {
    const g = GLOW_AT.wall_lantern!;
    const m = PIECES.wall_lantern.mount!;
    expect(g.y).toBeGreaterThan(m.y0);
    expect(g.y).toBeLessThan(m.y1);
    expect(g.z).toBeGreaterThan(WALL_HALF);
    expect(g.z).toBeLessThanOrEqual(WALL_HALF + m.depth);
    const glass = templateFor('wall_lantern', 'iron').get('glow')!;
    glass.computeBoundingBox();
    const c = glass.boundingBox!.getCenter(new (glass.boundingBox!.min.constructor as new () => typeof glass.boundingBox.min)());
    expect(c.y).toBeCloseTo(g.y, 2);
    expect(c.z).toBeCloseTo(g.z, 2);
  });
});
