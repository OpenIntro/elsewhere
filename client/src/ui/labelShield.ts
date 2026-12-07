/**
 * Label shields (Brief LO, extended by brief VR's rework): the parts of the HUD that no world label may be
 * drawn under — anything marked `data-label-shield` (the readings prompt, the update pill), every pill in
 * the top bar and every toast. The world overlay hides name / keeper / creature labels that intersect one
 * (client/src/game/WorldOverlay.tsx); the place title card hides itself the same way (Hud.tsx LocationCard).
 */

/** Elements that hide a world label (or the place card) whose rectangle they intersect. */
export const LABEL_SHIELD_SELECTOR = '[data-label-shield], .topbar__status > *, .toasts > *';

/** A rectangle in some container's coordinates (x0, y0 top-left; x1, y1 bottom-right). */
export interface ShieldRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The shields' rectangles relative to (ox, oy) (the container's top-left); hidden or empty ones skipped. */
export function readShieldRects(ox = 0, oy = 0, root: ParentNode = document): ShieldRect[] {
  const out: ShieldRect[] = [];
  for (const el of root.querySelectorAll(LABEL_SHIELD_SELECTOR)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (getComputedStyle(el).visibility === 'hidden') continue;
    out.push({ x0: r.left - ox, y0: r.top - oy, x1: r.right - ox, y1: r.bottom - oy });
  }
  return out;
}
