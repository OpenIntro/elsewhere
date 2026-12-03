/**
 * Brief MN: ordering from a menu (server/src/building `orderFromMenu`, activities `serveTreat`): free,
 * server-authoritative (the item comes from the stored menu; room, storey, distance, rev and line checked
 * here), the item name private to the orderer (and the builder's own tally), blocks neutral, the cooldown,
 * the per-orderer / per-menu daily caps and the rate limit, the builder's tally and once-a-minute note.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, MENU_TEXT, menuRev, type MenuResultPayload, type MenuTallyPayload } from '@elsewhere/shared';
import { BOARD, HUT, INSIDE, MENU, STAND, hut, place } from './menuHelpers.js';
import { DAY_MS, makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const C = CONFIG.building.menu;

async function shop() {
  const w = await makeWorld({ building: { rate: gen } });
  w.activities.linkBuilding(w.building!);
  const ivy = await w.join('Ivy', STAND.x, STAND.z);
  await hut(w, ivy);
  const r = await place(w, ivy, 'menu_board', BOARD.x, BOARD.z, BOARD.rot, 0, { text: MENU });
  expect(r, r.message).toMatchObject({ ok: true });
  const board = w.building!.index.get(r.pieceId!)!;
  const oak = await w.join('Oak', INSIDE.x, INSIDE.z);
  return { w, ivy, oak, board, rev: menuRev(board.text!) };
}
async function order(w: World, sid: string, pieceId: string, line: unknown, rev: unknown): Promise<MenuResultPayload> {
  await w.building!.orderFromMenu(w.ctx, sid, { pieceId, line, rev } as never);
  const all = w.received(sid, 'menu_result') as MenuResultPayload[];
  return all[all.length - 1]!;
}
const day = (w: World) => w.ctx.worldTime().day;
const later = (w: World) => w.clock.advance(C.orderCooldownMs + 1000);

describe('ordering from a menu', { timeout: 60_000 }, () => {
  it('inside the room, same storey, within 6 m: the right order_* item in hand, the result names the line', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    const r = await order(w, oak, board.id, 0, rev);
    expect(r).toMatchObject({ ok: true, item: 'order_parcel', label: 'Fig cake', text: 'You take a Fig cake from Ivy’s menu.' });
    expect(w.ctx.getPlayer(oak)!.held).toBe('order_parcel');
    later(w);
    expect(await order(w, oak, board.id, 1, rev)).toMatchObject({ ok: true, item: 'order_cup', label: 'Mint tea' });
    expect(w.ctx.getPlayer(oak)!.held).toBe('order_cup');
    // Used up like a café drink ("sip"), then gone.
    for (let i = 0; i < C.uses; i++) {
      w.clock.advance(CONFIG.activities.sipCooldownMs + 10);
      await w.activities.handle(w.ctx, oak, { station: 'drink', action: 'sip' });
    }
    expect(w.ctx.getPlayer(oak)!.held).toBe('');
    const done = (w.received(oak, 'activity_event') as { kind: string; data?: { message?: string } }[]).filter((e) => e.kind === 'drink_done');
    expect(done.at(-1)!.data!.message).toBe('That was the last of your mint tea.');
    // The builder may order from their own menu too ("from your menu").
    w.move(ivy, INSIDE.x + 0.5, INSIDE.z);
    expect(await order(w, ivy, board.id, 2, rev)).toMatchObject({ ok: true, text: 'You take a Bread from your menu.' });
    void ivy;
    await w.close();
  });

  it('an order in hand runs out after its time (the activities tick), like a café drink', async () => {
    const { w, oak, board, rev } = await shop();
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    for (let t = 0; t <= C.durationMs + 4000; t += 2000) {
      w.clock.advance(2000);
      w.activities.tick!(w.ctx, 2000);
    }
    expect(w.ctx.getPlayer(oak)!.held).toBe('');
    await w.close();
  });

  it('refused, each with its text: outside, another storey, a menu outside any room, stale rev, removed, forged line, hands full, cooldown', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    const refused = async (line: unknown, r: unknown, code: string, text: string, pieceId = board.id) => {
      w.clock.advance(1000); // (the activity rate limit refills)
      const res = await order(w, oak, pieceId, line, r);
      expect(res, `${code}`).toMatchObject({ ok: false, code, text });
      expect(w.ctx.getPlayer(oak)!.held).not.toMatch(/^order_/);
    };
    w.move(oak, STAND.x, STAND.z); // just outside the doorway
    await refused(0, rev, 'outside', MENU_TEXT.outside);
    expect(MENU_TEXT.outside).toBe('Step inside the shop to order.');
    w.move(oak, INSIDE.x, INSIDE.z);
    w.ctx.getPlayer(oak)!.level = 1;
    await refused(0, rev, 'storey', MENU_TEXT.storey);
    w.ctx.getPlayer(oak)!.level = 0;
    await refused(0, 'deadbeef', 'changed', MENU_TEXT.changed);
    await refused(0, undefined, 'changed', MENU_TEXT.changed);
    for (const line of [3, -1, 1.5, '0', null, 99]) await refused(line, rev, 'bad_line', MENU_TEXT.badLine);
    const wall = [...w.building!.index.all()].find((p) => p.kind === 'wall')!;
    await refused(0, rev, 'gone', MENU_TEXT.gone, wall.id);
    await refused(0, rev, 'gone', MENU_TEXT.gone, 'p-nope');
    await refused(0, rev, 'gone', MENU_TEXT.gone, { evil: 1 } as never);
    // A menu outside any room (an A-frame on open land) is for reading only.
    const af = await place(w, ivy, 'menu_aframe', -18, 7, 0, 0, { text: MENU });
    expect(af.ok).toBe(true);
    w.move(oak, -18, 8);
    await refused(0, rev, 'not_shop', MENU_TEXT.notShop, af.pieceId!);
    w.move(oak, INSIDE.x, INSIDE.z);
    // Hands full (anything but a drink or an order).
    w.ctx.getPlayer(oak)!.held = 'apple';
    await refused(0, rev, 'hands_full', MENU_TEXT.handsFull);
    expect(w.ctx.getPlayer(oak)!.held).toBe('apple');
    w.ctx.getPlayer(oak)!.held = '';
    // Cooldown (a drink in hand is fine: it is replaced).
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    w.clock.advance(C.orderCooldownMs - 1000);
    expect(await order(w, oak, board.id, 1, rev)).toMatchObject({ ok: false, code: 'cooldown', text: MENU_TEXT.cooldown });
    w.clock.advance(2000);
    expect(await order(w, oak, board.id, 1, rev)).toMatchObject({ ok: true, item: 'order_cup' });
    // Removed mid-order: gone. (An order already in hand stays until used up.)
    await w.building!.remove(w.ctx, ivy, { reqId: 1, id: board.id });
    later(w);
    expect(await order(w, oak, board.id, 0, rev)).toMatchObject({ ok: false, code: 'gone', text: MENU_TEXT.gone });
    expect(w.ctx.getPlayer(oak)!.held).toBe('order_cup');
    await w.close();
  });

  it('beyond 6 m (a wide shop) is too far', async () => {
    const w = await makeWorld({ building: { rate: gen } });
    w.activities.linkBuilding(w.building!);
    // A 4 × 8 m shop on the meadow: wall lines x −20..−16, z 16..24, the doorway south; the board on the north wall.
    const ivy = await w.join('Ivy', -18, 20);
    const walls: [string, number, number, number][] = [['wall', -19, 16, 0], ['wall', -17, 16, 0], ['doorway', -19, 24, 0], ['wall', -17, 24, 0]];
    for (const z of [17, 19, 21, 23]) walls.push(['wall', -20, z, 1], ['wall', -16, z, 1]);
    for (const [k, x, z, rot] of walls) {
      w.move(ivy, -18, 20);
      const r = await place(w, ivy, k as never, x, z, rot);
      expect(r, `${k} ${x},${z} ${r.message}`).toMatchObject({ ok: true });
    }
    const board = w.building!.index.get((await place(w, ivy, 'menu_board', -17, 16, 0, 0, { text: MENU })).pieceId!)!;
    const oak = await w.join('Oak', -19.5, 23.5);
    expect(await order(w, oak, board.id, 0, menuRev(board.text!))).toMatchObject({ ok: false, code: 'too_far', text: MENU_TEXT.tooFar });
    w.move(oak, -18, 20);
    w.clock.advance(1000);
    expect((await order(w, oak, board.id, 0, menuRev(board.text!))).ok).toBe(true);
    await w.close();
  });

  it('a block either way gets the neutral text', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    await w.moderation.block(w.ctx, ivy, { target: oak });
    expect(await order(w, oak, board.id, 0, rev)).toMatchObject({ ok: false, code: 'refused', text: 'This menu isn’t taking your order.' });
    await w.moderation.unblock(w.ctx, ivy, { target: oak });
    await w.moderation.block(w.ctx, oak, { target: ivy });
    expect(await order(w, oak, board.id, 0, rev)).toMatchObject({ ok: false, code: 'refused', text: MENU_TEXT.refused });
    // Even with the builder offline.
    await w.leave(ivy);
    expect(await order(w, oak, board.id, 0, rev)).toMatchObject({ ok: false, code: 'refused' });
    expect(w.ctx.getPlayer(oak)!.held).toBe('');
    await w.close();
  });

  it('per-orderer and per-menu daily caps; the activity rate limit', async () => {
    const { w, oak, board, rev } = await shop();
    for (let i = 0; i < C.perOrdererDaily; i++) {
      expect((await order(w, oak, board.id, i % 3, rev)).ok, `order ${i + 1}`).toBe(true);
      later(w);
    }
    expect(await order(w, oak, board.id, 0, rev)).toMatchObject({ ok: false, code: 'orderer_cap', text: MENU_TEXT.ordererCap });
    // Another orderer still may; then the menu's own cap (today's row as stored: 300 orders).
    const elm = await w.join('Elm', INSIDE.x + 0.5, INSIDE.z);
    expect((await order(w, elm, board.id, 0, rev)).ok).toBe(true);
    await w.close();

    const s = await shop();
    await s.w.persistence.forWorld('default').setKv(`menu:tally:${s.board.id}:${day(s.w)}`, { lines: {}, by: {}, total: C.perMenuDaily });
    expect(await order(s.w, s.oak, s.board.id, 0, s.rev)).toMatchObject({ ok: false, code: 'menu_cap', text: MENU_TEXT.menuCap });
    // The rate limit: a burst beyond the activity bucket is refused (and nothing is served).
    s.w.clock.advance(10_000);
    const before = (s.w.received(s.oak, 'menu_result') as MenuResultPayload[]).length;
    for (let i = 0; i < CONFIG.rateLimits.activity.capacity + 2; i++) await s.w.building!.orderFromMenu(s.w.ctx, s.oak, { pieceId: s.board.id, line: 0, rev: 'x' });
    const burst = (s.w.received(s.oak, 'menu_result') as MenuResultPayload[]).slice(before);
    expect(burst.filter((r) => r.code === 'rate_limited').length).toBeGreaterThanOrEqual(2);
    expect(burst.find((r) => r.code === 'rate_limited')!.text).toBe(MENU_TEXT.rateLimited);
    expect(s.w.received(s.oak, 'rate_limited').length).toBeGreaterThanOrEqual(2);
    await s.w.close();
  });

  it('the builder’s tally counts only accepted orders, goes to the builder only, and starts at 0 each world-day', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    const elm = await w.join('Elm', INSIDE.x + 0.5, INSIDE.z + 0.5);
    await order(w, oak, board.id, 0, 'stale');
    w.move(oak, STAND.x, STAND.z);
    await order(w, oak, board.id, 0, rev);
    w.move(oak, INSIDE.x, INSIDE.z);
    expect(await w.building!.menuTally(board.id, day(w))).toEqual({ pieceId: board.id, day: day(w), counts: [0, 0, 0], total: 0 });
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    expect((await order(w, elm, board.id, 1, rev)).ok).toBe(true);
    expect(await w.building!.menuTally(board.id, day(w))).toEqual({ pieceId: board.id, day: day(w), counts: [1, 1, 0], total: 2 });
    const tallies = w.received(ivy, 'menu_tally') as MenuTallyPayload[];
    expect(tallies.at(-1)!.counts).toEqual([1, 1, 0]);
    expect(w.received(oak, 'menu_tally')).toEqual([]);
    expect(w.received(elm, 'menu_tally')).toEqual([]);
    // Persisted in the world kv, today's key only.
    const row = await w.persistence.forWorld('default').getKv<{ total: number }>(`menu:tally:${board.id}:${day(w)}`);
    expect(row!.total).toBe(2);
    // The next world-day starts at 0; yesterday's row is pruned on the day roll.
    const d0 = day(w);
    w.clock.advance(DAY_MS);
    expect(day(w)).toBe(d0 + 1);
    w.building!.tick!(w.ctx, 50);
    await new Promise((r) => setTimeout(r, 30));
    expect(await w.building!.menuTally(board.id, day(w))).toMatchObject({ counts: [0, 0, 0], total: 0 });
    expect(await w.persistence.forWorld('default').getKv(`menu:tally:${board.id}:${d0}`)).toBeNull();
    // Opening one's own menu sends the tally; someone else's does not.
    w.clearSent();
    w.move(ivy, INSIDE.x, INSIDE.z);
    const it = await w.interact(ivy, `bp:${board.id}`);
    expect(it).toMatchObject({ ok: true, ui: { panel: 'menu', pieceId: board.id, rev } });
    await new Promise((r) => setTimeout(r, 30));
    expect(w.received(ivy, 'menu_tally')).toHaveLength(1);
    await w.interact(oak, `bp:${board.id}`);
    await new Promise((r) => setTimeout(r, 30));
    expect(w.received(oak, 'menu_tally')).toEqual([]);
    await w.close();
  });

  it('the note to the builder is at most once a minute, counts only', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    const notes = () => (w.received(ivy, 'menu_tally') as MenuTallyPayload[]).filter((t) => t.note).map((t) => t.note!);
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    expect(notes()).toEqual([{ orders: 1, text: 'One order from your menu', at: w.clock.t }]);
    for (let i = 0; i < 2; i++) {
      later(w);
      w.building!.tick!(w.ctx, 50);
      expect((await order(w, oak, board.id, 1, rev)).ok).toBe(true);
    }
    w.building!.tick!(w.ctx, 50);
    expect(notes()).toHaveLength(1);
    w.clock.advance(C.noteIntervalMs);
    w.building!.tick!(w.ctx, 50);
    await new Promise((r) => setTimeout(r, 30));
    expect(notes()).toEqual([
      { orders: 1, text: 'One order from your menu', at: expect.any(Number) },
      { orders: 2, text: '2 orders from your menu', at: w.clock.t },
    ]);
    w.clock.advance(C.noteIntervalMs);
    w.building!.tick!(w.ctx, 50);
    expect(notes()).toHaveLength(2);
    await w.close();
  });

  it('no message to a third session contains the item name; nothing changes but held and stats.orders', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    const elm = await w.join('Elm', INSIDE.x + 0.6, INSIDE.z + 0.6);
    const far = await w.join('Far', 30, 30);
    const before = JSON.parse(JSON.stringify(w.ctx.getProfile(oak)));
    const stateBefore = JSON.parse(JSON.stringify(w.ctx.getPlayer(oak)!.toJSON()));
    w.clearSent();
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    later(w);
    expect((await order(w, oak, board.id, 1, rev)).ok).toBe(true);
    w.clock.advance(CONFIG.activities.sipCooldownMs + 10);
    await w.activities.handle(w.ctx, oak, { station: 'drink', action: 'sip' });
    w.clock.advance(C.noteIntervalMs);
    w.building!.tick!(w.ctx, 50);
    w.activities.tick!(w.ctx, 2100);
    await new Promise((r) => setTimeout(r, 30));
    for (const sid of [elm, far, ivy]) {
      const got = w.sent.filter((s) => s.to === sid);
      for (const s of got) for (const name of ['Fig cake', 'fig cake', 'Mint tea', 'mint tea']) expect(JSON.stringify(s.payload), `${s.type} to ${sid}`).not.toContain(name);
    }
    // Elm (nearby) saw the cup in hand and heard it: an activity event with the item id, no text.
    expect((w.received(elm, 'activity_event') as { kind: string; data?: unknown }[]).filter((e) => e.kind === 'cup').map((e) => e.data)).toEqual([{ item: 'order_parcel' }, { item: 'order_cup' }]);
    expect(w.received(far, 'activity_event').filter((e) => (e as { kind: string }).kind === 'cup')).toEqual([]);
    // No economy: the profile changed only by its order counter.
    const after = JSON.parse(JSON.stringify(w.ctx.getProfile(oak)));
    expect(after.stats.orders).toBe(2);
    delete after.stats.orders;
    expect(after).toEqual(before);
    const stateAfter = JSON.parse(JSON.stringify(w.ctx.getPlayer(oak)!.toJSON()));
    expect(stateAfter.held).toBe('order_cup');
    expect({ ...stateAfter, held: stateBefore.held, anim: stateBefore.anim, animSeq: stateBefore.animSeq }).toEqual(stateBefore);
    void HUT;
    await w.close();
  });

  it('removing the board (owner or admin) deletes the piece and its tally keys', async () => {
    const { w, ivy, oak, board, rev } = await shop();
    expect((await order(w, oak, board.id, 0, rev)).ok).toBe(true);
    const key = `menu:tally:${board.id}:${day(w)}`;
    await new Promise((r) => setTimeout(r, 30));
    expect((await w.persistence.forWorld('default').getKv<{ total: number }>(key))!.total).toBe(1);
    expect(await w.building!.adminRemove([board.id])).toEqual([board.id]);
    expect(w.building!.index.get(board.id)).toBeUndefined();
    expect(await w.persistence.sql.query('SELECT id FROM build_pieces WHERE id = $1', [board.id])).toEqual([]);
    expect(await w.persistence.forWorld('default').getKv(key)).toBeNull();
    expect(await w.persistence.forWorld('default').getKv<string[]>('menu:tally:index')).toEqual([]);
    // The owner's own removal, too.
    const b2 = w.building!.index.get((await place(w, ivy, 'menu_board', HUT.x0 + 1, HUT.z0, 0, 0, { text: MENU })).pieceId!)!;
    later(w);
    expect((await order(w, oak, b2.id, 0, menuRev(b2.text!))).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 30));
    await w.building!.remove(w.ctx, ivy, { reqId: 9, id: b2.id });
    expect(await w.persistence.forWorld('default').getKv(`menu:tally:${b2.id}:${day(w)}`)).toBeNull();
    await w.close();
  });
});
