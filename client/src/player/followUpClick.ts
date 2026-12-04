/**
 * One touch, one action. A touch's `click` arrives after the lift, at whatever is under the finger THEN; when
 * the press itself (pointer down on a touch control) or the lift (a world tap, which acts on pointer up) just
 * opened UI there (a player card's buttons, a panel's line), that click would press it too. These helpers
 * swallow that one follow-up click in the capture phase before any page handler sees it. A click from another
 * pointer passes, and so does any click after the short window.
 */

/** How long after the pointer lifts its follow-up `click` may still arrive (browsers send it right after the lift). */
export const FOLLOW_UP_CLICK_MS = 600;
/** Give up waiting for a lift after this long (a lost pointerup must not leave a click trap behind). */
export const FOLLOW_UP_HOLD_MAX_MS = 10_000;

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

function install(pointerId: number, lifted: boolean, target: Target, now: () => number): () => void {
  const opts = { capture: true } as const;
  const startedAt = now();
  let liftedAt: number | null = lifted ? startedAt : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const done = () => {
    target.removeEventListener('click', onClick, opts);
    target.removeEventListener('pointerup', onLift, opts);
    target.removeEventListener('pointercancel', onLift, opts);
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const onLift = (e: Event) => {
    if ((e as PointerEvent).pointerId !== pointerId) return;
    liftedAt = now();
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(done, FOLLOW_UP_CLICK_MS);
  };
  const onClick = (e: Event) => {
    const id = (e as PointerEvent).pointerId;
    // `click` is a PointerEvent in current browsers (with the pointer's id); older ones give none or -1.
    if (typeof id === 'number' && id >= 0 && pointerId >= 0 && id !== pointerId) return;
    if (liftedAt !== null && now() - liftedAt > FOLLOW_UP_CLICK_MS) return done();
    if (now() - startedAt > FOLLOW_UP_HOLD_MAX_MS) return done();
    e.preventDefault();
    e.stopImmediatePropagation();
    done();
  };
  target.addEventListener('click', onClick, opts);
  if (!lifted) {
    target.addEventListener('pointerup', onLift, opts);
    target.addEventListener('pointercancel', onLift, opts);
  }
  timer = setTimeout(done, lifted ? FOLLOW_UP_CLICK_MS : FOLLOW_UP_HOLD_MAX_MS);
  return done;
}

/**
 * For a control that acts on pointer DOWN (the touch buttons): the same pointer's follow-up click, from the
 * down until FOLLOW_UP_CLICK_MS after its lift, is swallowed.
 */
export function swallowFollowUpClick(pointerId: number, target: Target = window, now: () => number = () => performance.now()): () => void {
  return install(pointerId, false, target, now);
}

/**
 * For something that acts on pointer UP (a world tap): the pointer has already lifted, so its follow-up click
 * (within FOLLOW_UP_CLICK_MS from now) is swallowed. `pointerId` < 0 (unknown) swallows the next click from
 * any pointer in that window.
 */
export function swallowClickAfterLift(pointerId: number, target: Target = window, now: () => number = () => performance.now()): () => void {
  return install(pointerId, true, target, now);
}

/**
 * A world tap (PlayerSystems): every outcome acts on the lift (a player card, an interactable's panel, a build
 * piece's card, a door / walk), so a touch or pen tap's follow-up click is always swallowed: one touch can never
 * both open UI and press something in it. A mouse click is left exactly as it was (null).
 */
export function swallowWorldTapClick(pointerType: string, pointerId: number | undefined, target: Target = window, now: () => number = () => performance.now()): (() => void) | null {
  if (pointerType === 'mouse') return null;
  return swallowClickAfterLift(pointerId ?? -1, target, now);
}
