/**
 * Device class, for the few decisions that differ on phones (one live WebGL context at a time,
 * a lighter avatar preview). Pure core + a reader for this page.
 */

export interface DeviceHints {
  /** `(pointer: coarse)` matches (a finger is the primary pointer). */
  coarse: boolean;
  width: number;
  height: number;
}

/** A phone: touch-first and the short side of the viewport at most 600 CSS px (tablets are not). */
export function phoneLike(h: DeviceHints): boolean {
  return h.coarse && Math.min(h.width, h.height) <= 600;
}

/** This page's hints (desktop-like when anything is unavailable). */
export function deviceHints(): DeviceHints {
  if (typeof window === 'undefined') return { coarse: false, width: 1280, height: 800 };
  let coarse = false;
  try {
    coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    /* old browser */
  }
  return { coarse, width: window.innerWidth, height: window.innerHeight };
}

/** Read once at load (a phone rotated is still a phone). */
export const isPhone: boolean = phoneLike(deviceHints());
