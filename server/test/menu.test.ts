/**
 * Brief MN: writing a menu (server/src/building `cleanMenu`, place / Edit words): the stored text is the
 * server's own re-encoding, every field sanitized and filtered, the caps refused with the field named,
 * sign moderation parity (mute, ban, build ban, rate limit, owner-only edit, report, admin removal),
 * restart and late join.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONFIG, menuReportDetails, parseMenu, type BuildSnapshotPayload } from '@elsewhere/shared';
import { createPersistence } from '../src/persistence/index.js';
import { makeWorld } from './helpers.js';
import { BOARD, HUT, MENU, STAND, edit, hut, place } from './menuHelpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

async function world() {
  return makeWorld({ building: { rate: gen } });
}

describe('writing a menu', { timeout: 60_000 }, () => {
  it('the stored text is the server’s own re-encoding; HTML comes back as text', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const raw = '{"l":[["  Fig   cake ", " 2 "],["<b>Tea</b>","","c"]],"t":"  Ivy’s\\n kitchen "}';
    const r = await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: raw });
    expect(r, r.message).toMatchObject({ ok: true });
    const stored = w.building!.index.get(r.pieceId!)!.text!;
    expect(stored).toBe('{"t":"Ivy’s kitchen","l":[["Fig cake","2","p"],["<b>Tea</b>","","c"]]}');
    expect(parseMenu(stored)!.lines[1]!.item).toBe('<b>Tea</b>');
    const db = await w.persistence.sql.query<{ text: string }>('SELECT text FROM build_pieces WHERE id = $1', [r.pieceId]);
    expect(db[0]!.text).toBe(stored);
    await w.close();
  });

  it('every field is filtered', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const r = await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: JSON.stringify({ t: 'shit shop', l: [['shit cake', 'shit', 'p']] }) });
    expect(r.ok).toBe(true);
    const m = parseMenu(w.building!.index.get(r.pieceId!)!.text)!;
    expect(m).toEqual({ title: 's*** shop', lines: [{ item: 's*** cake', price: 's***', serving: 'parcel' }] });
    await w.close();
  });

  it('over-long, empty, malformed, 0- and 9-line menus are refused with the field named', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const C = CONFIG.building.menu;
    const lines = (n: number) => JSON.stringify({ t: '', l: Array.from({ length: n }, (_, i) => [`Item ${i}`, '', 'p']) });
    const cases: [unknown, string, string][] = [
      [undefined, 'text_required', 'menu'],
      ['   ', 'text_required', 'menu'],
      ['Fig cake 2', 'text_required', 'menu'],
      ['{"t":"x","l":[["a"]],"evil":1}', 'text_required', 'menu'],
      ['x'.repeat(C.textMax + 1), 'text_too_long', 'menu'],
      [lines(0), 'text_required', 'lines'],
      [lines(9), 'text_too_long', 'lines'],
      [JSON.stringify({ t: 't'.repeat(C.titleMax + 1), l: [['a']] }), 'text_too_long', 'title'],
      [JSON.stringify({ t: '', l: [['a'], ['i'.repeat(C.itemMax + 1)]] }), 'text_too_long', 'line 2 item'],
      [JSON.stringify({ t: '', l: [['a', 'p'.repeat(C.priceMax + 1)]] }), 'text_too_long', 'line 1 price'],
      [JSON.stringify({ t: '', l: [['   ']] }), 'text_required', 'line 1 item'],
    ];
    for (const [text, reason, field] of cases) {
      const r = await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, text === undefined ? {} : { text: text as string });
      expect(r, String(text).slice(0, 60)).toMatchObject({ ok: false, reason, field });
      expect(r.message).toBeTruthy();
    }
    expect((await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: lines(8) })).ok).toBe(true);
    expect([...w.building!.index.all()].filter((p) => p.kind === 'menu_aframe')).toHaveLength(1);
    await w.close();
  });

  it('muted, banned and build-banned writers are refused; the build rate limit holds', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const b = await w.join('Oak', STAND.x + 1, STAND.z);
    const c = await w.join('Elm', STAND.x - 1, STAND.z);
    const ok = await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: MENU });
    expect(ok.ok).toBe(true);
    await w.moderation.sanction({ profileId: w.ctx.getProfile(a)!.id, kind: 'chat_mute', minutes: 5, reason: 't', createdBy: 'test' });
    expect(await place(w, a, 'menu_aframe', -16, 6.5, 0, 0, { text: MENU })).toMatchObject({ ok: false, reason: 'muted' });
    expect(await edit(w, a, ok.pieceId!, MENU.replace('Fig', 'Plum'))).toMatchObject({ ok: false, reason: 'muted' });
    await w.moderation.sanction({ profileId: w.ctx.getProfile(b)!.id, kind: 'build_ban', minutes: 60, reason: 't', createdBy: 'test' });
    expect(await place(w, b, 'menu_aframe', -16, 6.5, 0, 0, { text: MENU })).toMatchObject({ ok: false, reason: 'banned' });
    await w.moderation.sanction({ profileId: w.ctx.getProfile(c)!.id, kind: 'ban', minutes: 60, reason: 't', createdBy: 'test' });
    expect(await place(w, c, 'menu_aframe', -20, 6.5, 0, 0, { text: MENU })).toMatchObject({ ok: false, reason: 'banned' });
    await w.close();

    const slow = await makeWorld({ building: { rate: { capacity: 1, refillPerSecond: 0.001 } } });
    const s = await slow.join('Ivy', STAND.x, STAND.z);
    expect((await place(slow, s, 'menu_aframe', -18, 6.5, 0, 0, { text: MENU })).ok).toBe(true);
    expect(await place(slow, s, 'menu_aframe', -16, 6.5, 0, 0, { text: MENU })).toMatchObject({ ok: false, reason: 'rate_limited' });
    await slow.close();
  });

  it('Edit words: the builder only (not_owner otherwise), re-encoded and checked like placing', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const b = await w.join('Oak', STAND.x + 1, STAND.z);
    const id = (await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: MENU })).pieceId!;
    expect(await edit(w, b, id, MENU.replace('Fig', 'Plum'))).toMatchObject({ ok: false, reason: 'not_owner' });
    expect(await edit(w, a, id, JSON.stringify({ t: '', l: [] }))).toMatchObject({ ok: false, reason: 'text_required', field: 'lines' });
    expect(await edit(w, a, id, '{"l":[[" Plum  tart ","1"]]}')).toMatchObject({ ok: true });
    expect(w.building!.index.get(id)!.text).toBe('{"t":"","l":[["Plum tart","1","p"]]}');
    const updated = w.received(b, 'build_updated') as { piece: { id: string; text: string } }[];
    expect(updated.at(-1)!.piece.text).toBe('{"t":"","l":[["Plum tart","1","p"]]}');
    await w.close();
  });

  it('a report carries the decoded menu as evidence', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    const b = await w.join('Oak', STAND.x + 1, STAND.z);
    const p = w.building!.index.get((await place(w, a, 'menu_aframe', -18, 6.5, 0, 0, { text: MENU })).pieceId!)!;
    // The client's report of a built piece (client/src/build/actions.ts reportPiece) through the existing report path.
    await w.moderation.report(w.ctx, b, { target: '', profileId: p.ownerId, reason: 'inappropriate_content', details: menuReportDetails(p) });
    const [rep] = await w.persistence.reports.list(5);
    expect(rep!.targetProfileId).toBe(p.ownerId);
    expect(rep!.details).toContain('menu: "Ivy’s kitchen — Fig cake (2), Mint tea [cup], Bread (3 shells)"');
    expect(rep!.details).not.toContain('"l":');
    await w.close();
  });

  it('restart keeps the menu; a late joiner gets it in the snapshot', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-menu-'));
    dirs.push(dir);
    const w1 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), building: { rate: gen } });
    const a = await w1.join('Ivy', STAND.x, STAND.z);
    const id = (await place(w1, a, 'menu_aframe', -18, 6.5, 0, 0, { text: MENU })).pieceId!;
    await new Promise((r) => setTimeout(r, 50));
    await w1.close();
    const w2 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), building: { rate: gen } });
    expect(w2.building!.index.get(id)!.text).toBe(MENU);
    const late = await w2.join('Late', STAND.x, STAND.z);
    const rows = (w2.received(late, 'build_snapshot') as BuildSnapshotPayload[]).flatMap((c) => c.pieces);
    const row = rows.find((r) => r[0] === id)!;
    expect(row[9]).toBe(MENU);
    await w2.close();
  });

  it('a menu board on a finished building is not taken for the building’s name', async () => {
    const w = await world();
    const a = await w.join('Ivy', STAND.x, STAND.z);
    await hut(w, a);
    const r = await place(w, a, 'house_roof', HUT.x, HUT.z, 0, 1, { params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
    expect(r.ok).toBe(true);
    expect((await place(w, a, 'menu_board', BOARD.x, BOARD.z, 2, 0, { text: MENU })).ok).toBe(true); // outside face
    await new Promise((res) => setTimeout(res, 50));
    expect((await w.memory.list({ limit: 50 })).filter((e) => e.kind === 'building_named')).toEqual([]);
    // Control: a name board on the same house is news, with its own words.
    expect((await place(w, a, 'name_board', HUT.x0 + 1, HUT.z1, 0, 0, { text: 'Fern Cottage' })).ok).toBe(true);
    await new Promise((res) => setTimeout(res, 50));
    const named = (await w.memory.list({ limit: 50 })).filter((e) => e.kind === 'building_named');
    expect(named.map((e) => e.data)).toEqual([{ name: 'Fern Cottage' }]);
    await w.close();
  });
});
