/**
 * The headless-test render profile: the client's `?gfx=test` parsing (client/src/game/gfxProfile.ts)
 * and the suite-side helpers that choose and apply it (scripts/lib/gfx.mjs).
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEST_PIXEL_RATIO, parseGfxProfile } from '../src/game/gfxProfile.js';
import { browsersMode, frameSummary, gfxMode, median, withGfx } from '../../scripts/lib/gfx.mjs';

describe('parseGfxProfile (?gfx=test)', () => {
  it('no parameter, or any other value, is no profile: players get their own setting', () => {
    expect(parseGfxProfile('')).toBeNull();
    expect(parseGfxProfile('?autojoin=1')).toBeNull();
    expect(parseGfxProfile('?gfx=')).toBeNull();
    expect(parseGfxProfile('?gfx=full')).toBeNull();
    expect(parseGfxProfile('?gfx=low')).toBeNull();
    expect(parseGfxProfile('?gfxScale=0.5')).toBeNull();
  });
  it('gfx=test: no shadows, no MSAA, no vignette, the test pixel ratio', () => {
    expect(parseGfxProfile('?autojoin=1&gfx=test')).toEqual({ profile: 'test', pixelRatio: TEST_PIXEL_RATIO, shadows: false, antialias: false, post: false });
    expect(parseGfxProfile('?gfx=TEST')?.profile).toBe('test');
    expect(TEST_PIXEL_RATIO).toBe(0.25);
  });
  it('gfxScale sets the pixel ratio, clamped to 0.25..2; junk keeps the default', () => {
    expect(parseGfxProfile('?gfx=test&gfxScale=0.75')?.pixelRatio).toBe(0.75);
    expect(parseGfxProfile('?gfx=test&gfxScale=0.1')?.pixelRatio).toBe(0.25);
    expect(parseGfxProfile('?gfx=test&gfxScale=0.5')?.pixelRatio).toBe(0.5);
    expect(parseGfxProfile('?gfx=test&gfxScale=9')?.pixelRatio).toBe(2);
    expect(parseGfxProfile('?gfx=test&gfxScale=abc')?.pixelRatio).toBe(TEST_PIXEL_RATIO);
    expect(parseGfxProfile('?gfx=test&gfxScale=')?.pixelRatio).toBe(TEST_PIXEL_RATIO);
  });
});

describe('scripts/lib/gfx.mjs', () => {
  const root = '/repo';
  it('E2E_GFX: test by default, full on request, a typo throws', () => {
    expect(gfxMode(undefined, null, root)).toBe('test');
    expect(gfxMode('', null, root)).toBe('test');
    expect(gfxMode('full', null, root)).toBe('full');
    expect(gfxMode(' Test ', null, root)).toBe('test');
    expect(() => gfxMode('fulll', null, root)).toThrow(/E2E_GFX/);
  });
  it('screenshots going into docs/ keep full quality unless E2E_GFX says otherwise', () => {
    expect(gfxMode(undefined, path.join(root, 'docs/screenshots/combined'), root)).toBe('full');
    expect(gfxMode(undefined, 'docs/screenshots/phone', root)).toBe('full');
    expect(gfxMode(undefined, path.join(root, 'e2e-results/shots/combined'), root)).toBe('test');
    expect(gfxMode(undefined, path.join(root, 'docs-old/x'), root)).toBe('test');
    expect(gfxMode('test', path.join(root, 'docs/screenshots/combined'), root)).toBe('test');
  });
  it('E2E_BROWSERS: split by default, shared on request', () => {
    expect(browsersMode(undefined)).toBe('split');
    expect(browsersMode('split')).toBe('split');
    expect(browsersMode('shared')).toBe('shared');
    expect(() => browsersMode('one')).toThrow(/E2E_BROWSERS/);
  });
  it('withGfx adds gfx=test to game URLs only, and only in test mode', () => {
    expect(withGfx('http://localhost:2634/?autojoin=1', 'test')).toBe('http://localhost:2634/?autojoin=1&gfx=test');
    expect(withGfx('http://localhost:2634', 'test')).toBe('http://localhost:2634/?gfx=test');
    expect(withGfx('http://localhost:2634/?autojoin=1', 'full')).toBe('http://localhost:2634/?autojoin=1');
    expect(withGfx('http://localhost:2634/?gfx=test&gfxScale=1', 'test')).toBe('http://localhost:2634/?gfx=test&gfxScale=1');
    expect(withGfx('about:blank', 'test')).toBe('about:blank');
  });
  it('frame summaries are medians of the samples that have frames', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    const s = frameSummary('A', { width: 1440, height: 900 }, [
      { n: 0, p50Ms: 0, p95Ms: 0, pixelRatio: 0.5 },
      { n: 30, p50Ms: 100.4, p95Ms: 200, pixelRatio: 0.5 },
      { n: 60, p50Ms: 120, p95Ms: 260, pixelRatio: 0.5 },
      { n: 90, p50Ms: 140, p95Ms: 300, pixelRatio: 0.5 },
    ]);
    expect(s).toEqual({ client: 'A', viewport: { width: 1440, height: 900 }, samples: 3, p50Ms: 120, p95Ms: 260, pixelRatio: 0.5 });
    expect(frameSummary('B', null, []).p50Ms).toBeNull();
  });
});
