/**
 * Brief RS: resync after an automatic reconnect. The client's existing `C2S.timeSync {t, resync: true}`
 * (sent on 'resumed') now also fires the weather service's `onResync` listeners, which services.ts points at
 * letters (`sendWaiting`), home helpers (`sendState`) and the building service (`resendMenuState`): to that
 * session only, at most once a second, joined players only. A menu's last order note goes again with its
 * original `at` when it was sent within the reconnect grace + 5 s. Join behaviour is unchanged.
 *
 * Real services (building, homes, letters, weather) over PGlite and the fake RoomContext of helpers.ts.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, S2C, menuRev, type LettersWaitingPayload, type MenuTallyPayload, type S2CType } from '@elsewhere/shared';
import { MENU_NOTE_REPLAY_MS } from '../src/building/index.js';
import { createHomes, linkModeration } from '../src/homes/index.js';
import { createLetters } from '../src/letters/index.js';
import type { RoomContext } from '../src/rooms/RoomContext.js';
import { NO_OVERRIDE, createWeather } from '../src/weather/index.js';
import { WEATHER_RESYNC_MIN_INTERVAL_MS } from '../src/weather/timeSync.js';
import { BOARD, INSIDE, MENU, STAND, hut, place } from './menuHelpers.js';
import { makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const settle = () => new Promise((r) => setTimeout(r, 40));
/** What services.ts registers (the same three calls). */
const RESYNC_TYPES: S2CType[] = [S2C.lettersWaiting, S2C.homeHelpers, S2C.menuTally];

async function setup() {
  const w = await makeWorld({ building: { rate: gen } });
  w.activities.linkBuilding(w.building!);
  const homes = createHomes({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, building: w.building!, now: w.clock.now, rate: gen });
  linkModeration(w.moderation, homes);
  await homes.onRoomCreate!(w.ctx);
  const letters = createLetters({ persistence: w.persistence, moderation: w.moderation, homes, now: w.clock.now, inPostHouse: () => false, inReach: () => false, rate: { letter: gen, mailRead: gen, report: gen, social: gen } });
  letters.onRoomCreate!(w.ctx);
  const weather = createWeather({ enabled: true, seed: 'resync', slotMs: 30 * 60_000, particlesOnPhones: true, override: { ...NO_OVERRIDE }, now: w.clock.now, log: () => undefined });
  weather.onRoomCreate!(w.ctx);
  w.hooks.push(homes, letters, weather);
  // As services.ts does (one listener; each call on its own).
  weather.onResync((ctx, sid) => {
    letters.sendWaiting(ctx, sid).catch((err: unknown) => console.error(err));
    homes.helpers.sendState(ctx, sid);
    w.building!.resendMenuState(ctx, sid).catch((err: unknown) => console.error(err));
  });
  const ivy = await w.join('Ivy', STAND.x, STAND.z);
  await hut(w, ivy);
  const r = await place(w, ivy, 'menu_board', BOARD.x, BOARD.z, BOARD.rot, 0, { text: MENU });
  expect(r, r.message).toMatchObject({ ok: true });
  const board = w.building!.index.get(r.pieceId!)!;
  const oak = await w.join('Oak', INSIDE.x, INSIDE.z);
  const handle = weather.timeSyncHandler(w.ctx);
  return { w, ivy, oak, board, rev: menuRev(board.text!), handle, letters, homes, weather };
}
async function order(w: World, sid: string, pieceId: string, rev: string) {
  await w.building!.orderFromMenu(w.ctx, sid, { pieceId, line: 0, rev });
}
const of = (w: World, sid: string, types: S2CType[] = RESYNC_TYPES) => w.sent.filter((s) => s.to === sid && types.includes(s.type));

