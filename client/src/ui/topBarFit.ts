/**
 * Brief VR rework: the top bar is ONE row at every size and with every set of pills (update pill on/off,
 * Snow play on/off, the "Reload anyway" question). When the row would not fit, the wordmark yields first:
 * fit levels, tried in order until the row fits —
 *   0  the wordmark and the place name
 *   1  the wordmark only, smaller (the place name hidden)
 *   2  no wordmark
 *   3  no wordmark, the count without its "here"
 *   4  no wordmark, no "here", the clock without its weather icon
 *   5  as 4, and the "Unsent message · Reload anyway" words a little smaller
 * `.topbar[data-fit=…]` in ui.css applies a level; `fitTopBar` measures each in turn.
 */

export const TOPBAR_FIT_MAX = 5;

/** A box (x, y top-left; r, b bottom-right). */
export interface Box {
  x: number;
  y: number;
  r: number;
  b: number;
}

/** Room kept between the wordmark and the first pill, and between pills (the 8 px rule). */
export const TOPBAR_GAP = 8;

/**
 * Does the row fit? Every pill on one row (tops within 2 px), inside the bar, and the wordmark (when shown)
 * at least TOPBAR_GAP px left of the first pill.
 */
export function barFits(bar: Box, brand: Box | null, items: readonly Box[]): boolean {
  if (items.length === 0) return true;
  let top = Infinity;
  let bottomTop = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const i of items) {
    top = Math.min(top, i.y);
    bottomTop = Math.max(bottomTop, i.y);
    left = Math.min(left, i.x);
    right = Math.max(right, i.r);
  }
  if (bottomTop - top > 2) return false;
  if (left < bar.x - 0.5 || right > bar.r + 0.5) return false;
  if (brand && left - brand.r < TOPBAR_GAP - 0.05) return false;
  return true;
}

const box = (r: DOMRect): Box => ({ x: r.left, y: r.top, r: r.right, b: r.bottom });

function shown(el: Element): DOMRect | null {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

/** The bar's boxes as laid out now: the bar, the wordmark's text (null when hidden), the pills. */
function measure(bar: HTMLElement): { bar: Box; brand: Box | null; items: Box[] } {
  let brand: Box | null = null;
  // The text spans, not the brand box: the brand may be squeezed narrower than its words.
  for (const el of bar.querySelectorAll('.topbar__mark, .topbar__place')) {
    const r = shown(el);
    if (!r) continue;
    brand = brand ? { x: Math.min(brand.x, r.left), y: Math.min(brand.y, r.top), r: Math.max(brand.r, r.right), b: Math.max(brand.b, r.bottom) } : box(r);
  }
  const items: Box[] = [];
  for (const el of bar.querySelectorAll('.topbar__status > *')) {
    const r = shown(el);
    if (r) items.push(box(r));
  }
  return { bar: box(bar.getBoundingClientRect()), brand, items };
}

/** Applies the first fit level at which the row fits (the last one if none does); returns it. */
export function fitTopBar(bar: HTMLElement): number {
  for (let level = 0; level <= TOPBAR_FIT_MAX; level++) {
    bar.dataset.fit = String(level);
    const m = measure(bar);
    if (barFits(m.bar, m.brand, m.items)) return level;
  }
  return TOPBAR_FIT_MAX;
}
