/**
 * Brief LO, item 3: name labels hide under elements marked `data-label-shield` (the readings prompt).
 *  - rectangle intersection: overlap hides, touching edges or separation do not;
 *  - shield rectangles are read at most every LABEL_SHIELD_MS, never per frame;
 *  - no shields: nothing is read more often than that and the per-label check does no work.
 */
import { describe, expect, it } from 'vitest';
import { LABEL_SHIELD_MS, createShieldReader, hitsShield, rectsIntersect, type ShieldRect } from '../src/game/WorldOverlay.js';

const prompt: ShieldRect = { x0: 12, y0: 40, x1: 300, y1: 120 };

describe('rectsIntersect', () => {
  it('a label overlapping the prompt intersects it', () => {
    expect(rectsIntersect(prompt, 250, 100, 330, 122)).toBe(true); // bottom-right corner
    expect(rectsIntersect(prompt, 0, 0, 400, 300)).toBe(true); // contains it
    expect(rectsIntersect(prompt, 100, 60, 140, 80)).toBe(true); // inside it
  });
  it('touching edges and separate rectangles do not', () => {
    expect(rectsIntersect(prompt, 300, 60, 360, 80)).toBe(false); // right edge touch
    expect(rectsIntersect(prompt, 100, 120, 160, 140)).toBe(false); // bottom edge touch
    expect(rectsIntersect(prompt, 100, 0, 160, 40)).toBe(false); // top edge touch
    expect(rectsIntersect(prompt, 400, 300, 480, 320)).toBe(false);
  });
});

describe('hitsShield', () => {
  it('any shield hit counts', () => {
    const other: ShieldRect = { x0: 500, y0: 0, x1: 600, y1: 50 };
    expect(hitsShield([other, prompt], 250, 100, 330, 122)).toBe(true);
    expect(hitsShield([other, prompt], 520, 10, 560, 30)).toBe(true);
    expect(hitsShield([other, prompt], 350, 200, 400, 220)).toBe(false);
  });
  it('no shields: false, without touching a rectangle', () => {
    let touched = 0;
    const empty = new Proxy([] as ShieldRect[], {
      get(t, k, r) {
        if (typeof k === 'string' && /^\d+$/.test(k)) touched++;
        return Reflect.get(t, k, r);
      },
    });
    expect(hitsShield(empty, 0, 0, 10_000, 10_000)).toBe(false);
    expect(touched).toBe(0);
  });
});

describe('createShieldReader', () => {
  it('reads the DOM at most every LABEL_SHIELD_MS (not per frame)', () => {
    expect(LABEL_SHIELD_MS).toBe(250);
    let reads = 0;
    const r = createShieldReader(() => {
      reads++;
      return [prompt];
    });
    // 60 fps for 2 s.
    for (let t = 0; t < 2000; t += 1000 / 60) expect(r.get(t)).toEqual([prompt]);
    expect(reads).toBeGreaterThanOrEqual(8);
    expect(reads).toBeLessThanOrEqual(9);
  });
  it('picks up a shield that appears and drops one that goes, within one interval', () => {
    let list: ShieldRect[] = [];
    const r = createShieldReader(() => list);
    expect(r.get(0)).toEqual([]);
    list = [prompt];
    expect(r.get(100)).toEqual([]); // cached
    expect(r.get(250)).toEqual([prompt]);
    list = [];
    expect(r.get(400)).toEqual([prompt]);
    expect(r.get(500)).toEqual([]);
  });
  it('no shields: a frame costs one cached lookup and no rectangle checks', () => {
    let reads = 0;
    const r = createShieldReader(() => {
      reads++;
      return [];
    });
    let hits = 0;
    for (let t = 0; t < 1000; t += 1000 / 60) {
      const shields = r.get(t);
      for (let label = 0; label < 18; label++) if (hitsShield(shields, label * 10, 0, label * 10 + 40, 20)) hits++;
    }
    expect(hits).toBe(0);
    expect(reads).toBeLessThanOrEqual(4);
  });
});
