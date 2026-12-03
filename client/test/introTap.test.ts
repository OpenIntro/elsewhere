/**
 * Brief QL: the tap that skips the title is never the tap that chooses. The auth choices ignore pointer
 * activations for CHOICE_GUARD_MS (350 ms) after they appear, however they appeared (a skip tap or the
 * 2.6 s timer); keyboard activations are unchanged. The rule is the pure `choiceActivationAllowed`
 * (Onboarding.tsx `AuthChoice` calls it from its click-capture handler).
 */
import { describe, expect, it } from 'vitest';
import { CHOICE_GUARD_MS, choiceActivationAllowed } from '../src/ui/Onboarding.js';

describe('intro choices: the pointer guard', () => {
  const shown = 10_000;
  it('is 350 ms', () => {
    expect(CHOICE_GUARD_MS).toBe(350);
  });
  it('ignores a pointer activation whose press started within 350 ms of the choices appearing', () => {
    for (const dt of [0, 1, 50, 120, 200, 349, 349.9]) expect(choiceActivationAllowed(shown, shown + dt, false), `press at +${dt} ms`).toBe(false);
  });
  it('accepts a press made 350 ms or more after they appeared', () => {
    for (const dt of [350, 351, 600, 5_000]) expect(choiceActivationAllowed(shown, shown + dt, false), `press at +${dt} ms`).toBe(true);
  });
  it('ignores a click whose press began before the choices were there (the skip tap, or a finger already down when the timer fired)', () => {
    expect(choiceActivationAllowed(shown, null, false)).toBe(false);
    expect(choiceActivationAllowed(shown, shown - 80, false)).toBe(false);
    expect(choiceActivationAllowed(shown, shown - 5_000, false)).toBe(false);
  });
  it('keyboard activations are unchanged (Enter on the focused button works at once)', () => {
    for (const p of [null, shown, shown + 10]) expect(choiceActivationAllowed(shown, p, true)).toBe(true);
  });
});
