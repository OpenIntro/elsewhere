import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LOCATIONS, islandOutline } from '@elsewhere/shared';
import { estimateWidth, fitView, fixedMapRects, isPinOnly, overlaps, pinRect, placeLabels, toScreen, type PinInput, type PlacedLabel, type Placement, type Rect } from '../src/ui/lib/mapLabels.js';

/** Fixed-width measure: 1 unit per character at font size 2.8 (easy to reason about). */
const mono = (text: string, size: number) => (text.length * size) / 2.8;
const placed = (list: Placement[]) => list.filter((p): p is PlacedLabel => !isPinOnly(p));
const byId = (list: Placement[], id: string) => list.find((p) => p.id === id)!;
const pin = (id: string, x: number, y: number, full = `${id} long label`, short = id): PinInput => ({ id, x, y, full, short });
const within = (r: Rect, b: Rect, m: number) => r.x >= b.x + m - 1e-9 && r.y >= b.y + m - 1e-9 && r.x + r.w <= b.x + b.w - m + 1e-9 && r.y + r.h <= b.y + b.h - m + 1e-9;

/** No label overlaps a fixed rect, another label, or another pin's marker; every label inside the margin. */
function assertClean(fixed: Rect[], pins: PinInput[], out: Placement[], bounds?: Rect) {
  const labels = placed(out);
  for (const l of labels) {
    for (const f of fixed) expect(overlaps(l.rect, f), `${l.id} "${l.text}" overlaps a fixed rect`).toBe(false);
    for (const o of labels) if (o !== l) expect(overlaps(l.rect, o.rect), `${l.id} overlaps ${o.id}`).toBe(false);
    for (const p of pins) if (p.id !== l.id) expect(overlaps(l.rect, pinRect(p)), `${l.id} covers pin ${p.id}`).toBe(false);
    if (bounds) expect(within(l.rect, bounds, 4), `${l.id} outside view`).toBe(true);
  }
  expect(out.map((p) => p.id).sort()).toEqual(pins.map((p) => p.id).sort());
}

