/**
 * Clearing bushes, small rocks and trees (decided on the frozen NATURE_MARGINS).
 * Part of the building rulebook; import it through the barrel `../building.js`, never directly.
 */
import { CONFIG } from '../config.js';
import type { Vec2 } from '../math.js';
import { INTERACTABLES } from '../world/interactables.js';
import { LOCATIONS } from '../world/locations.js';
import { BUSHES, ROCKS, TREES } from '../world/nature.js';
import { type PieceLike, type Rect, footprintOf } from './geometry.js';
import type { PieceIndex } from './pieceIndex.js';
import { type BuildableResult, NATURE_MARGINS, buildableAtWith } from './protected.js';
import type { BuildRefusal } from './validate.js';

// ---------------------------------------------------------------------------
// Clearing bushes and small rocks
// ---------------------------------------------------------------------------

export interface NatureItem {
  id: string;
  kind: 'bush' | 'rock' | 'tree';
  position: Vec2;
  /** Footprint radius (placement blocking; a tree: its trunk). */
  radius: number;
  /** Shared collision collider id (rocks, trees), if any. */
  colliderId?: string;
  /** Trees: overall scale (the canopy spans about 2.2 × scale m around the trunk). */
  scale?: number;
}
/** Radius a bush covers per unit of its scale. */
export const BUSH_RADIUS = 0.42;

/** The protected-land test that decides clearing: `buildableAt` on the frozen NATURE_MARGINS. */
function natureBuildableAt(p: Vec2): BuildableResult {
  return buildableAtWith(p, NATURE_MARGINS);
}

let natureAll: Map<string, NatureItem> | null = null;
let natureClearable: Map<string, NatureItem> | null = null;
function natureMaps(): { all: Map<string, NatureItem>; clearable: Map<string, NatureItem> } {
  if (natureAll && natureClearable) return { all: natureAll, clearable: natureClearable };
  natureAll = new Map();
  natureClearable = new Map();
  for (const t of TREES) natureAll.set(t.id, { id: t.id, kind: 'tree', position: t.position, radius: t.trunkRadius, colliderId: `col_${t.id}`, scale: t.scale });
  for (const r of ROCKS) natureAll.set(r.id, { id: r.id, kind: 'rock', position: r.position, radius: r.radius, colliderId: `col_${r.id}` });
  for (const b of BUSHES) natureAll.set(b.id, { id: b.id, kind: 'bush', position: b.position, radius: BUSH_RADIUS * b.scale });
  for (const n of natureAll.values()) {
    if (n.kind === 'rock' && n.radius > CONFIG.building.clear.maxRockRadius) continue;
    // Never anything in protected town zones (plaza planters, path verges, by doors), on the shore or off-island.
    // Decided on the frozen pre-cycle-04 margins: more room to build never changes what can be cleared.
    if (natureBuildableAt(n.position).code !== 'ok') continue;
    if (n.kind === 'tree' && treeKeptFor(n)) continue;
    natureClearable.set(n.id, n);
  }
  return { all: natureAll, clearable: natureClearable };
}

/**
 * Why a tree must stay, or null when a player may clear it. Kept: trees in protected land (town
 * buildings and their doors, paths, the Town Square, The Unknown, spawn points, landmarks, the dock,
 * the shore — `buildableAt` on the frozen NATURE_MARGINS); every tree in The Woods (the island's forest: its trails, its forest
 * ambience and the secrets hidden there); and trees within `treeKeepNearInteractable` m of any
 * interactable — they are part of it: a hidden secret carved into a trunk (the Carved Owl), a trail
 * sign, a lantern, a pickup under a tree, a bench in the shade.
 */
