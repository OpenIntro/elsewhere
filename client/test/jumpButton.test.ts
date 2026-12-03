/**
 * Cycle 08, Brief JB: the phone jump button's visibility rule (player/TouchControls.tsx `jumpButtonVisible`)
 * and its setting (state/settingsStore.ts `controls.showJumpButton`: on by default; an old stored
 * `controls` object without the field reads as on).
 */
import { describe, expect, it } from 'vitest';

// A Map-backed localStorage before the settings store loads (the tests run in node).
const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, String(v)),
  removeItem: (k: string) => void stored.delete(k),
};

const TC = await import('../src/player/TouchControls.js');
const { jumpButtonVisible } = TC;
const { useSettingsStore } = await import('../src/state/settingsStore.js');
type Inputs = Parameters<typeof jumpButtonVisible>[0];

const on: Inputs = {
  touchControls: true,
  phase: 'playing',
  connected: true,
  jumpEnabled: true,
  building: false,
  seated: false,
  panelOpen: false,
  playerMenuOpen: false,
  showJumpButton: true,
};

describe('jump button visibility', () => {
  it('shows when every condition holds', () => {
    expect(jumpButtonVisible(on)).toBe(true);
  });

  it.each<[string, Partial<Inputs>]>([
    ['no touch controls (desktop, setting Auto; or the setting Off)', { touchControls: false }],
    ['onboarding', { phase: 'onboarding' }],
    ['customizing', { phase: 'customize' }],
    ['not connected', { connected: false }],
    ['the server has jumping off (PLAYER_JUMP=0)', { jumpEnabled: false }],
    ['build mode', { building: true }],
    ['seated', { seated: true }],
    ['a panel is open', { panelOpen: true }],
    ['the player menu is open', { playerMenuOpen: true }],
    ['the setting is off', { showJumpButton: false }],
  ])('hidden: %s', (_name, patch) => {
    expect(jumpButtonVisible({ ...on, ...patch })).toBe(false);
  });

  it('an old settings object without the field reads as on', () => {
    expect(jumpButtonVisible({ ...on, showJumpButton: undefined })).toBe(true);
  });
});

describe('the Jump button setting', () => {
  it('is on by default', () => {
    expect(useSettingsStore.getState().controls.showJumpButton).toBe(true);
  });

  it('persists off and on', () => {
    useSettingsStore.getState().setControls({ showJumpButton: false });
    expect(JSON.parse(stored.get('elsewhere.settings.v1')!).state.controls.showJumpButton).toBe(false);
    useSettingsStore.getState().setControls({ showJumpButton: true });
    expect(JSON.parse(stored.get('elsewhere.settings.v1')!).state.controls.showJumpButton).toBe(true);
  });

  it('an old stored controls object (no showJumpButton) rehydrates as on', async () => {
    stored.set('elsewhere.settings.v1', JSON.stringify({ state: { controls: { runByDefault: true, showNames: true, showTouchControls: 'auto', cameraZoom: 40 } }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    const c = useSettingsStore.getState().controls;
    expect(c.runByDefault).toBe(true);
    expect(c.showJumpButton).toBeUndefined();
    expect(jumpButtonVisible({ ...on, showJumpButton: c.showJumpButton })).toBe(true);
  });

  it('a stored off survives a reload', async () => {
    stored.set('elsewhere.settings.v1', JSON.stringify({ state: { controls: { runByDefault: false, showNames: true, showTouchControls: 'auto', cameraZoom: 38, showJumpButton: false } }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(jumpButtonVisible({ ...on, showJumpButton: useSettingsStore.getState().controls.showJumpButton })).toBe(false);
  });
});

/**
 * The touch controls act on pointer down; that touch's follow-up `click` (sent after the lift to whatever is
 * under the finger then, e.g. a player card's Whisper button the press just opened) must not reach the page.
 */
describe('the follow-up click of a touch control press is swallowed', () => {
  const { swallowFollowUpClick, FOLLOW_UP_CLICK_MS } = TC;
  const ev = (type: string, pointerId?: number) => {
    const e = new Event(type, { cancelable: true });
    if (pointerId !== undefined) Object.defineProperty(e, 'pointerId', { value: pointerId });
    return e;
  };
  /** The page: our listener first (capture on window), then a page handler (a card button's onClick). */
  const setup = (id = 3) => {
    let t = 1000;
    const target = new EventTarget();
    const done = swallowFollowUpClick(id, target, () => t);
    const pageClicks: Event[] = [];
    target.addEventListener('click', (e) => pageClicks.push(e));
    return { target, pageClicks, done, advance: (ms: number) => (t += ms) };
  };

  it('the same pointer\'s click right after the lift never reaches the page', () => {
    const s = setup();
    s.target.dispatchEvent(ev('pointerup', 3));
    s.advance(120);
    const click = ev('click', 3);
    s.target.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(s.pageClicks).toHaveLength(0);
  });

  it('a click without a pointer id (older browsers) is swallowed too; only one click is swallowed', () => {
    const s = setup();
    s.target.dispatchEvent(ev('pointerup', 3));
    s.target.dispatchEvent(ev('click'));
    expect(s.pageClicks).toHaveLength(0);
    s.target.dispatchEvent(ev('click', 3));
    expect(s.pageClicks).toHaveLength(1);
  });

  it('another pointer\'s click passes (a second finger tapping the card)', () => {
    const s = setup();
    s.target.dispatchEvent(ev('click', 9));
    expect(s.pageClicks).toHaveLength(1);
    s.done();
  });

  it('a click long after the lift passes', () => {
    const s = setup();
    s.target.dispatchEvent(ev('pointerup', 3));
    s.advance(FOLLOW_UP_CLICK_MS + 50);
    s.target.dispatchEvent(ev('click', 3));
    expect(s.pageClicks).toHaveLength(1);
  });

  it('cleaned up: after done() nothing is swallowed', () => {
    const s = setup();
    s.done();
    s.target.dispatchEvent(ev('click', 3));
    expect(s.pageClicks).toHaveLength(1);
  });
});
