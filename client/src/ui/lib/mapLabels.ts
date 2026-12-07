/**
 * Pure label placement for the island map (no DOM, no React).
 *
 * Everything here is in the map's screen frame (SVG view-box units after the
 * map rotation), so "right" and "above" mean what the reader sees.
 *
 *  - `fixed` rects (district labels, the compass, …) never move; they are obstacles.
 *  - Every pin's own marker is an obstacle for every label (including the other pins').
 *  - Pins are placed greedily in id order. Each tries its full label on the
 *    right, left, above, below (in that order), then the same four sides nudged
 *    a little further out (`nudges`), then its short label the same way, then
 *    gives up and is drawn pin-only (its name stays in the tooltip).
 *  - A label must stay inside `bounds` shrunk by `margin` (4 units by default).
 *
 * Deterministic: same input, same output (pins are sorted by id, no randomness).
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PinInput {
  id: string;
  /** Pin centre, screen frame. */
  x: number;
  y: number;
  full: string;
  short: string;
}

export type Anchor = 'start' | 'middle' | 'end';
export type Side = 'right' | 'left' | 'above' | 'below';

/** A placed label: `x`,`y` is the text anchor point (y is the vertical centre of the text). */
export interface PlacedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  anchor: Anchor;
  side: Side;
  short: boolean;
  /** How far past the normal gap the label had to move (0 = right next to the pin). */
  nudge: number;
  /** The label's box (for drawing debug outlines and for tests). */
  rect: Rect;
}

export interface PinOnly {
  id: string;
  pinOnly: true;
}

export type Placement = PlacedLabel | PinOnly;

/** Text width in view-box units for a label of `fontSize`. */
export type Measure = (text: string, fontSize: number) => number;

export interface PlaceOptions {
  /** The view box; labels stay inside it, `margin` in from every edge. */
  bounds?: Rect;
  /** Edge margin inside `bounds` (default 4). */
  margin?: number;
  /** Pin label font size (default 2.8). */
  fontSize?: number;
  /** Half-size of a pin's marker (default 2.4): labels sit just outside it. */
  pinRadius?: number;
  /** Gap between a pin marker and its label (default 0.6). */
  gap?: number;
  /** Extra clearance required between two boxes (default 0.5). */
  pad?: number;
  /** Extra distances from the pin tried, ring by ring, for each text (default [0, 2]). */
  nudges?: readonly number[];
}

export const SIDES: readonly Side[] = ['right', 'left', 'above', 'below'];

export function isPinOnly(p: Placement): p is PinOnly {
  return (p as PinOnly).pinOnly === true;
}

export function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

function inside(r: Rect, b: Rect, margin: number): boolean {
  return r.x >= b.x + margin && r.y >= b.y + margin && r.x + r.w <= b.x + b.w - margin && r.y + r.h <= b.y + b.h - margin;
}

/** Box of a pin's marker (centred square). */
export function pinRect(pin: { x: number; y: number }, radius = 2.4): Rect {
  return { x: pin.x - radius, y: pin.y - radius, w: radius * 2, h: radius * 2 };
}

/** Box for a text whose anchor point is (x, y) with y at the vertical centre. */
export function textRect(x: number, y: number, width: number, fontSize: number, anchor: Anchor): Rect {
  const h = fontSize * 1.2;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
  return { x: left, y: y - h / 2, w: width, h };
}

function candidate(pin: PinInput, side: Side, width: number, fontSize: number, r: number, gap: number): { x: number; y: number; anchor: Anchor; rect: Rect } {
  const h = fontSize * 1.2;
  let x = pin.x;
  let y = pin.y;
  let anchor: Anchor = 'middle';
  if (side === 'right') {
    x = pin.x + r + gap;
    anchor = 'start';
  } else if (side === 'left') {
    x = pin.x - r - gap;
    anchor = 'end';
  } else if (side === 'above') {
    y = pin.y - r - gap - h / 2;
  } else {
    y = pin.y + r + gap + h / 2;
  }
  return { x, y, anchor, rect: textRect(x, y, width, fontSize, anchor) };
}

