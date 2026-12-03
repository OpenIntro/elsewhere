/**
 * Tap classification uses the pointer events' own timestamps (player/input.ts): a quick tap whose
 * down and up handlers run far apart on a janky frame is still a tap.
 */
import { describe, expect, it } from 'vitest';
import { DOUBLE_TAP_MS, DoubleTapDetector, USED_TAP_GUARD_MS, UsedTapGuard, isTapDuration, pointerEventTime } from '../src/player/input.js';

describe('pointerEventTime / isTapDuration', () => {
  it('prefers the event timeStamp over the handler time', () => {
    expect(pointerEventTime({ timeStamp: 1000 }, 1400)).toBe(1000);
  });
  it('falls back to now when the timeStamp is missing, zero or not in the performance.now() base', () => {
    expect(pointerEventTime({}, 1400)).toBe(1400);
    expect(pointerEventTime({ timeStamp: 0 }, 1400)).toBe(1400);
    expect(pointerEventTime({ timeStamp: Number.NaN }, 1400)).toBe(1400);
    expect(pointerEventTime({ timeStamp: 1.7e12 }, 1400)).toBe(1400); // epoch ms, not page time
  });
  it('a quick tap whose handlers ran 700 ms apart is still a tap; a real long press is not', () => {
    // down at 1000 (handler ran at 1000), up at 1050 (handler ran at 1700, after a long frame)
    expect(isTapDuration(pointerEventTime({ timeStamp: 1000 }, 1000), pointerEventTime({ timeStamp: 1050 }, 1700))).toBe(true);
    // the old handler-time rule would have said 700 ms: not a tap
    expect(isTapDuration(1000, 1700)).toBe(false);
    expect(isTapDuration(1000, 1000 + 800)).toBe(false);
  });
});

describe('Brief FT: the used-tap guard has its own 600 ms window and waits out the sheet re-frame', () => {
  const tap = (x: number, y: number, downAt: number, upAt = downAt + 60) => ({ x, y, downAt, upAt });
  /** The camera's focus shift: settled at (sx, sy), or easing from (sx, sy) towards (tx, ty). */
  const frame = (sx: number, sy: number, tx = sx, ty = sy) => ({ shiftX: sx, shiftY: sy, shiftTargetX: tx, shiftTargetY: ty });
  it('keeps the jump double-tap window at 300 ms; the guard window is 600 ms', () => {
    expect(DOUBLE_TAP_MS).toBe(300);
    expect(USED_TAP_GUARD_MS).toBe(600);
    // A 350 ms gap is no jump double-tap…
    const d = new DoubleTapDetector();
    expect(d.tap(tap(100, 100, 0))).toBe(false);
    expect(d.tap(tap(100, 100, 60 + 350))).toBe(false);
  });
  it('a second tap 343 ms after a used tap (as logged on a loaded phone run) is dropped', () => {
    const g = new UsedTapGuard();
    g.used(tap(356, 363, 0, 0), frame(0, 0));
    expect(g.repeats(tap(358, 364, 343), frame(0, 0))).toBe(true);
  });
  it('up to 600 ms after, within the slop, it is dropped; after that it is a tap of its own (camera settled)', () => {
    const g = new UsedTapGuard();
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(100, 100, 60 + USED_TAP_GUARD_MS), frame(0, 0))).toBe(true);
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(100, 100, 60 + USED_TAP_GUARD_MS + 1), frame(0, -136, 0, -136))).toBe(false);
  });
  it('a deliberate tap 41 px or more away within 600 ms acts (on another thing, or the ground)', () => {
    const g = new UsedTapGuard();
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(141, 100, 200), frame(0, -40, 0, -136))).toBe(false);
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(100 + 29, 100 + 29, 200), frame(0, 0))).toBe(false); // 41 px diagonally
  });
  it('later than 600 ms it is still dropped while the camera eases from a re-frame that began after the used tap', () => {
    const g = new UsedTapGuard();
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(102, 101, 1500), frame(0, -115.6, 0, -136.1))).toBe(true);
    // …but not once the shift has arrived,
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(102, 101, 1500), frame(0, -136.1, 0, -136.1))).toBe(false);
    // nor for an easing that was already under way when the tap used the thing (its target unchanged),
    g.used(tap(100, 100, 0), frame(0, -20, 0, -136.1));
    expect(g.repeats(tap(102, 101, 1500), frame(0, -100, 0, -136.1))).toBe(false);
    // nor without the camera's frame (the old call shape: window only),
    g.used(tap(100, 100, 0));
    expect(g.repeats(tap(102, 101, 1500), frame(0, -115.6, 0, -136.1))).toBe(false);
    // nor beyond the slop.
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(160, 100, 1500), frame(0, -115.6, 0, -136.1))).toBe(false);
  });
  it('the pair is used up: a third tap is a tap of its own, even while the camera still eases', () => {
    const g = new UsedTapGuard();
    g.used(tap(100, 100, 0), frame(0, 0));
    expect(g.repeats(tap(100, 100, 200), frame(0, -50, 0, -136))).toBe(true);
    expect(g.repeats(tap(100, 100, 400), frame(0, -80, 0, -136))).toBe(false);
  });
});
