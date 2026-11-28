/**
 * Brief SU (cycle 04), client half: the correction handler never pulls a player who walked off a
 * seat back into it.
 *
 * The brief's case — a `correction(reason: 'seated')` older than the seq at which the client sent
 * `stand` — does NOT reproduce: the handler ignores every seated correction (first two tests, green
 * before and after the fix). What does pull the player back is the client entering a seat that
 * reached it after it had walked off (snap into the seat), then the stand's exit `teleport`
 * correction (snap to the exit, seq older than the stand). The last tests cover that.
 */
import { describe, expect, it } from 'vitest';
import { INTERACTABLES, groundHeight, isSeatInteractable } from '@elsewhere/shared';
import { SEAT_LEAVE_DISTANCE, applyCorrection, leaveSeat, walksOffSeat } from '../src/player/LocalPlayer.js';
import { runtime } from '../src/state/runtime.js';

const seatIt = INTERACTABLES.find(isSeatInteractable)!;
const seat = seatIt.seats[0]!;

function walkedOff() {
  const lp = runtime.localPlayer;
  Object.assign(lp, { ready: true, x: seat.exit.x + 1.5, z: seat.exit.z + 0.8, rot: 0, anim: 'walk', seq: 40 });
  lp.y = groundHeight(lp.x, lp.z);
  return lp;
}

describe('correction handler after walking off a seat', () => {
  it('a seated correction older than the stand does not move the player', () => {
    const lp = walkedOff();
    const before = { x: lp.x, z: lp.z, y: lp.y };
    // The client sent `stand` at seq 40; the server's refusals of moves 33..39 arrive late.
    for (let seq = 33; seq < 40; seq++) applyCorrection({ x: seat.position.x, z: seat.position.z, y: groundHeight(seat.position.x, seat.position.z), seq, reason: 'seated' });
    expect({ x: lp.x, z: lp.z, y: lp.y }).toEqual(before);
  });

  it('a seated correction at or after the stand seq does not move the player either', () => {
    const lp = walkedOff();
    const before = { x: lp.x, z: lp.z };
    applyCorrection({ x: seat.position.x, z: seat.position.z, y: 0, seq: 40, reason: 'seated' });
    applyCorrection({ x: seat.position.x, z: seat.position.z, y: 0, seq: 41, reason: 'seated' });
    expect({ x: lp.x, z: lp.z }).toEqual(before);
  });

  it('control: other corrections are still applied (the handler is live)', () => {
    const lp = walkedOff();
    applyCorrection({ x: seat.exit.x, z: seat.exit.z, y: 0, seq: 39, reason: 'teleport' }, 0);
    expect(lp.x).toBeCloseTo(seat.exit.x, 6);
    expect(lp.z).toBeCloseTo(seat.exit.z, 6);
  });

  it('a seat that arrives while steering away (and not at it) is walked off, never entered', () => {
    const at = { x: seat.position.x + 0.9, z: seat.position.z };
    expect(walksOffSeat(seat.position, at, true)).toBe(true);
    // A tap-to-sit's slow-down (no keys, no new path) sits as before.
    expect(walksOffSeat(seat.position, at, false)).toBe(false);
    // Already at the seat: sits as before (moving then stands up through the normal path).
    expect(walksOffSeat(seat.position, { x: seat.position.x + SEAT_LEAVE_DISTANCE * 0.5, z: seat.position.z }, true)).toBe(false);
  });

  it("while walking off, the stand's exit teleport (seq at or before the stand) is not applied", () => {
    const lp = walkedOff();
    const before = { x: lp.x, z: lp.z };
    leaveSeat(`${seatIt.id}#0`, 40, 1000);
    applyCorrection({ x: seat.exit.x, z: seat.exit.z, y: 0, seq: 38, reason: 'teleport' }, 1100);
    applyCorrection({ x: seat.exit.x, z: seat.exit.z, y: 0, seq: 40, reason: 'teleport' }, 1200);
    expect({ x: lp.x, z: lp.z }).toEqual(before);
    // A later teleport (newer seq) or one after the short window still applies.
    applyCorrection({ x: seat.exit.x, z: seat.exit.z, y: 0, seq: 41, reason: 'teleport' }, 1300);
    expect(lp.x).toBeCloseTo(seat.exit.x, 6);
    const lp2 = walkedOff();
    applyCorrection({ x: seat.exit.x, z: seat.exit.z, y: 0, seq: 40, reason: 'teleport' }, 3500);
    expect(lp2.x).toBeCloseTo(seat.exit.x, 6);
  });
});
