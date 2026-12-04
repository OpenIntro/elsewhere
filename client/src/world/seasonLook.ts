/**
 * Cycle 09 (Brief TW): how the land looks in each season phase (client/src/net/weather.ts `phase`,
 * decided by the server). CPU recolouring only: zero programs, draw calls or triangles.
 *
 * Interface commit SW-0 ships only the ground tint seam, returning NO_TINT for every phase (the running
 * game looks exactly as before); Brief TW fills the table in its own commits. Brief RA never edits this file.
 */
import type { SeasonPhase } from '@elsewhere/shared';
import { NO_TINT, type GroundLook } from './snowCover.js';

/** The ground's season tint for a phase and its 0..1 progress (null = phase not known yet: none). */
export function groundTint(phase: SeasonPhase | null, progress: number): GroundLook['tint'] {
  void phase;
  void progress;
  return NO_TINT;
}
