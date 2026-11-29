/**
 * Brief ST: the client's stairs — the flights of its piece index (shared `stairsOf`) and the cached
 * level worlds built from them (shared `cachedLevelWorlds`), refreshed whenever the piece index
 * changes (`pieces.version`: the snapshot and every delta). Prediction, the per-storey nav grids,
 * storey picking and the cutaway all read these, so they agree with the server's rules.
 */
import { CONFIG, cachedLevelWorlds, footprintOf, invalidateLevelWorlds, levelLinks, levelMove, levelSurfaceAt, resolveMovement, setStairsEnabled, stairsOf, type LevelLink, type LevelWorlds, type StairsPlacement, type Vec2 } from '@elsewhere/shared';
import { setStoreySource } from '../player/navigation.js';
import { STAIRS_MESH_RISE } from './stairsMesh.js';
import { pieces } from './store.js';
import { standHeight } from './surface.js';

let seen = -1;
let list: StairsPlacement[] = [];
let enabled = true;

/** BUILD_UPSTAIRS as the server said in `welcome` (absent: on). Off: everyone stays on level 0. */
export function setUpstairsEnabled(on: boolean): void {
  enabled = on;
  setStairsEnabled(on);
}
export function upstairsEnabled(): boolean {
  return enabled;
}

/** The flights the client knows about (empty with the switch off: nobody climbs). */
export function clientStairs(): readonly StairsPlacement[] {
  if (pieces.version !== seen) {
    seen = pieces.version;
    invalidateLevelWorlds(pieces.index);
    list = stairsOf(pieces.index);
  }
  return enabled ? list : EMPTY;
}
const EMPTY: readonly StairsPlacement[] = [];

/**
 * How much a drawn flight is stretched upwards (BuildLayer): the mesh climbs `STAIRS_MESH_RISE` (a ground
 * floor's boards to the floor above), but a flight standing on an upper floor climbs a whole storey to its
 * landing (upper floors are flush), so it is drawn taller to meet the landing it walks to. 1 without a landing.
 */
export function stairsDrawScale(id: string): number {
  clientStairs();
  const rise = list.find((s) => s.id === id)?.rise;
  return rise ? rise / STAIRS_MESH_RISE : 1;
}

/** The level worlds over the client's pieces and flights. */
export function clientLevelWorlds(): LevelWorlds {
  return cachedLevelWorlds(pieces.index, clientStairs());
}

/**
 * One predicted step with levels (LocalPlayer): the server's `upstairsMove` runs the same shared
 * `levelMove` on the same pieces and flights. With no flights and level 0 it is exactly
 * `resolveMovement(from, to)`, as before.
 */
export function predictMove(from: Vec2, to: Vec2, level: number): { at: Vec2; level: number } {
  const stairs = clientStairs();
  if (!stairs.length && !level) return { at: resolveMovement(from, to), level: 0 };
  return levelMove(clientLevelWorlds(), stairs, level, from, to, CONFIG.movement.playerRadius);
}

/** Where a character's feet are at (x, z) on `level`: the floor or flight there, else the ground surface. */
export function levelStandHeight(x: number, z: number, level: number): number {
  const stairs = clientStairs();
  if (level > 0 || stairs.length) {
    const h = levelSurfaceAt(pieces.index, { x, z }, level, stairs);
    if (h !== null) return h;
  }
  return standHeight(x, z);
}

const EMPTY_LINKS: readonly LevelLink[] = [];
let linksSeen = -1;
let links: readonly LevelLink[] = EMPTY_LINKS;

// The per-storey nav grids (player/navigation.ts) read the client's pieces through this source.
setStoreySource({
  get worlds() {
    return clientLevelWorlds();
  },
  get stairs() {
    return clientStairs();
  },
  get version() {
    return pieces.version;
  },
  // Brief LU: the flights and ladders routes may cross (none with the switch off).
  get links() {
    if (!enabled) return EMPTY_LINKS;
    if (linksSeen !== pieces.version) {
      linksSeen = pieces.version;
      links = levelLinks(pieces.index);
    }
    return links;
  },
  floorsNear(level, p, reach) {
    const out: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    for (const q of pieces.index.query({ minX: p.x - reach, maxX: p.x + reach, minZ: p.z - reach, maxZ: p.z + reach }, 0.01)) if (q.level === level && q.kind === 'floor') out.push(footprintOf(q));
    return out;
  },
});
