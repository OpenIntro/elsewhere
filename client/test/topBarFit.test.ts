/**
 * Brief VR rework: the top bar's fit rule (client/src/ui/topBarFit.ts) — one row, inside the bar, the wordmark
 * at least 8 px from the first pill — and the label-shield selector (client/src/ui/labelShield.ts).
 */
import { describe, expect, it } from 'vitest';
import { TOPBAR_FIT_MAX, barFits } from '../src/ui/topBarFit.js';
import { LABEL_SHIELD_SELECTOR } from '../src/ui/labelShield.js';

const bar = { x: 14, y: 10, r: 348, b: 48 };
const pill = (x: number, w: number, y = 10) => ({ x, y, r: x + w, b: y + 38 });

describe('barFits', () => {
  it('one row inside the bar with room after the wordmark fits', () => {
    expect(barFits(bar, { x: 14, y: 10, r: 100, b: 50 }, [pill(150, 90), pill(248, 50), pill(306, 42)])).toBe(true);
  });
  it('a pill on a second row does not fit', () => {
    expect(barFits(bar, null, [pill(150, 90), pill(248, 60), pill(306, 42, 56)])).toBe(false);
  });
  it('less than 8 px between the wordmark and the first pill does not fit', () => {
    expect(barFits(bar, { x: 14, y: 10, r: 145, b: 50 }, [pill(150, 90)])).toBe(false);
    expect(barFits(bar, { x: 14, y: 10, r: 142, b: 50 }, [pill(150, 90)])).toBe(true);
  });
  it('a pill past the bar does not fit; no pills always fits', () => {
    expect(barFits(bar, null, [pill(300, 60)])).toBe(false);
    expect(barFits(bar, { x: 14, y: 10, r: 400, b: 50 }, [])).toBe(true);
  });
  it('has the levels the CSS knows (0..5)', () => {
    expect(TOPBAR_FIT_MAX).toBe(5);
  });
});

describe('LABEL_SHIELD_SELECTOR', () => {
  it('covers marked shields, every top-bar pill and every toast', () => {
    expect(LABEL_SHIELD_SELECTOR).toContain('[data-label-shield]');
    expect(LABEL_SHIELD_SELECTOR).toContain('.topbar__status > *');
    expect(LABEL_SHIELD_SELECTOR).toContain('.toasts > *');
  });
});