export function placeLabels(fixed: readonly Rect[], pins: readonly PinInput[], measure: Measure, opts: PlaceOptions = {}): Placement[] {
  const fontSize = opts.fontSize ?? 2.8;
  const margin = opts.margin ?? 4;
  const r = opts.pinRadius ?? 2.4;
  const gap = opts.gap ?? 0.6;
  const pad = opts.pad ?? 0.5;
  const nudges = opts.nudges ?? [0, 2];
  const bounds = opts.bounds;
  const order = [...pins].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const markers = new Map(order.map((p) => [p.id, pinRect(p, r)]));
  const taken: Rect[] = [...fixed];
  const out: Placement[] = [];
  for (const pin of order) {
    let placed: PlacedLabel | null = null;
    const texts: { text: string; short: boolean }[] = [{ text: pin.full, short: false }];
    if (pin.short && pin.short !== pin.full) texts.push({ text: pin.short, short: true });
    for (const t of texts) {
      const width = measure(t.text, fontSize);
      for (const nudge of nudges) {
        for (const side of SIDES) {
          const c = candidate(pin, side, width, fontSize, r, gap + nudge);
          if (bounds && !inside(c.rect, bounds, margin)) continue;
          if (taken.some((o) => overlaps(c.rect, o, pad))) continue;
          let hitsMarker = false;
          for (const [id, m] of markers) if (id !== pin.id && overlaps(c.rect, m, pad)) hitsMarker = true;
          if (hitsMarker) continue;
          placed = { id: pin.id, text: t.text, x: c.x, y: c.y, anchor: c.anchor, side, short: t.short, rect: c.rect, nudge };
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
    if (placed) {
      taken.push(placed.rect);
      out.push(placed);
    } else {
      out.push({ id: pin.id, pinOnly: true });
    }
  }
  return out;
}

/** Rough width when no canvas is available: serif display face, ~0.6 em per character. */
export const estimateWidth: Measure = (text, fontSize) => text.length * fontSize * 0.6;

/** Rotate a world point (x, z) into the map's screen frame (same matrix as SVG `rotate(yaw)`). */
export function toScreen(x: number, z: number, yaw: number): { x: number; y: number } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x * c - z * s, y: x * s + z * c };
}

/** Vertical nudges for some district labels so names sit clear of their buildings (screen frame). */
export const DISTRICT_LABEL_OFFSET: Readonly<Record<string, number>> = { town_square: -6.5, cafe: 5, general_store: -5, town_hall: -9, waterfront: 2 };
/** District label font size (view-box units). */
export const DISTRICT_FONT_SIZE = 4.2;

/** The view box that fits `outline` rotated by `yaw`, padded by `pad`. */
export function fitView(outline: readonly { x: number; z: number }[], yaw: number, pad = 9): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of outline) {
    const s = toScreen(p.x, p.z, yaw);
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y);
    maxY = Math.max(maxY, s.y);
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

/** Boxes of the district labels (they never move) plus the compass, in the screen frame. */
export function fixedMapRects(locations: readonly { id: string; name: string; center: { x: number; z: number } }[], yaw: number, view: Rect, measureDistrict: (id: string, text: string, size: number) => number): Rect[] {
  const rects = locations.map((l) => {
    const c = toScreen(l.center.x, l.center.z, yaw);
    return textRect(c.x, c.y + (DISTRICT_LABEL_OFFSET[l.id] ?? 0), measureDistrict(l.id, l.name, DISTRICT_FONT_SIZE), DISTRICT_FONT_SIZE, 'middle');
  });
  // Compass: circle r 6.5 plus its "N" at (view right - 10, view top + 10).
  rects.push({ x: view.x + view.w - 18, y: view.y + 1, w: 17, h: 17 });
  return rects;
}
