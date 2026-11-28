/**
 * The height of a locked storey's aiming plane (pure; no three.js).
 *
 * With the storey control locked, the cursor ray is cut at the base height of that storey: the tops of
 * the walls one storey below. Since cycle 03 houses on sloping ground stand propped level, so walls a few
 * metres apart can top out at different heights (a propped hut beside a garden wall on its own ground).
 * Taking the highest top within reach then moved the aim up to a metre off the wall the player points
 * at. Instead: of the distinct top heights near the cursor, the one whose ray crossing lands closest to
 * a wall of that height (ties: the higher one).
 */
export interface Ray {
  o: { x: number; y: number; z: number };
  d: { x: number; y: number; z: number };
}
export interface WallTop {
  x: number;
  z: number;
  top: number;
}

function atHeight(r: Ray, h: number): { x: number; z: number } | null {
  if (Math.abs(r.d.y) < 1e-4) return null;
  const t = (h - r.o.y) / r.d.y;
  if (t < 0) return null;
  return { x: r.o.x + r.d.x * t, z: r.o.z + r.d.z * t };
}

export function lockPlaneHeight(walls: readonly WallTop[], ray: Ray | null, fallback: number): number {
  if (!walls.length) return fallback;
  const tops = new Map<number, WallTop[]>();
  for (const w of walls) {
    const k = Math.round(w.top * 20) / 20;
    const l = tops.get(k);
    if (l) l.push(w);
    else tops.set(k, [w]);
  }
  let best: { h: number; d: number } | null = null;
  for (const [, list] of tops) {
    const h = Math.max(...list.map((w) => w.top));
    if (!ray) {
      if (!best || h > best.h) best = { h, d: 0 };
      continue;
    }
    const p = atHeight(ray, h);
    if (!p) continue;
    const d = Math.min(...list.map((w) => Math.hypot(w.x - p.x, w.z - p.z)));
    if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && h > best.h)) best = { h, d };
  }
  return best ? best.h : Math.max(...walls.map((w) => w.top));
}
