/**
 * Cycle 08w (Brief WL + amendment A1): the Town Square dressed for winter while the server says the
 * winter-lights period is on (`useFestive()`, client/src/net/weather.ts): strands of bulbs between the
 * streetlights, a big holiday fir with a star on a deck over the fountain basin and a canopy of lights
 * from it to the streetlights, a ring of bulbs on the fountain's rim, wreaths on the posts and a holiday
 * flower cart. Layout and geometry: winterLightsLayout.ts / festiveTree.ts (pure).
 *
 * Cost (binding budget, brief WL): one InstancedMesh of bulbs (`bulbMaterial` + instanceColor: the lamp
 * bulbs' program), one merged mesh (`solidMaterial`), and on `high` the halos (`makeBillboards(…, 'glow',
 * true, false)`: the lamp halos' program). Zero new programs; no light, no shadow caster, nothing
 * pickable (raycast disabled). On `phone` / `safe` nothing mounts until 2 s after the world's first frame.
 * Outside the period nothing is mounted at all (and everything is disposed when it ends).
 *
 * Lights follow the town clock, not the streetlight toggles: brightness = 0.12 + 0.88 × the eased
 * `lightsShouldBeOn` level (the Cove Meadow lanterns' rule); by day the bulbs are small coloured glass.
 * Twinkle (slow per-bulb sine) on `high` only; on phone/safe instance colours update ≤ 10 Hz and only
 * when the level moved by > 0.02.
 *
 * While the tree stands, `fountainDressing.treeUp` tells Fountain.tsx to hide its water curtains / jets
 * and stage 3's crown effects (they would run through the tree); the basin, the rim, the pool and the
 * fountain's interaction (prompt, panel, ripple) are unchanged.
 *
 * snapshot().winterLights = { mounted, festive, tier, bulbs, halos, drawCalls, triangles, level,
 * brightness, treeUp, tree }.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, type BufferAttribute, type Object3D } from 'three';
import { useCurrentTier, type GfxTier } from '../game/gfxTier.js';
import { registerDebugSection } from '../net/index.js';
import { useFestive } from '../net/weather.js';
import { makeBillboards } from './billboard.js';
import { env } from './env.js';
import { T } from './geom.js';
import { bulbMaterial, solidMaterial } from './materials.js';
import { BULB_TRIANGLES, buildWinterLightsGeometry, fountainDressing, treeGlowLift, triangleCount, winterLightsLayout, type WinterLightsLayout } from './winterLightsLayout.js';

/** Phone / safe: nothing new in the world's first frames. */
export const WL_MOUNT_DELAY_MS = 2000;
/** Phone / safe: instance colour updates at most this often. */
const LOW_TIER_UPDATE_MS = 100;

const noRaycast = (o: Object3D) => {
  o.raycast = () => undefined;
  // Count the calls this mesh issues (snapshot().winterLights.renderedCalls; e2e budget checks).
  o.onAfterRender = () => {
    callsThisFrame++;
  };
};
let callsThisFrame = 0;

/** What snapshot().winterLights reports (written by the mounted layer). */
const report = {
  mounted: false,
  festive: false,
  tier: 'high' as GfxTier,
  bulbs: 0,
  halos: 0,
  drawCalls: 0,
  triangles: 0,
  level: 0,
  brightness: 0,
  mountedAt: 0,
  /** Draw calls the decorations' meshes actually issued in the last rendered frame (all passes). */
  renderedCalls: 0,
  firstFrameAt: 0,
  tree: null as null | { x: number; z: number; baseY: number; height: number },
};
registerDebugSection('winterLights', () => ({ ...report, level: Math.round(report.level * 1000) / 1000, brightness: Math.round(report.brightness * 1000) / 1000, treeUp: fountainDressing.treeUp, tree: report.tree && { ...report.tree } }));

const _c = new Color();
const _base = new Color();

