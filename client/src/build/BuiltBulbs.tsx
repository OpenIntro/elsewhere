/**
 * Brief BL (cycle 08w): the bulbs of built string lights, wreaths and holiday trees — ONE instanced layer
 * with the world's `bulbMaterial` and per-instance colour (the program of Lamps.tsx's bulbs: zero new
 * programs), an icosahedron per bulb on high (20 triangles), an octahedron on phone / safe (8). The layout is pure (bulbLayout.ts): nearest to the
 * camera focus first, at most the tier's cap (high 2,048, phone 512, safe 256); pieces hidden or cut by
 * the built-interior cutaway give none.
 *
 *  - Created lazily: no mesh, no draw call and nothing uploaded until a light piece exists (never in the
 *    world's first frame of a world without them).
 *  - Lit from dusk like the build lamps (env.glow), small coloured glass by day. On `high` a slow per-bulb
 *    twinkle; on `phone` / `safe` no twinkle and colours updated at most 10 times a second, only when the
 *    level moved by more than 0.02.
 *  - Never picked (raycast off), casts and receives no shadow.
 *  - Also hosts the melting snowmen's 0.6 s shrink-and-fade on `high` (sync.ts `meltFx`): one instanced
 *    mesh per melting snowman with the build pieces' own material and attributes (no new program).
 *
 * Read-only `snapshot().builtBulbs = { mounted, count, cap, tier, pieces, wanted, level, drawCalls, melting }`.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { BufferGeometry, Color, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, OctahedronGeometry, Quaternion, Vector3 } from 'three';
import { useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerDebugSection } from '../net/index.js';
import { bulbMaterial } from '../world/materials.js';
import { T } from '../world/geom.js';
import { env } from '../world/env.js';
import { BULB_CAPS, BULB_COLOR_HZ_LOW, BULB_KINDS, bulbBrightness, bulbLevel, layoutBulbs, type BulbLayout } from './bulbLayout.js';
import { pieceMaterial } from './materials.js';
import { templateFor } from './meshes.js';
import { pieces } from './store.js';
import { meltFx } from './sync.js';

/** Brief BL (phone rule: every new mesh casts no shadow): the cycle-08w kinds' build groups cast none. */
export const NO_SHADOW_KINDS: ReadonlySet<string> = new Set(['string_lights', 'wall_lantern', 'wreath', 'holiday_tree', 'snowman']);

/** What BuildLayer's built-interior cutaway knows (its ref is passed in). */
export interface BulbCutaway {
  current: { hidden: ReadonlySet<string>; cut: ReadonlySet<string> };
}

/** The camera focus must move this far before a capped layout is re-chosen (nearest first). */
const REFOCUS_M = 3;
const MELT_MS = 600;
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _c = new Color();

const stats = { mounted: false, count: 0, cap: 0, tier: 'high' as GfxTier, pieces: 0, wanted: 0, level: 0, melting: 0, layouts: 0 };

