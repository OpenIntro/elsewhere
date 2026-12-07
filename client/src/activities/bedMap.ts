/**
 * Cycle 12 (Brief GB): the garden at a glance — the six beds as a small 2 × 3 map in the garden sheets.
 *
 * Pure. The order is derived from the stations' own positions (`getInteractable`), as the beds lie on screen at
 * camera turn 0 (the view every player starts with): the front row (the side the plots face: the seed box's
 * side) first, then the back row; in each row left to right on screen. At turn 0 the camera looks from the back
 * row's side, so the front row is the far one (the top row of the map) and the back row the near one (the bottom
 * row), exactly as the beds are drawn in the world. Pinned in client/test/bedMap.test.ts.
 *
 * Only this player's own copy of the garden (S2C.garden) is read: the stage and kind every player sees, and the
 * two flags the server puts only in this player's copy (`mine`, `wateredByMe`). No names, no counts of waterers.
 */
import { STATIONS, getInteractable, type GardenFlowerKind, type GardenPlotView, type GardenStage } from '@elsewhere/shared';
import { plotHint, plotWords } from '../net/garden.js';

/** Camera turn 0's yaw (BASE_YAW in client/src/player/camera.ts; the unit test checks they agree). */
export const MAP_VIEW_YAW = Math.PI / 4;

export type BedStage = GardenStage | 'empty' | 'resting';

export interface BedCell {
  /** The station id ('garden_plot_1' …). */
  id: string;
  /** The plot's number, as its own sheet names it ("Garden plot 3" → 3). */
  n: number;
  row: 'front' | 'back';
  /** 0 = left on screen at camera turn 0. */
  col: number;
  stage: BedStage;
  kind: GardenFlowerKind | null;
  /** "An empty plot", "Tulips, sprouting", … (plotWords), or "Resting" for a plot not in service. */
  words: string;
  /** What the plot needs next (plotHint), or why it cannot be used. */
  hint: string;
  /** Only from this player's own copy: this one is theirs. */
  mine: boolean;
  /** Only from this player's own copy: they watered it this garden day. */
  wateredByMe: boolean;
}

/** Every garden plot station id, in the stations' own order. */
export function gardenPlotIds(): string[] {
  return STATIONS.filter((s) => s.kind === 'garden_plot').map((s) => s.id);
}

function numberOf(id: string): number {
  const m = /(\d+)\s*$/.exec(getInteractable(id)?.name ?? id);
  return m ? Number(m[1]) : 0;
}

/**
 * The map's cells: front row then back row, each left to right at camera turn 0. `allIds` are the plot stations
 * (in any order); a plot missing from `plots` (not in service) is "resting".
 */
export function bedMapCells(plots: readonly GardenPlotView[], allIds: readonly string[]): BedCell[] {
  const at = allIds
    .map((id) => ({ id, it: getInteractable(id) }))
    .filter((q): q is { id: string; it: NonNullable<ReturnType<typeof getInteractable>> } => !!q.it);
  if (!at.length) return [];
  // Facing: the plots face the seed box's side of the bed (their shared yaw); the front row lies furthest that way.
  const yaw = at[0]?.it.yaw ?? 0;
  const face = { x: Math.sin(yaw), z: Math.cos(yaw) };
  // Screen right at camera turn 0 (the camera sits at +(sin, cos)·d from the player and looks back the other way).
  const right = { x: Math.cos(MAP_VIEW_YAW), z: -Math.sin(MAP_VIEW_YAW) };
  const ahead = (p: { x: number; z: number }) => p.x * face.x + p.z * face.z;
  const across = (p: { x: number; z: number }) => p.x * right.x + p.z * right.z;
  const byFront = [...at].sort((a, b) => ahead(b.it.position) - ahead(a.it.position));
  const half = Math.ceil(byFront.length / 2);
  const rows: [('front' | 'back'), typeof at][] = [
    ['front', byFront.slice(0, half)],
    ['back', byFront.slice(half)],
  ];
  const byId = new Map(plots.map((p) => [p.id, p]));
  const out: BedCell[] = [];
  for (const [row, list] of rows) {
    const ordered = [...list].sort((a, b) => across(a.it.position) - across(b.it.position));
    ordered.forEach(({ id }, col) => {
      const v = byId.get(id);
      if (!v) {
        out.push({ id, n: numberOf(id), row, col, stage: 'resting', kind: null, words: 'Resting', hint: 'This plot is not in use.', mine: false, wateredByMe: false });
        return;
      }
      const planted = !!v.stage && !!v.kind;
      out.push({
        id,
        n: numberOf(id),
        row,
        col,
        stage: planted ? (v.stage as GardenStage) : 'empty',
        kind: planted ? v.kind : null,
        words: plotWords(v),
        hint: plotHint(v),
        mine: v.mine === true,
        wateredByMe: v.wateredByMe === true,
      });
    });
  }
  return out;
}