function Decorations({ tier }: { tier: GfxTier }) {
  const built = useMemo(() => {
    const layout: WinterLightsLayout = winterLightsLayout(tier);
    const geo = buildWinterLightsGeometry(layout);
    const solid = new Mesh(geo, solidMaterial);
    solid.name = 'winter-lights-solid';
    solid.castShadow = false;
    solid.receiveShadow = true;
    noRaycast(solid);
    const bulbGeo = new IcosahedronGeometry(1, 0);
    const bulbs = new InstancedMesh(bulbGeo, bulbMaterial, Math.max(1, layout.bulbs.length));
    bulbs.name = 'winter-lights-bulbs';
    const m = new Matrix4();
    layout.bulbs.forEach((b, i) => {
      bulbs.setMatrixAt(i, m.copy(T(b.x, b.y, b.z, b.yaw, 0, b.roll, b.sx, b.sy, b.sz)));
      bulbs.setColorAt(i, _c.set(b.color));
    });
    bulbs.count = layout.bulbs.length;
    bulbs.instanceMatrix.needsUpdate = true;
    bulbs.computeBoundingSphere();
    bulbs.castShadow = false;
    noRaycast(bulbs);
    const halos = layout.halos.length ? makeBillboards(layout.halos.length, 'glow', true, false) : null;
    if (halos) {
      halos.name = 'winter-lights-halos';
      layout.halos.forEach((h, i) => halos.setMatrixAt(i, m.makeScale(h.size, h.size, h.size).setPosition(h.x, h.y, h.z)));
      halos.instanceMatrix.needsUpdate = true;
      noRaycast(halos);
    }
    const base = layout.bulbs.map((b) => new Color(b.color));
    const triangles = triangleCount(geo) + layout.bulbs.length * BULB_TRIANGLES + layout.halos.length * 2;
    const glow = treeGlowLift(geo, layout);
    return { layout, geo, solid, bulbGeo, bulbs, halos, base, triangles, glow };
  }, [tier]);

  const lv = useRef(env.lightsOn ? 1 : 0);
  const last = useRef({ at: -Infinity, level: -1 });
  const glowLast = useRef({ at: -Infinity, level: -1 });

  useEffect(() => {
    fountainDressing.treeUp = true;
    Object.assign(report, {
      mounted: true,
      tier,
      bulbs: built.layout.bulbs.length,
      halos: built.layout.halos.length,
      drawCalls: 2 + (built.halos ? 1 : 0),
      triangles: built.triangles,
      mountedAt: performance.now(),
      tree: { x: built.layout.tree.x, z: built.layout.tree.z, baseY: built.layout.tree.baseY, height: built.layout.tree.height },
    });
    return () => {
      fountainDressing.treeUp = false;
      Object.assign(report, { mounted: false, bulbs: 0, halos: 0, drawCalls: 0, triangles: 0, tree: null, renderedCalls: 0 });
      callsThisFrame = 0;
      // Own geometry and the halos' own material go; the shared bulb / solid materials stay.
      built.geo.dispose();
      built.bulbGeo.dispose();
      built.bulbs.dispose();
      if (built.halos) {
        built.halos.geometry.dispose();
        (built.halos.material as { dispose(): void }).dispose();
        built.halos.dispose();
      }
    };
  }, [built, tier]);

  useFrame((_, dt) => {
    lv.current += ((env.lightsOn ? 1 : 0) - lv.current) * Math.min(1, dt * 1.5);
    const level = lv.current;
    const bright = 0.12 + 0.88 * level;
    report.level = level;
    // useFrame runs before the frame's render: what the meshes issued since is the last frame's count.
    report.renderedCalls = callsThisFrame;
    callsThisFrame = 0;
    report.brightness = bright;
    const high = tier === 'high';
    const now = performance.now();
    // The tree's needles: lifted with the lights (every tier; at most 10 Hz, only when the level moved > 0.02).
    const gs = glowLast.current;
    if (now - gs.at >= LOW_TIER_UPDATE_MS && Math.abs(level - gs.level) > 0.02) {
      gs.at = now;
      gs.level = level;
      const { index, base: c0, lift } = built.glow;
      const col = built.geo.attributes.color as BufferAttribute;
      const arr = col.array as Float32Array;
      for (let k = 0; k < index.length; k++) {
        // Warm light from the bulbs: red lifted a little more, blue a little less.
        const L = level * lift[k]!;
        const o = index[k]! * 3;
        arr[o] = c0[k * 3]! * (1 + L * 1.2);
        arr[o + 1] = c0[k * 3 + 1]! * (1 + L);
        arr[o + 2] = c0[k * 3 + 2]! * (1 + L * 0.65);
      }
      col.clearUpdateRanges();
      col.addUpdateRange(built.glow.start * 3, (built.glow.end - built.glow.start) * 3);
      col.needsUpdate = true;
    }
    if (!high) {
      const l = last.current;
      if (now - l.at < LOW_TIER_UPDATE_MS || Math.abs(level - l.level) <= 0.02) return;
      l.at = now;
      l.level = level;
    }
    const { layout, bulbs, halos, base } = built;
    const t = env.time;
    for (let i = 0; i < layout.bulbs.length; i++) {
      const b = layout.bulbs[i]!;
      const tw = high && b.group !== 'star' ? 0.82 + 0.18 * Math.sin(t * 1.1 + b.phase) : 1;
      // Day: small coloured glass (dim); night: glowing (above 1 with toneMapped off).
      _c.copy(base[i]!).multiplyScalar((0.42 + 1.75 * bright * bright) * (1 - level + level * tw));
      bulbs.setColorAt(i, _c);
    }
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    if (halos) {
      layout.halos.forEach((h, i) => {
        const b = layout.bulbs[h.bulb]!;
        const tw = b.group === 'star' ? 1 : 0.82 + 0.18 * Math.sin(t * 1.1 + b.phase);
        _base.copy(base[h.bulb]!).multiplyScalar(level * (0.25 + 0.75 * env.glow) * tw * (b.group === 'star' ? 0.75 : 0.45));
        halos.setColorAt(i, _base);
      });
      if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="winter-lights">
      <primitive object={built.solid} />
      <primitive object={built.bulbs} />
      {built.halos && <primitive object={built.halos} />}
    </group>
  );
}

/**
 * Mounted by World.tsx right after <Lamps />. Mounts the decorations while festive (on phone / safe
 * only from WL_MOUNT_DELAY_MS after the world's first frame) and unmounts them when the period ends.
 */
export function WinterLights() {
  const festive = useFestive();
  const tier = useCurrentTier();
  const firstFrame = useRef(0);
  const [delayOver, setDelayOver] = useState(false);
  report.festive = festive;
  report.tier = tier;
  useFrame(() => {
    if (!firstFrame.current) {
      firstFrame.current = performance.now();
      report.firstFrameAt = firstFrame.current;
    }
    if (!delayOver && performance.now() - firstFrame.current >= WL_MOUNT_DELAY_MS) setDelayOver(true);
  });
  const show = festive && (tier === 'high' || delayOver);
  return show ? <Decorations key={tier} tier={tier} /> : null;
}