export function BuiltBulbs({ cutaway }: { cutaway: BulbCutaway }) {
  const tier = useCurrentTier();
  const root = useRef<Group>(null);
  const st = useRef({
    mesh: null as InstancedMesh | null,
    cap: 0,
    layout: null as BulbLayout | null,
    version: -1,
    cutKey: '',
    focus: { x: Number.NaN, z: Number.NaN },
    base: new Float32Array(0),
    colorAt: 0,
    level: -1,
    melts: [] as { mesh: InstancedMesh; at: number; x: number; y: number; z: number; yaw: number }[],
  });
  // An icosahedron per bulb on high (20 triangles), an octahedron (8) on phone / safe (BULB_TRIS).
  const geo = useMemo(() => (tier === 'high' ? new IcosahedronGeometry(1, 0) : new OctahedronGeometry(1, 0)), [tier]);

  useEffect(() => {
    registerDebugSection('builtBulbs', () => ({ ...stats, drawCalls: stats.count > 0 ? 1 : 0 }));
  }, []);

  // A tier change rebuilds the layer at the new cap.
  useEffect(() => {
    const s = st.current;
    return () => {
      if (s.mesh) {
        root.current?.remove(s.mesh);
        s.mesh.dispose();
        s.mesh = null;
      }
      s.version = -1;
      stats.mounted = false;
      stats.count = 0;
    };
  }, [tier]);
  useEffect(() => () => geo.dispose(), [geo]);

  useFrame(() => {
    const s = st.current;
    const cap = BULB_CAPS[tier];
    stats.tier = tier;
    stats.cap = cap;
    const cs = cutaway.current;
    const f = env.focus;
    // Re-layout: pieces changed, the cutaway changed, or (only when capped) the focus moved on.
    const cutKey = s.layout && s.layout.pieces > 0 ? cutKeyOf(cs.hidden, cs.cut) : '';
    const refocus = !!s.layout && s.layout.wanted > s.layout.cap && Math.hypot(f.x - s.focus.x, f.z - s.focus.z) > REFOCUS_M;
    if (s.version !== pieces.version || cutKey !== s.cutKey || refocus) {
      s.version = pieces.version;
      s.focus = { x: f.x, z: f.z };
      s.layout = layoutBulbs(lightPieces(), s.focus, cap, cs.hidden, cs.cut);
      s.cutKey = s.layout.pieces > 0 ? cutKeyOf(cs.hidden, cs.cut) : '';
      stats.layouts++;
      if (s.layout.bulbs.length && (!s.mesh || s.cap !== cap)) {
        // First light piece: create the layer (at the tier's cap; nothing before this).
        if (s.mesh) {
          root.current?.remove(s.mesh);
          s.mesh.dispose();
        }
        const mesh = new InstancedMesh(geo, bulbMaterial, cap);
        mesh.name = 'built-bulbs';
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.raycast = () => undefined;
        mesh.count = 0;
        mesh.setColorAt(0, _c.setRGB(0, 0, 0));
        root.current?.add(mesh);
        s.mesh = mesh;
        s.cap = cap;
        s.base = new Float32Array(cap * 3);
        stats.mounted = true;
      }
      const mesh = s.mesh;
      if (mesh) {
        const bulbs = s.layout.bulbs;
        bulbs.forEach((b, i) => {
          if (b.ray) mesh.setMatrixAt(i, _m.copy(T(b.x, b.y, b.z, b.ray.yaw, 0, b.ray.roll, b.ray.sx, b.ray.sy, b.ray.sz))); // the tree's star (festiveTree.ts)
          else mesh.setMatrixAt(i, _m.compose(_p.set(b.x, b.y, b.z), _q.identity(), _s.setScalar(b.size)));
          _c.set(b.color);
          s.base[i * 3] = _c.r;
          s.base[i * 3 + 1] = _c.g;
          s.base[i * 3 + 2] = _c.b;
        });
        mesh.count = bulbs.length;
        mesh.visible = bulbs.length > 0;
        mesh.instanceMatrix.needsUpdate = true;
        if (bulbs.length) mesh.computeBoundingSphere();
        s.level = -1; // colours follow at once
      }
      stats.pieces = s.layout.pieces;
      stats.wanted = s.layout.wanted;
      stats.count = s.mesh ? s.mesh.count : 0;
    }

    // Colours: the evening level (and a slow twinkle on high).
    const mesh = s.mesh;
    if (mesh && mesh.count) {
      const level = bulbLevel(env.glow);
      stats.level = Math.round(level * 1000) / 1000;
      const now = performance.now();
      const low = tier !== 'high';
      const due = !low || (now - s.colorAt >= 1000 / BULB_COLOR_HZ_LOW && Math.abs(level - s.level) > 0.02) || s.level < 0;
      if (due) {
        s.colorAt = now;
        s.level = level;
        const k = bulbBrightness(level);
        const t = env.time;
        for (let i = 0; i < mesh.count; i++) {
          const tw = !low && level > 0.05 ? 0.86 + 0.14 * Math.sin(t * 1.6 + i * 2.39) : 1;
          mesh.setColorAt(i, _c.setRGB(s.base[i * 3]! * k * tw, s.base[i * 3 + 1]! * k * tw, s.base[i * 3 + 2]! * k * tw));
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    // Melting snowmen (tier high only; sync.ts queues them).
    while (meltFx.length) {
      const m = meltFx.shift()!;
      const solid = templateFor(m.piece.kind, m.piece.variant).get('solid');
      if (!solid || tier !== 'high') continue;
      const g: BufferGeometry = solid.clone();
      g.setAttribute('aFade', new InstancedBufferAttribute(new Float32Array(1), 1));
      g.setAttribute('aCut', new InstancedBufferAttribute(new Float32Array(1), 1));
      const fx = new InstancedMesh(g, pieceMaterial, 1);
      fx.name = 'built-melt';
      fx.castShadow = false;
      fx.raycast = () => undefined;
      fx.frustumCulled = false;
      root.current?.add(fx);
      s.melts.push({ mesh: fx, at: m.at, x: m.piece.x, y: m.piece.y, z: m.piece.z, yaw: (m.piece.rot % 4) * (Math.PI / 2) });
    }
    if (s.melts.length) {
      const now = performance.now();
      s.melts = s.melts.filter((m) => {
        const t = Math.min(1, (now - m.at) / MELT_MS);
        if (t >= 1) {
          root.current?.remove(m.mesh);
          m.mesh.geometry.dispose();
          m.mesh.dispose();
          return false;
        }
        // Slumps (y first), spreads a little and fades (the pieces' dither).
        _q.setFromAxisAngle(_p.set(0, 1, 0), m.yaw);
        m.mesh.setMatrixAt(0, _m.compose(_p.set(m.x, m.y, m.z), _q, _s.set(1 + 0.15 * t, 1 - 0.85 * t, 1 + 0.15 * t)));
        m.mesh.instanceMatrix.needsUpdate = true;
        const fa = m.mesh.geometry.getAttribute('aFade') as InstancedBufferAttribute;
        (fa.array as Float32Array)[0] = t * 0.9;
        fa.needsUpdate = true;
        return true;
      });
    }
    stats.melting = s.melts.length;
  });

  return <group ref={root} name="built-bulbs-layer" />;
}

function* lightPieces() {
  for (const p of pieces.index.all()) if (BULB_KINDS.has(p.kind)) yield p;
}

function cutKeyOf(hidden: ReadonlySet<string>, cut: ReadonlySet<string>): string {
  if (!hidden.size && !cut.size) return '';
  return `${[...hidden].join(',')}|${[...cut].join(',')}`;
}
