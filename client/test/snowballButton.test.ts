/**
 * Cycle 09, Brief SF: the phone snowball button — its visibility rule (player/TouchControls.tsx
 * `snowballButtonVisible`), its fixed slot from the same constants the styles use (`touchSlots`: 12 px left of
 * the jump slot; portrait bottoms level, landscape phone tops level) at the nine viewports of the cycle 08 gap
 * rule (pure rectangle math), and the shared target selection (`selectSnowTargets`).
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
const { snowballButtonVisible, touchSlots, joystickSlot, isLandscapePhone } = TC;
const { selectSnowTargets } = await import('../src/net/snowplay.js');
const { useSettingsStore } = await import('../src/state/settingsStore.js');
type Inputs = Parameters<typeof snowballButtonVisible>[0];

const on: Inputs = {
  touchControls: true,
  phase: 'playing',
  connected: true,
  snowPlay: true,
  snowLies: true,
  building: false,
  seated: false,
  panelOpen: false,
  playerMenuOpen: false,
  hasTargets: true,
};

describe('snowball button visibility', () => {
  it('shows when every condition holds', () => {
    expect(snowballButtonVisible(on)).toBe(true);
  });
  it.each<[string, Partial<Inputs>]>([
    ['no touch controls', { touchControls: false }],
    ['onboarding', { phase: 'onboarding' }],
    ['not connected', { connected: false }],
    ['Snow play off', { snowPlay: false }],
    ['no snow (or SNOWPLAY_ENABLED off)', { snowLies: false }],
    ['build mode', { building: true }],
    ['seated', { seated: true }],
    ['a panel is open', { panelOpen: true }],
    ['the player menu is open', { playerMenuOpen: true }],
    ['nobody to throw at', { hasTargets: false }],
  ])('hidden: %s', (_n, patch) => {
    expect(snowballButtonVisible({ ...on, ...patch })).toBe(false);
  });
});

describe('Snow play setting', () => {
  it('is off by default and persists', () => {
    expect(useSettingsStore.getState().snowPlay).toBe(false);
    useSettingsStore.getState().setSnowPlay(true);
    expect(JSON.parse(stored.get('elsewhere.settings.v1')!).state.snowPlay).toBe(true);
    useSettingsStore.getState().setSnowPlay(false);
    expect(JSON.parse(stored.get('elsewhere.settings.v1')!).state.snowPlay).toBe(false);
  });
});

/** The nine viewports of the cycle 08 gap rule (the e2e:jumpbutton list). */
const VIEWPORTS: [number, number][] = [
  [412, 839],
  [863, 360],
  [390, 844],
  [844, 390],
  [360, 800],
  [393, 851],
  [412, 915],
  [800, 360],
  [915, 412],
];
/** --ew-touch-bottom as styles.css sets it: 18 px on a landscape phone, 92 px up to 720 px wide, else 104 px. */
const touchBottom = (w: number, h: number) => (isLandscapePhone(w, h) ? 18 : w <= 720 ? 92 : 104);
type R = { x: number; y: number; r: number; b: number };
const gap = (p: R, q: R) => Math.max(q.x - p.r, p.x - q.r, q.y - p.b, p.y - q.b);

describe('the snowball slot at the nine viewports', () => {
  it.each(VIEWPORTS)('%ix%i: 56 px, 12 px left of the jump slot, ≥ 8 px from the jump, action and joystick, on screen', (w, h) => {
    const landscape = isLandscapePhone(w, h);
    const bottom = touchBottom(w, h);
    const { action, jump, snowball } = touchSlots({ w, h, landscape, bottom });
    expect(snowball.r - snowball.x).toBe(56);
    expect(snowball.b - snowball.y).toBe(56);
    // 12 px left of the jump slot; portrait bottoms level, landscape tops level (same size: both).
    expect(jump.x - snowball.r).toBe(12);
    expect(snowball.b).toBe(jump.b);
    expect(snowball.y).toBe(jump.y);
    if (landscape) expect(snowball.y).toBe(action.y);
    // The brief's portrait formula: the right edge at side + (96 − 56)/2 + 56 + 12 from the right.
    if (!landscape) expect(w - snowball.r).toBe(22 + 20 + 56 + 12);
    const joy = joystickSlot({ w, h, bottom });
    for (const [name, other] of [['jump', jump], ['action', action], ['joystick', joy]] as const) {
      expect(gap(snowball, other), `${w}x${h} ${name}`).toBeGreaterThanOrEqual(8);
    }
    expect(snowball.x).toBeGreaterThanOrEqual(0);
    expect(snowball.y).toBeGreaterThanOrEqual(0);
    expect(snowball.r).toBeLessThanOrEqual(w);
    expect(snowball.b).toBeLessThanOrEqual(h);
  });

  it('the jump slot is unchanged (the cycle 08 numbers)', () => {
    const p = touchSlots({ w: 412, h: 839, landscape: false, bottom: 92 });
    expect(p.jump).toEqual({ x: 412 - 22 - 20 - 56, y: 839 - (92 + 14 + 96 + 12) - 56, r: 412 - 22 - 20, b: 839 - (92 + 14 + 96 + 12) });
    const l = touchSlots({ w: 863, h: 360, landscape: true, bottom: 18 });
    expect(l.jump.r).toBe(863 - 22 - 96 - 12);
    expect(l.jump.y).toBe(l.action.y);
  });
});

describe('selectSnowTargets', () => {
  const me = { x: 0, z: 0, rot: 0, level: 0, indoors: false }; // facing +z
  const roster = new Set(['a', 'b', 'c', 'd']);
  it('opted-in players within 12 m, the facing half first, nearest first', () => {
    const t = selectSnowTargets({
      me,
      roster,
      selfId: 'me',
      candidates: [
        { kind: 'player', id: 'a', x: 0, z: -2 }, // behind, nearest
        { kind: 'player', id: 'b', x: 1, z: 6 }, // ahead
        { kind: 'player', id: 'c', x: 0, z: 3 }, // ahead, nearer
        { kind: 'player', id: 'd', x: 0, z: 12.5 }, // too far
        { kind: 'player', id: 'x', x: 0, z: 1 }, // not playing
        { kind: 'player', id: 'me', x: 0, z: 0.5 }, // myself
      ],
    });
    expect(t.map((p) => p.id)).toEqual(['c', 'b', 'a']);
  });
  it('the yeti needs no roster; nobody indoors; nothing when I am indoors or upstairs', () => {
    const candidates = [
      { kind: 'yeti' as const, id: 'yeti', x: 2, z: 2 },
      { kind: 'player' as const, id: 'a', x: 1, z: 1, indoors: true },
    ];
    expect(selectSnowTargets({ me, roster, selfId: 'me', candidates }).map((p) => p.id)).toEqual(['yeti']);
    expect(selectSnowTargets({ me: { ...me, indoors: true }, roster, selfId: 'me', candidates })).toEqual([]);
    expect(selectSnowTargets({ me: { ...me, level: 1 }, roster, selfId: 'me', candidates })).toEqual([]);
  });
});