export function treeKeptFor(n: NatureItem): string | null {
  if (n.kind !== 'tree') return null;
  const b = natureBuildableAt(n.position);
  if (b.code !== 'ok') return b.code === 'protected' && b.label ? `by ${b.label}` : b.code === 'water' || b.code === 'out_of_bounds' ? 'on the shore' : 'here';
  // The Woods are the island's forest (trails, ambience, hidden secrets): their trees stay.
  const woods = LOCATIONS.find((l) => l.id === 'woods');
  if (woods && Math.hypot(n.position.x - woods.center.x, n.position.z - woods.center.z) < woods.radius) return `in ${woods.name}`;
  const keep = CONFIG.building.clear.treeKeepNearInteractable;
  for (const i of INTERACTABLES) if (Math.hypot(i.position.x - n.position.x, i.position.z - n.position.z) < keep) return `by ${i.name}`;
  return null;
}
/** How much of the daily clearing allowance clearing this costs (a tree: CONFIG.building.clear.treeCost). */
export function clearCost(n: Pick<NatureItem, 'kind'> | undefined): number {
  return n?.kind === 'tree' ? CONFIG.building.clear.treeCost : 1;
}
/** Every bush, small rock and tree a player may clear (open, buildable land; trees: not part of anything). */
export function clearableNature(): ReadonlyMap<string, NatureItem> {
  return natureMaps().clearable;
}
/** Any tree, rock or bush of the island by id. */
export function natureItem(id: string): NatureItem | undefined {
  return natureMaps().all.get(id);
}

/** The first clearable bush / rock / tree trunk (not yet cleared) overlapping a footprint. */
export function natureBlocking(r: Rect, cleared?: ReadonlySet<string>): NatureItem | null {
  for (const n of natureMaps().clearable.values()) {
    if (cleared?.has(n.id)) continue;
    const qx = Math.max(r.minX, Math.min(r.maxX, n.position.x));
    const qz = Math.max(r.minZ, Math.min(r.maxZ, n.position.z));
    if ((qx - n.position.x) ** 2 + (qz - n.position.z) ** 2 < n.radius * n.radius) return n;
  }
  return null;
}

export type ClearResult = { ok: true; item: NatureItem } | { ok: false; reason: BuildRefusal; label?: string };
/** Can this bush/rock be cleared by a player standing at builderPos? (Caps/rate limits: the server.) */
export function validateClear(id: unknown, ctx: { builderPos: Vec2 | null; range?: number; cleared?: ReadonlySet<string> }): ClearResult {
  const n = typeof id === 'string' ? natureItem(id) : undefined;
  if (!n) return { ok: false, reason: 'not_found' };
  if (!natureMaps().clearable.has(n.id)) {
    const why = treeKeptFor(n);
    return { ok: false, reason: 'not_clearable', label: n.kind === 'tree' ? `this tree ${why ?? ''}`.trim() : n.kind === 'rock' ? (n.radius > CONFIG.building.clear.maxRockRadius ? 'a big rock' : 'this rock') : 'this plant' };
  }
  if (ctx.cleared?.has(n.id)) return { ok: false, reason: 'already_cleared' };
  if (ctx.builderPos && Math.hypot(ctx.builderPos.x - n.position.x, ctx.builderPos.z - n.position.z) > (ctx.range ?? CONFIG.building.range)) return { ok: false, reason: 'too_far' };
  return { ok: true, item: n };
}

/**
 * Regrow rule: a cleared plant comes back only if no built piece (any storey) stands within the
 * clearance — a tree's: its canopy, `treeRegrowClearance` — and nobody stands where its trunk / stem
 * would be. So regrowth never lands on a piece or traps a player.
 */
export function canRegrow<P extends PieceLike>(index: PieceIndex<P>, n: NatureItem, players: readonly Vec2[]): boolean {
  const c = n.kind === 'tree' ? Math.max(CONFIG.building.clear.treeRegrowClearance, CONFIG.building.clear.regrowClearance) : CONFIG.building.clear.regrowClearance;
  const near = index.query({ minX: n.position.x - c, maxX: n.position.x + c, minZ: n.position.z - c, maxZ: n.position.z + c });
  for (const q of near) {
    const f = footprintOf(q);
    const qx = Math.max(f.minX, Math.min(f.maxX, n.position.x));
    const qz = Math.max(f.minZ, Math.min(f.maxZ, n.position.z));
    if (Math.hypot(qx - n.position.x, qz - n.position.z) < c) return false;
  }
  return !players.some((p) => Math.hypot(p.x - n.position.x, p.z - n.position.z) < n.radius + CONFIG.movement.playerRadius + 0.1);
}
