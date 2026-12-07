/**
 * Render profile from the page URL (production builds too). Only `?gfx=test` changes anything:
 * the low-cost profile the headless browser suites use (scripts/lib/gfx.mjs), where Chromium
 * renders in software on one SwiftShader thread and every rendered pixel and pass costs wall-clock.
 *
 *   ?gfx=test               no shadow-map pass, no MSAA, no vignette overlay, canvas drawn at
 *                           TEST_PIXEL_RATIO (its CSS size, layout and input are unchanged)
 *   ?gfx=test&gfxScale=0.75 the same at another canvas pixel ratio (0.25 .. 2)
 *
 * It is purely cosmetic: the scene graph (every mesh, instance count, decoration density, terrain
 * resolution, lamp lights), the graphics setting itself, picking, the camera, layout rects and the
 * cutaway / fade state are exactly what the player's setting gives. Without the parameter (what every
 * player gets) the result is `null` and the settings store alone decides. Not persisted.
 */

/** Canvas pixel ratio under `?gfx=test`: a sixteenth of the pixels of a 1x canvas (software rendering cost follows the pixel count). */
export const TEST_PIXEL_RATIO = 0.25;

export interface GfxProfile {
  profile: 'test';
  /** Renderer pixel ratio (fixed; replaces the device's ratio and the quality cap). */
  pixelRatio: number;
  shadows: false;
  antialias: false;
  post: false;
}

export function parseGfxProfile(search: string): GfxProfile | null {
  const q = new URLSearchParams(search);
  if ((q.get('gfx') ?? '').trim().toLowerCase() !== 'test') return null;
  let pixelRatio = TEST_PIXEL_RATIO;
  const raw = q.get('gfxScale');
  if (raw !== null && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) pixelRatio = Math.min(2, Math.max(0.25, n));
  }
  return { profile: 'test', pixelRatio, shadows: false, antialias: false, post: false };
}

/** The profile of this page (read once at load). */
export const gfxProfile: GfxProfile | null = typeof window === 'undefined' ? null : parseGfxProfile(window.location.search);
