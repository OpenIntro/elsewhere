/**
 * Cycle 09 QA rework (Brief SF): the invitation note shows at most once per browser, ever — after "Not now",
 * after switching Snow play off again, in the same page (ui/SnowInviteToast.tsx `snowInviteNext`); it is
 * raised by a LANDED throw nearby (net/snowplay.ts `snowInviteDue`); and the client never offers a blocked
 * peer or another session of its own profile as a target (`selectSnowTargets`).
 */
import { describe, expect, it } from 'vitest';

const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, String(v)),
  removeItem: (k: string) => void stored.delete(k),
};

const { snowInviteNext } = await import('../src/ui/SnowInviteToast.js');
const { snowInviteDue, selectSnowTargets } = await import('../src/net/snowplay.js');

/** Drive the pure step like the component does: the stored flag is written as it starts showing. */
function page(flag: { stored: boolean }) {
  let showing = false;
  let invite = false;
  let on = false;
  const visible: boolean[] = [];
  const render = (opts: { turn?: boolean; building?: boolean } = {}) => {
    const step = snowInviteNext(showing, { invite, stored: flag.stored, on, turn: opts.turn ?? true, building: opts.building ?? false });
    showing = step.showing;
    if (step.markShown || step.showing) flag.stored = true;
    if (step.dismiss) invite = false;
    visible.push(step.showing && !(opts.building ?? false));
    return step.showing && !(opts.building ?? false);
  };
  return {
    visible,
    render,
    raise: () => void (invite = true),
    notNow: () => void (invite = false),
    setOn: (v: boolean) => {
      on = v;
      if (v) invite = false;
    },
  };
}

describe('the invitation note: at most once per browser, ever', () => {
  it('shows on the first landed throw, stays while pending, and never again in this page after "Not now"', () => {
    const flag = { stored: false };
    const p = page(flag);
    expect(p.render()).toBe(false);
    p.raise();
    expect(p.render()).toBe(true);
    expect(flag.stored).toBe(true); // written as it starts
    expect(p.render()).toBe(true); // the written flag does not hide it
    p.notNow();
    expect(p.render()).toBe(false);
    for (let i = 0; i < 3; i++) {
      p.raise();
      expect(p.render(), `raise ${i}`).toBe(false);
    }
  });

  it('never again after Snow play on and then off again (same page)', () => {
    const flag = { stored: false };
    const p = page(flag);
    p.raise();
    expect(p.render()).toBe(true);
    p.setOn(true);
    expect(p.render()).toBe(false);
    p.setOn(false);
    p.raise();
    expect(p.render()).toBe(false);
  });

  it('a later page (the flag stored) never shows it; a page without its turn waits (and writes nothing)', () => {
    const flag = { stored: true };
    const later = page(flag);
    later.raise();
    expect(later.render()).toBe(false);
    const fresh = { stored: false };
    const p = page(fresh);
    p.raise();
    expect(p.render({ turn: false })).toBe(false);
    expect(fresh.stored).toBe(false);
    expect(p.render({ building: true })).toBe(false);
    expect(fresh.stored).toBe(false);
    expect(p.render()).toBe(true);
    expect(fresh.stored).toBe(true);
  });
});

describe('snowInviteDue (decided when the ball lands)', () => {
  const me = { ready: true, x: 0, z: 0 };
  it('a real throw by someone else landing within 8 m while my Snow play is off', () => {
    expect(snowInviteDue({ from: 'p1', tx: 5, tz: 5 }, me, 'me', false)).toBe(true);
    expect(snowInviteDue({ from: 'p1', tx: 6, tz: 6 }, me, 'me', false)).toBe(false); // 8.5 m
    expect(snowInviteDue({ from: 'p1', tx: 1, tz: 1 }, me, 'me', true)).toBe(false); // already on
    expect(snowInviteDue({ from: 'me', tx: 1, tz: 1 }, me, 'me', false)).toBe(false); // my own
    expect(snowInviteDue({ from: 'yeti', tx: 1, tz: 1, flurry: true }, me, 'me', false)).toBe(false); // the yeti's spray
    expect(snowInviteDue({ from: 'p1', tx: 1, tz: 1 }, { ...me, ready: false }, 'me', false)).toBe(false);
  });
});

describe('selectSnowTargets: blocked peers and my own other session are never offered', () => {
  const me = { x: 0, z: 0, rot: 0, level: 0, indoors: false };
  const roster = new Set(['a', 'b', 'twin']);
  const profiles: Record<string, string> = { a: 'pa', b: 'pb', twin: 'pme' };
  const candidates = [
    { kind: 'player' as const, id: 'a', x: 0, z: 2 },
    { kind: 'player' as const, id: 'b', x: 0, z: 3 },
    { kind: 'player' as const, id: 'twin', x: 0, z: 1 },
  ];
  it('without blocks: everyone but my own other session', () => {
    expect(selectSnowTargets({ me, roster, selfId: 'me', candidates, profileOf: (id) => profiles[id], selfProfile: 'pme' }).map((t) => t.id)).toEqual(['a', 'b']);
  });
  it('a profile I blocked is never offered (card button, F, the touch button share this)', () => {
    expect(selectSnowTargets({ me, roster, selfId: 'me', candidates, profileOf: (id) => profiles[id], selfProfile: 'pme', blocked: new Set(['pa']) }).map((t) => t.id)).toEqual(['b']);
  });
  it('someone who blocked me is absent from my roster (the server filters it per viewer), so never offered', () => {
    expect(selectSnowTargets({ me, roster: new Set(['a', 'twin']), selfId: 'me', candidates, profileOf: (id) => profiles[id], selfProfile: 'pme' }).map((t) => t.id)).toEqual(['a']);
  });
});