describe('placeLabels: sides, fallbacks', () => {
  it('uses the right side when nothing is in the way', () => {
    const out = placeLabels([], [pin('a', 0, 0)], mono);
    expect(byId(out, 'a')).toMatchObject({ side: 'right', anchor: 'start', text: 'a long label', short: false });
  });

  it('a pin next to a district label is placed on the free side', () => {
    // District label right of the pin → left.
    const right: Rect = { x: 3, y: -3, w: 20, h: 6 };
    expect(byId(placeLabels([right], [pin('a', 0, 0)], mono), 'a')).toMatchObject({ side: 'left', anchor: 'end' });
    // Labels on both sides → above.
    const left: Rect = { x: -23, y: -3, w: 20, h: 6 };
    expect(byId(placeLabels([right, left], [pin('a', 0, 0)], mono), 'a')).toMatchObject({ side: 'above', anchor: 'middle' });
    // Left, right and above → below.
    const above: Rect = { x: -20, y: -12, w: 40, h: 8 };
    const out = placeLabels([right, left, above], [pin('a', 0, 0)], mono);
    expect(byId(out, 'a')).toMatchObject({ side: 'below' });
    assertClean([right, left, above], [pin('a', 0, 0)], out);
  });

  it('a boxed-in pin gets the short label, then pin-only', () => {
    // Long label fits nowhere, short one fits on the right (6 units free).
    const walls: Rect[] = [
      { x: 9.5, y: -10, w: 10, h: 20 }, // right wall: 2.4 + 0.6 + 6 = 9 < 9.5 - pad
      { x: -20, y: -10, w: 17.5, h: 20 }, // left, touching the marker area
      { x: -20, y: -20, w: 40, h: 17.4 }, // above
      { x: -20, y: 2.6, w: 40, h: 17.4 }, // below
    ];
    const p = pin('a', 0, 0, 'Fern Cottage · Misty Otter', 'Fern C');
    const out = placeLabels(walls, [p], mono);
    expect(byId(out, 'a')).toMatchObject({ text: 'Fern C', short: true, side: 'right' });
    assertClean(walls, [p], out);
    // Close the right side too → pin-only.
    const tight = [...walls, { x: 3.1, y: -3, w: 10, h: 6 }];
    expect(placeLabels(tight, [p], mono)).toEqual([{ id: 'a', pinOnly: true }]);
  });

  it('tries the four sides a little further out before shortening the label', () => {
    // A thin district label crosses the pin's right side close in; just past it the right is free.
    const walls: Rect[] = [
      { x: 2, y: -2, w: 1.5, h: 4 }, // a sliver right next to the pin
      { x: -20, y: -10, w: 17.5, h: 20 },
      { x: -20, y: -30, w: 60, h: 27.4 },
      { x: -20, y: 2.6, w: 60, h: 27.4 },
    ];
    const out = placeLabels(walls, [pin('a', 0, 0)], mono);
    expect(byId(out, 'a')).toMatchObject({ side: 'right', short: false, nudge: 2 });
    assertClean(walls, [pin('a', 0, 0)], out);
  });

  it('two close pins: no overlap, and neither label covers the other pin', () => {
    const pins = [pin('a', 0, 0), pin('b', 3, 1)];
    const out = placeLabels([], pins, mono);
    expect(placed(out)).toHaveLength(2);
    assertClean([], pins, out);
    // A cluster of five.
    const many = [pin('p1', 0, 0), pin('p2', 2, 3), pin('p3', -3, 1), pin('p4', 1, -4), pin('p5', 6, 0)];
    const outMany = placeLabels([], many, mono);
    assertClean([], many, outMany);
  });

  it('is deterministic (and independent of input order)', () => {
    const pins = [pin('c', 0, 0), pin('a', 2, 2), pin('b', -2, 1)];
    const fixed: Rect[] = [{ x: 3, y: -3, w: 20, h: 6 }];
    const one = placeLabels(fixed, pins, mono);
    expect(placeLabels(fixed, pins, mono)).toEqual(one);
    expect(placeLabels(fixed, [...pins].reverse(), mono)).toEqual(one);
    expect(one.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('district rects never move (input untouched)', () => {
    const fixed: Rect[] = [{ x: 3, y: -3, w: 20, h: 6 }, { x: -23, y: -3, w: 20, h: 6 }];
    const copy = JSON.parse(JSON.stringify(fixed));
    const out = placeLabels(fixed, [pin('a', 0, 0), pin('b', 1, 1)], mono);
    expect(fixed).toEqual(copy);
    expect(out.every((p) => 'pinOnly' in p || !fixed.includes(p.rect))).toBe(true);
  });

  it('a pin at the map edge stays inside the view box', () => {
    const bounds: Rect = { x: -50, y: -50, w: 100, h: 100 };
    for (const [x, y] of [[44, 0], [-44, 0], [0, -44], [0, 44], [44, 44], [-44, -44]]) {
      const p = pin('e', x, y, 'Fern Cottage · Misty Otter', 'Fern Cottage');
      const out = placeLabels([], [p], mono, { bounds });
      const l = byId(out, 'e');
      if (!isPinOnly(l)) expect(within(l.rect, bounds, 4)).toBe(true);
    }
    // Right edge: the label goes left.
    expect(byId(placeLabels([], [pin('e', 44, 0)], mono, { bounds }), 'e')).toMatchObject({ side: 'left' });
  });
});

describe('placeLabels on the real island map', () => {
  const outline = islandOutline(180);
  // The four camera rotations: yaw = 45° + k·90°.
  const yaws = [0, 1, 2, 3].map((k) => Math.PI / 4 + (k * Math.PI) / 2);
  const measureDistrict = (_id: string, text: string, size: number) => estimateWidth(text, size) + 1.1;
  const measurePin = (text: string, size: number) => estimateWidth(text, size) + 0.8;
  const home = (id: string, x: number, z: number, yaw: number, full = 'Fern Cottage · Misty Otter', short = 'Fern Cottage') => {
    const s = toScreen(x, z, yaw);
    return { id, x: s.x, y: s.y, full, short };
  };

  it('the crowded spot between Residential District and Town Square: no overlap at any rotation', () => {
    for (const yaw of yaws) {
      const view = fitView(outline, yaw);
      const fixed = fixedMapRects(LOCATIONS, yaw, view, measureDistrict);
      // The e2e:homes home (name board at -19, 3) and a couple of awkward neighbours.
      for (const spot of [[-19, 3], [-17, 3], [-22, 9], [-12, 4], [-25, 12]]) {
        const pins = [home('p-home', spot[0], spot[1], yaw)];
        const out = placeLabels(fixed, pins, measurePin, { bounds: view });
        assertClean(fixed, pins, out, view);
      }
    }
  });

  it('the cycle 02 spot gets a label with realistic text widths (default rotation)', () => {
    // ~0.53 em per character: "Residential District" measured ≈ 44 units wide in the cycle 02 phone screenshot.
    const real = (text: string, size: number) => text.length * size * 0.53 + 1;
    const yaw = yaws[0];
    const view = fitView(outline, yaw);
    const fixed = fixedMapRects(LOCATIONS, yaw, view, (_id, t, s) => real(t, s));
    const pins = [home('p-home', -19, 3, yaw)];
    const out = placeLabels(fixed, pins, real, { bounds: view });
    expect(isPinOnly(out[0])).toBe(false);
    assertClean(fixed, pins, out, view);
  });

  it('a grid of pins over the whole island never collides with districts, each other or the edge', () => {
    for (const yaw of yaws) {
      const view = fitView(outline, yaw);
      const fixed = fixedMapRects(LOCATIONS, yaw, view, measureDistrict);
      const pins: PinInput[] = [];
      let n = 0;
      for (let x = -80; x <= 80; x += 14) for (let z = -80; z <= 80; z += 14) pins.push(home(`p${String(n++).padStart(3, '0')}`, x, z, yaw, `Home ${n} · Owner Name ${n}`, `Home ${n}`));
      const out = placeLabels(fixed, pins, measurePin, { bounds: view });
      assertClean(fixed, pins, out, view);
      // Most pins still get some label on an open map.
      expect(placed(out).length).toBeGreaterThan(pins.length / 2);
    }
  });

  it('is stable when a pin toggles: an unrelated pin keeps its label, district labels stay', () => {
    const yaw = yaws[0];
    const view = fitView(outline, yaw);
    const fixed = fixedMapRects(LOCATIONS, yaw, view, measureDistrict);
    const before = JSON.stringify(fixed);
    const a = home('p-a', -19, 3, yaw);
    const far = home('p-b', 30, 40, yaw, 'Sea House · Wren', 'Sea House');
    const alone = placeLabels(fixed, [a], measurePin, { bounds: view });
    const both = placeLabels(fixed, [a, far], measurePin, { bounds: view });
    expect(byId(both, 'p-a')).toEqual(byId(alone, 'p-a'));
    // Toggling a near pin off and on again returns to the same layout.
    const near = home('p-0', -21, 6, yaw, 'Moss Hut · Ivy', 'Moss Hut');
    const on = placeLabels(fixed, [a, near], measurePin, { bounds: view });
    placeLabels(fixed, [a], measurePin, { bounds: view });
    expect(placeLabels(fixed, [a, near], measurePin, { bounds: view })).toEqual(on);
    assertClean(fixed, [a, near], on, view);
    expect(JSON.stringify(fixed)).toBe(before);
  });
});

describe('MapPanel drawing order', () => {
  // Cycle 13 (Brief VT): the two modules are loaded (transformed) once, before the test, not inside its time.
  let useHomesStore: (typeof import('../src/build/homes.js'))['useHomesStore'];
  let MapPanel: (typeof import('../src/ui/panels/MapPanel.js'))['MapPanel'];
  beforeAll(async () => {
    ({ useHomesStore } = await import('../src/build/homes.js'));
    ({ MapPanel } = await import('../src/ui/panels/MapPanel.js'));
  });
  it('pin markers sit above the district labels (never hidden), keep testid/data-label/title, labels on top', () => {
    const home = (profileId: string, name: string, ownerName: string, minX: number, minZ: number) => ({ profileId, ownerName, doorPieceId: 'd', name, rect: { minX, maxX: minX + 3, minZ, maxZ: minZ + 3 }, pinned: true });
    // Moss Hut sits right under "Residential District" (pin-only there); Fern Cottage is the e2e:homes spot.
    // Server rendering reads the store's initial state (useSyncExternalStore server snapshot).
    const initial = useHomesStore.getInitialState();
    const saved = initial.homes;
    initial.homes = { 'p-moss': home('p-moss', 'Moss Hut', 'Ivy', -25, 4), 'p-fern': home('p-fern', 'Fern Cottage', 'Misty Otter', -20.5, -0.5) };
    try {
      const html = renderToStaticMarkup(createElement(MapPanel, { onClose() {} }));
      const district = html.indexOf('>Residential District</text>');
      expect(district).toBeGreaterThan(0);
      for (const id of ['p-moss', 'p-fern']) {
        const at = html.indexOf(`data-testid="map-home-${id}"`);
        expect(at, `${id} marker`).toBeGreaterThan(district);
        const g = html.slice(html.lastIndexOf('<g', at), html.indexOf('</g></g>', at));
        expect(g).toContain('data-label=');
        expect(g).toContain('<title>');
        expect(g).toContain('map__pin-halo');
        expect(g).not.toContain('<text');
      }
      expect(html).toContain('data-label="Moss Hut · Ivy"');
      // Footprints stay underneath; pin labels (if any) come after every marker.
      expect(html.indexOf('map__home')).toBeLessThan(district);
      const lastMarker = Math.max(html.indexOf('map-home-p-moss'), html.indexOf('map-home-p-fern'));
      const firstPinLabel = html.indexOf('map__label--pin');
      if (firstPinLabel >= 0) expect(firstPinLabel).toBeGreaterThan(lastMarker);
    } finally {
      initial.homes = saved;
    }
  });
});
