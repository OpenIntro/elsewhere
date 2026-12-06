/**
 * Builds all static architecture, props, decks and interactable bodies into a
 * few merged meshes per location (frustum-culled chunks, shared materials).
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Vector3, type BufferAttribute, type BufferGeometry, type Material, type Mesh } from 'three';
import { roofFade } from './cutawayRuntime.js';
import { env } from './env.js';
import { BUILDINGS, DECKS, INTERACTABLES, PROPS, buildingLocal, getBuilding, interiorAt, terrainHeight, type LocationId } from '@elsewhere/shared';
import { GeoBuilder } from './geom.js';
import { buildBuilding } from './arch/buildings.js';
import { anchors, resetAnchors } from './arch/kit.js';
import { buildDeck, buildInteractable, buildProp, buildUnknownStatics, finishStrings } from './arch/props.js';
import { cutDepthMaterial, glazedCutMaterial, solidCutMaterial, staticPlantCutMaterial, windowCutMaterial } from './materials.js';
import { signCutMaterial } from './signs.js';
import { buildDressing } from './arch/dressing.js';
import { buildDecorPieces, buildFences } from './arch/decor.js';
import { TOWN_BLOOMS } from './bloomLook.js';
import { setTownTemplates, townTemplate, type ColourAttributeLike, type TownRange, type TownTemplate } from './seasonLook.js';

export interface BuiltWorld {
  /** `tagged`: the chunk's bloom-tagged vertex ranges (GeoBuilder.tagged; Brief TQ), if any. */
  chunks: { key: string; bucket: string; geometry: BufferGeometry; tagged?: readonly TownRange[] }[];
  represented: Set<string>;
}

let built: BuiltWorld | null = null;

/** Chunk keys of walk-in interiors (floor + furniture): drawn only while the room can be seen. */
const INTERIOR_PREFIX = 'int_';
/** Within this distance of the camera focus an interior is drawn (seen through the open door); else only when cut open. */
const INTERIOR_DRAW_RADIUS = 16;

/** Build once (deterministic); anchors are filled as a side effect. */
export function buildWorld(): BuiltWorld {
  if (built) return built;
  resetAnchors();
  const builders = new Map<string, GeoBuilder>();
  const get = (key: string) => {
    let b = builders.get(key);
    if (!b) builders.set(key, (b = new GeoBuilder(key.length * 7919 + key.charCodeAt(0))));
    return b;
  };
  for (const b of BUILDINGS) buildBuilding(get(b.style === 'cottage' ? `res_${b.id}` : b.locationId), b, b.enterable ? get(`${INTERIOR_PREFIX}${b.id}`) : undefined);
  for (const i of INTERACTABLES) {
    const inside = i.kind === 'door' ? null : interiorAt(i.position);
    buildInteractable(get(inside ? `${INTERIOR_PREFIX}${inside.id}` : i.locationId), i);
  }
  for (const p of PROPS) {
    const loc: LocationId = p.id.includes('cafe') ? 'cafe' : p.id.includes('store') ? 'general_store' : p.id.includes('workshop') ? 'workshop' : 'residential';
    buildProp(get(loc), p);
  }
  for (const d of DECKS) buildDeck(get(d.kind === 'bridge' ? 'woods' : 'waterfront'), d);
  buildUnknownStatics(get('the_unknown'));
  // café string lights: pole → café façade points (+ parasol)
  const cafe = getBuilding('cafe');
  const y = terrainHeight(cafe.position.x, cafe.position.z);
  const f1 = buildingLocal(cafe, -3.0, cafe.depth / 2 + 0.1);
  const f2 = buildingLocal(cafe, 3.4, cafe.depth / 2 + 0.1);
  finishStrings(get('cafe'), [new Vector3(f1.x, y + 3.3, f1.z), new Vector3(f2.x, y + 3.3, f2.z)]);
  buildFences(get);
  buildDecorPieces(get);
  buildDressing(get);

  const represented = new Set<string>();
  const chunks: BuiltWorld['chunks'] = [];
  for (const [key, b] of builders) {
    for (const id of b.represented) represented.add(id);
    for (const [bucket, geometry] of b.build()) chunks.push({ key, bucket, geometry, tagged: b.tagged.get(bucket) });
  }
  // Doors are represented by their door leaf (Doors.tsx).
  for (const d of anchors.doors) represented.add(d.id);
  built = { chunks, represented };
  return built;
}

/**
 * Brief TQ: the town templates of a world: every outdoor chunk (never `int_`: indoor pots keep blooming) with
 * tagged ranges, its baked colours copied once per world. `TOWN_BLOOMS = 'summer'` → none (today's town).
 */
const townOf = new WeakMap<BuiltWorld, TownTemplate[]>();
export function townTemplatesFor(world: BuiltWorld, mode: 'seasonal' | 'summer' = TOWN_BLOOMS): TownTemplate[] {
  if (mode === 'summer') return [];
  let list = townOf.get(world);
  if (!list) {
    list = world.chunks
      .filter((c) => !c.key.startsWith(INTERIOR_PREFIX) && c.tagged && c.tagged.length > 0)
      .map((c) =>
        townTemplate(`${c.key}:${c.bucket}`, c.geometry.attributes.color as BufferAttribute as unknown as ColourAttributeLike, c.tagged!, () => (c.geometry.attributes.position as BufferAttribute).array as Float32Array),
      );
    townOf.set(world, list);
  }
  return list;
}

/** Architecture uses the cutaway-aware materials (walk-in buildings dissolve their walls/roof). */
function materialFor(bucket: string): Material {
  switch (bucket) {
    case 'window':
      return windowCutMaterial;
    case 'glazed':
      return glazedCutMaterial;
    case 'plant':
      return staticPlantCutMaterial;
    case 'sign':
      return signCutMaterial();
    default:
      return solidCutMaterial;
  }
}

export function Architecture({ shadows }: { shadows: boolean }) {
  const world = useMemo(() => buildWorld(), []);
  // Brief TQ: the town's tagged chunks recolour with the season (seasonLookFrame; never before the first payload).
  useEffect(() => {
    setTownTemplates(townTemplatesFor(world));
    return () => setTownTemplates([]);
  }, [world]);
  const interiorMeshes = useRef(new Map<string, Mesh[]>());
  useFrame(() => {
    for (const [id, meshes] of interiorMeshes.current) {
      const b = getBuilding(id);
      const near = Math.hypot(env.focus.x - b.position.x, env.focus.z - b.position.z) < INTERIOR_DRAW_RADIUS + Math.max(b.width, b.depth) / 2;
      const show = near || roofFade(id) > 0.005;
      for (const m of meshes) m.visible = show;
    }
  });
  const register = (key: string) => (m: Mesh | null) => {
    if (!m || !key.startsWith(INTERIOR_PREFIX)) return;
    const id = key.slice(INTERIOR_PREFIX.length);
    const list = interiorMeshes.current.get(id) ?? [];
    if (!list.includes(m)) list.push(m);
    interiorMeshes.current.set(id, list);
  };
  return (
    <group name="architecture">
      {world.chunks.map((c) => (
        <mesh
          key={`${c.key}:${c.bucket}`}
          ref={register(c.key)}
          name={`${c.key}:${c.bucket}`}
          geometry={c.geometry}
          material={materialFor(c.bucket)}
          castShadow={shadows && c.bucket !== 'window' && c.bucket !== 'sign'}
          receiveShadow
          customDepthMaterial={cutDepthMaterial()}
        />
      ))}
    </group>
  );
}