describe('Brief RS: resync after an automatic reconnect', { timeout: 60_000 }, () => {
  it('a resync sends lettersWaiting, homeHelpers and the owner’s menu tallies to that session only', async () => {
    const { w, ivy, oak, board, rev, handle } = await setup();
    await order(w, oak, board.id, rev);
    const first = (w.received(ivy, S2C.menuTally) as MenuTallyPayload[]).find((t) => t.note)!;
    expect(first.note).toEqual({ orders: 1, text: 'One order from your menu', at: w.clock.t });
    w.clock.advance(3000);
    w.clearSent();
    expect(handle(ivy, { t: 1, resync: true })).toBe(true);
    await settle();
    const types = w.sent.filter((s) => s.to === ivy).map((s) => s.type);
    expect(types.filter((t) => t !== S2C.timeSync && t !== S2C.weather).sort()).toEqual([...RESYNC_TYPES].sort());
    expect(types).toContain(S2C.weather);
    // Every message went to Ivy: Oak (and anyone else) got nothing.
    expect(w.sent.every((s) => s.to === ivy)).toBe(true);
    const waiting = w.received(ivy, S2C.lettersWaiting) as LettersWaitingPayload[];
    expect(waiting).toEqual([{ count: 0, receiving: true }]);
    // The tally: today's counts; the note sent 3 s ago again, with its original `at`.
    const tally = w.received(ivy, S2C.menuTally) as MenuTallyPayload[];
    expect(tally).toHaveLength(1);
    expect(tally[0]).toMatchObject({ pieceId: board.id, counts: [1, 0, 0], total: 1, note: first.note });
    // Oak (owns no menu) resyncing gets letters and helpers, no tally; Ivy gets nothing from it.
    w.clearSent();
    expect(handle(oak, { t: 2, resync: true })).toBe(true);
    await settle();
    expect(of(w, oak).map((s) => s.type).sort()).toEqual([S2C.homeHelpers, S2C.lettersWaiting].sort());
    expect(of(w, ivy)).toEqual([]);
    await w.close();
  });

  it('at most once per second per session; non-joined, malformed and plain time-sync requests resend nothing', async () => {
    const { w, ivy, oak, handle } = await setup();
    w.clearSent();
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(of(w, ivy)).toHaveLength(3);
    // Spam inside the second: nothing more (the time answer itself has its own 500 ms limit).
    for (let i = 0; i < 10; i++) {
      w.clock.advance(Math.floor((WEATHER_RESYNC_MIN_INTERVAL_MS - 1) / 10));
      handle(ivy, { t: 1, resync: true });
    }
    await settle();
    expect(of(w, ivy)).toHaveLength(3);
    w.clock.advance(WEATHER_RESYNC_MIN_INTERVAL_MS);
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(of(w, ivy)).toHaveLength(6);
    // Another session's limit is its own.
    handle(oak, { t: 1, resync: true });
    await settle();
    expect(of(w, oak)).toHaveLength(2);
    // Not a joined player; malformed; a plain request; a resync that is not `true`.
    w.clock.advance(5000);
    w.clearSent();
    for (const bad of [null, [], {}, 'x', { resync: true }, { t: '1', resync: true }, { t: Number.NaN, resync: true }, { t: 1e16, resync: true }, { t: 1 }, { t: 1, resync: 'yes' }, { t: 1, resync: 1 }]) handle(ivy, bad);
    expect(handle('ghost', { t: 1, resync: true })).toBe(false);
    await settle();
    expect(w.sent.filter((s) => RESYNC_TYPES.includes(s.type) || s.type === S2C.weather)).toEqual([]);
    // A session that left: nothing.
    await w.leave(oak);
    w.clock.advance(5000);
    w.clearSent();
    expect(handle(oak, { t: 1, resync: true })).toBe(false);
    await settle();
    expect(w.sent).toEqual([]);
    await w.close();
  });

  it('a note sent 3 s before the resync is included with its `at`; one sent 60 s before is not', async () => {
    const { w, ivy, oak, board, rev, handle } = await setup();
    await order(w, oak, board.id, rev);
    const at = w.clock.t;
    const tallies = () => w.received(ivy, S2C.menuTally) as MenuTallyPayload[];
    // Just inside the window (grace + 5 s): still included.
    w.clock.advance(MENU_NOTE_REPLAY_MS);
    w.clearSent();
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(tallies()[0]!.note).toEqual({ orders: 1, text: 'One order from your menu', at });
    // 60 s after it went: the tally only.
    w.clock.advance(60_000 - MENU_NOTE_REPLAY_MS);
    w.clearSent();
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(tallies()).toHaveLength(1);
    expect(tallies()[0]!.note).toBeUndefined();
    expect(tallies()[0]).toMatchObject({ counts: [1, 0, 0], total: 1 });
    // A later order's note (after the minute) is the one replayed, with its own `at`; the pending count is untouched by a resync.
    w.clock.advance(CONFIG.building.menu.orderCooldownMs);
    await order(w, oak, board.id, rev);
    const second = tallies().at(-1)!.note!;
    expect(second).toEqual({ orders: 1, text: 'One order from your menu', at: w.clock.t });
    w.clock.advance(3000);
    w.clearSent();
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(tallies()).toEqual([expect.objectContaining({ counts: [2, 0, 0], total: 2, note: second })]);
    await w.close();
  });

  it('a menu nobody ordered from today: zero counts, no note; a profile with no menus gets no tally', async () => {
    const { w, ivy, oak, board, handle } = await setup();
    w.clearSent();
    handle(ivy, { t: 1, resync: true });
    await settle();
    expect(w.received(ivy, S2C.menuTally)).toEqual([{ pieceId: board.id, day: w.ctx.worldTime().day, counts: [0, 0, 0], total: 0 }]);
    handle(oak, { t: 1, resync: true });
    await settle();
    expect(w.received(oak, S2C.menuTally)).toEqual([]);
    await w.close();
  });

  it('join unchanged: one lettersWaiting and one homeHelpers per join, no menuTally, in the hooks’ order', async () => {
    const { w } = await setup();
    w.clearSent();
    const elm = await w.join('Elm', STAND.x + 1, STAND.z);
    await settle();
    const got = w.sent.filter((s) => s.to === elm).map((s) => s.type);
    expect(got.filter((t) => t === S2C.lettersWaiting)).toHaveLength(1);
    expect(got.filter((t) => t === S2C.homeHelpers)).toHaveLength(1);
    expect(got.filter((t) => t === S2C.menuTally)).toHaveLength(0);
    expect(got.indexOf(S2C.homeHelpers)).toBeLessThan(got.indexOf(S2C.lettersWaiting));
    await w.close();
  });

  it('services.ts registers the listener: the composed server resends letters and helpers on a resync', async () => {
    const { initServices } = await import('../src/services.js');
    const { createPersistence } = await import('../src/persistence/index.js');
    const { newGuestProfile } = await import('../src/auth/index.js');
    const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    try {
      const profile = newGuestProfile('Ash');
      await svc.persistence.profiles.save(profile);
      const sent: { to: string; type: string }[] = [];
      const ctx = {
        roomId: 'resync-test',
        now: () => Date.now(),
        getPlayer: (id: string) => (id === 's1' ? { x: 0, z: 0, level: 0, profileId: profile.id } : undefined),
        getProfile: (id: string) => (id === 's1' ? profile : undefined),
        sessionIds: () => ['s1'],
        sessionForProfile: (pid: string) => (pid === profile.id ? 's1' : undefined),
        worldTime: () => ({ day: 1, timeOfDay: 0.3 }),
        send: (to: string, type: string) => void sent.push({ to, type }),
      } as unknown as RoomContext;
      const handle = svc.weather.timeSyncHandler(ctx);
      expect(handle('s1', { t: 1, resync: true })).toBe(true);
      for (let i = 0; i < 50 && !sent.some((s) => s.type === S2C.lettersWaiting); i++) await settle();
      expect(sent.map((s) => s.type).sort()).toEqual([S2C.homeHelpers, S2C.lettersWaiting, S2C.snowPlayers, S2C.timeSync, S2C.weather, S2C.yeti].sort());
      expect(sent.every((s) => s.to === 's1')).toBe(true);
    } finally {
      svc.gazette.stop();
      await svc.persistence.close();
    }
  });
});
