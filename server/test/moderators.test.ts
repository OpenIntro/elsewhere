/**
 * Brief MO: moderating from inside the game (server/src/moderation/moderators.ts). Real services over an
 * in-memory PGlite and the fake RoomContext (helpers.ts); the fake room is registered in roomRegistry so
 * kicks and bans reach it as in production. The admin route runs on a real express app.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, PIECES, interiorAnchor, type ActivityResultPayload, type BuildPlacePayload, type ModReportsPayload, type ModResultPayload, type PieceKind } from '@elsewhere/shared';
import { newGuestProfile } from '../src/auth/index.js';
import { parseModeratorProfiles } from '../src/env.js';
import { AUDIT_BUCKETS, AUDIT_BUCKET_SIZE, MOD_REMOVE_PIECES_MAX, createModeratorTools, type ModeratorTools } from '../src/moderation/moderators.js';
import { createPersistence, type StoredProfile } from '../src/persistence/index.js';
import { roomRegistry } from '../src/rooms/RoomContext.js';
import { makeWorld, type World } from './helpers.js';

const SITE = { x: -17, z: 17 };
const STAND = { x: SITE.x + 1, z: SITE.z - 3 };
const gen = { capacity: 1000, refillPerSecond: 1000 };

let req = 0;
function piece(kind: PieceKind, x: number, z: number): BuildPlacePayload {
  return { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot: 0, level: 0 };
}

function registered(name: string): StoredProfile {
  const p = newGuestProfile(name);
  p.kind = 'registered';
  p.username = name.toLowerCase();
  return p;
}
async function liveSession(w: World, p: StoredProfile, opts: { revoked?: boolean } = {}): Promise<void> {
  await w.persistence.sessions.create({ tokenHash: `h_${p.id}_${Math.random()}`, profileId: p.id, kind: p.kind, createdAt: w.clock.t, expiresAt: w.clock.t + 86_400_000, revokedAt: opts.revoked ? w.clock.t : null });
}

interface Setup {
  w: World;
  tools: ModeratorTools;
  logs: string[];
  warns: string[];
  mod: string;
  modP: StoredProfile;
  mod2: string;
  mod2P: StoredProfile;
  b: string;
  bP: StoredProfile;
  c: string;
  cP: StoredProfile;
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/** A (listed, registered, logged in), A2 (a second listed moderator), B (registered, not listed), C (a listed GUEST). */
async function setup(extraListed: string[] = []): Promise<Setup> {
  const w = await makeWorld({ building: { rate: gen } });
  roomRegistry.add(w.ctx);
  cleanups.push(async () => {
    roomRegistry.delete(w.ctx);
    await w.close();
  });
  const modP = registered('Ash');
  const mod2P = registered('Alder');
  const bP = registered('Birch');
  const cP = newGuestProfile('Cedar');
  for (const p of [modP, mod2P, bP, cP]) await w.persistence.profiles.save(p);
  for (const p of [modP, mod2P, bP]) await liveSession(w, p);
  const logs: string[] = [];
  const warns: string[] = [];
  const tools = createModeratorTools({
    persistence: w.persistence,
    moderation: w.moderation,
    building: w.building,
    activities: w.activities,
    moderatorIds: [modP.id, mod2P.id, cP.id, ...extraListed],
    now: w.clock.now,
    log: (l) => logs.push(l),
    warn: (l) => warns.push(l),
  });
  await tools.load();
  w.hooks.push(tools);
  const mod = await w.join('Ash', STAND.x, STAND.z, modP);
  const mod2 = await w.join('Alder', STAND.x, STAND.z, mod2P);
  const b = await w.join('Birch', STAND.x + 1, STAND.z, bP);
  const c = await w.join('Cedar', STAND.x + 2, STAND.z, cP);
  return { w, tools, logs, warns, mod, modP, mod2, mod2P, b, bP, c, cP };
}

/** Send one C2S.mod as `sid`, advancing the clock enough that the per-profile bucket never refuses. */
async function act(s: Setup, sid: string, payload: unknown): Promise<ModResultPayload> {
  s.w.clock.advance(5_100);
  const r = await s.tools.handle(s.w.ctx, sid, payload);
  const sent = s.w.received(sid, 'mod_result') as ModResultPayload[];
  expect(sent[sent.length - 1]).toEqual(r);
  return r;
}

async function stateOf(s: Setup) {
  const p = s.w.persistence;
  return JSON.stringify({
    sanctions: await p.sanctions.list(1000),
    pieces: [...s.w.building!.index.all()].map((x) => x.id).sort(),
    notes: await p.sql.query('SELECT id, removed_at FROM activity_notes ORDER BY id'),
    reports: await p.reports.list(1000),
    kicked: s.w.kicked.slice(),
    muted: s.w.moderation.chatMutedFor(s.bP.id),
  });
}

async function pinNotice(w: World, sid: string, text: string): Promise<string> {
  const nb = interiorAnchor('town_hall', 'notice_board').position;
  w.move(sid, nb.x, nb.z);
  await w.activities.handle(w.ctx, sid, { station: 'station_hall_notices', action: 'pin', text });
  const r = w.received(sid, 'activity_result') as ActivityResultPayload[];
  expect(r[r.length - 1]!.ok).toBe(true);
  const row = (await w.persistence.sql.query<{ id: string }>('SELECT id FROM activity_notes WHERE profile_id = $1 ORDER BY created_at DESC LIMIT 1', [w.ctx.getProfile(sid)!.id]))[0]!;
  return row.id;
}

/** B's wall, a sign by B, a report on B by C, B chat-muted by the admin: something to forge actions at. */
async function stage(s: Setup) {
  const { w } = s;
  await w.building!.place(w.ctx, s.b, piece('wall', SITE.x, SITE.z));
  await w.building!.place(w.ctx, s.b, piece('floor', SITE.x, SITE.z + 2));
  const bPieces = [...w.building!.index.ownedBy(s.bP.id)].map((p) => p.id);
  expect(bPieces.length).toBe(2);
  await w.building!.place(w.ctx, s.mod2, piece('floor', SITE.x - 2, SITE.z + 2));
  const mod2Piece = [...w.building!.index.ownedBy(s.mod2P.id)][0]!.id;
  const noteB = await pinNotice(w, s.b, 'Birch was here');
  const noteMod2 = await pinNotice(w, s.mod2, 'Alder was here');
  await w.moderation.report(w.ctx, s.c, { target: s.b, reason: 'spam', details: 'flooding' });
  await w.moderation.report(w.ctx, s.b, { target: s.mod2, reason: 'other' });
  const reports = await w.persistence.reports.list(10);
  const repB = reports.find((r) => r.targetProfileId === s.bP.id)!.id;
  const repMod2 = reports.find((r) => r.targetProfileId === s.mod2P.id)!.id;
  const sanB = await w.moderation.sanction({ profileId: s.bP.id, kind: 'build_ban', minutes: 60, reason: 'admin', createdBy: 'admin' });
  const sanMod2 = await w.moderation.sanction({ profileId: s.mod2P.id, kind: 'build_ban', minutes: 60, reason: 'admin', createdBy: 'admin' });
  return { bPieces, mod2Piece, noteB, noteMod2, repB, repMod2, sanB: sanB.id, sanMod2: sanMod2.id };
}

/** Every action, aimed at B's things. */
function everyAction(s: Setup, st: Awaited<ReturnType<typeof stage>>): unknown[] {
  return [
    { action: 'sanction', profileId: s.bP.id, kind: 'chat_mute', minutes: 60, reason: '' },
    { action: 'sanction', profileId: s.bP.id, kind: 'ban', minutes: null, reason: 'forged ban' },
    { action: 'sanction', profileId: s.bP.id, kind: 'build_ban', minutes: 1440, reason: 'forged' },
    { action: 'lift', sanctionId: st.sanB },
    { action: 'kick', profileId: s.bP.id },
    { action: 'removePiece', pieceId: st.bPieces[0] },
    { action: 'removePieces', profileId: s.bP.id },
    { action: 'removeNote', noteId: st.noteB },
    { action: 'listReports' },
    { action: 'resolveReport', reportId: st.repB, note: 'forged' },
  ];
}

describe('MODERATOR_PROFILES parsing', { timeout: 60_000 }, () => {
  it('trims, drops empty items, duplicates and non-id strings', () => {
    expect(parseModeratorProfiles(undefined)).toEqual([]);
    expect(parseModeratorProfiles('')).toEqual([]);
    expect(parseModeratorProfiles(' , ,')).toEqual([]);
    expect(parseModeratorProfiles(' g_a , g_b,,g_a,  g_c ')).toEqual(['g_a', 'g_b', 'g_c']);
    expect(parseModeratorProfiles('g_ok,has space,semi;colon,<script>,' + 'x'.repeat(81))).toEqual(['g_ok']);
    expect(parseModeratorProfiles('g_1b7c0d2e-aaaa-bbbb-cccc-0123456789ab')).toEqual(['g_1b7c0d2e-aaaa-bbbb-cccc-0123456789ab']);
  });

  it('boot: one warning per missing or guest id, one info line with the valid count', async () => {
    const s = await setup(['g_nobody']);
    expect(s.warns).toEqual([
      `[mod] MODERATOR_PROFILES: ${s.cP.id} not active until that profile registers (a guest profile; moderators need a registered account)`,
      '[mod] MODERATOR_PROFILES: g_nobody not active (no such profile yet; it becomes a moderator once that profile exists and is registered)',
    ]);
    expect(s.logs).toContain('[mod] 2 valid moderators (4 listed)');
    expect(s.tools.isModerator(s.modP.id)).toBe(true);
    expect(s.tools.isModerator(s.cP.id)).toBe(false);
    expect(s.tools.isModerator(s.bP.id)).toBe(false);
    expect(await s.tools.list()).toEqual([
      { profileId: s.modP.id, name: 'Ash', kind: 'registered', valid: true },
      { profileId: s.mod2P.id, name: 'Alder', kind: 'registered', valid: true },
      { profileId: s.cP.id, name: 'Cedar', kind: 'guest', valid: false },
      { profileId: 'g_nobody', name: '', kind: 'missing', valid: false },
    ]);
  });
});

describe('who is a moderator (server, per action, from the session)', { timeout: 60_000 }, () => {
  it('S2C.modStatus goes only to valid moderator sessions', async () => {
    const s = await setup();
    const status = s.w.sent.filter((x) => x.type === 'mod_status');
    expect(status.map((x) => x.to).sort()).toEqual([s.mod, s.mod2].sort());
    expect(status.every((x) => JSON.stringify(x.payload) === '{"moderator":true}')).toBe(true);
  });

  it('a registered non-moderator and a listed guest: every forged action refused not_moderator, nothing changes, logged (bounded), never in the ring', async () => {
    const s = await setup();
    const st = await stage(s);
    const before = await stateOf(s);
    for (const [sid, pid] of [
      [s.b, s.bP.id],
      [s.c, s.cP.id],
    ] as const) {
      for (const p of [...everyAction(s, st), { action: 'nope' }, [1, 2], 'x'.repeat(5000), null, { action: 'sanction', profileId: s.mod2P.id, kind: 'ban', minutes: -5, reason: 'x'.repeat(10_000) }]) {
        const r = await act(s, sid, p);
        expect(r).toMatchObject({ ok: false, reason: 'not_moderator' });
      }
      // Not a valid moderator: nothing goes into the audit ring.
      expect(s.tools.audit(1000).filter((e) => e.moderatorId === pid)).toEqual([]);
    }
    expect(s.tools.audit(1000)).toEqual([]);
    expect(await stateOf(s)).toBe(before);
    // Nothing private reached them.
    expect(s.w.sent.some((x) => x.type === 'mod_reports')).toBe(false);
    // Log lines: at most one per profile per 10 s (act() steps the clock 5.1 s: 15 refusals → 8 lines).
    expect(s.logs.filter((l) => l.startsWith(`[mod] ${s.bP.id} `)).length).toBe(8);
    expect(s.logs.some((l) => l.startsWith(`[mod] ${s.bP.id} sanction ${s.bP.id} not_moderator`))).toBe(true);
  });

  it('the check is the session’s own profile: a guest session, a registered-but-guest room copy, a logged-out moderator', async () => {
    const s = await setup();
    // A listed REGISTERED id is not borrowed by a guest session of another profile.
    const g = await s.w.join('Guest', STAND.x, STAND.z);
    expect(await act(s, g, { action: 'listReports' })).toMatchObject({ ok: false, reason: 'not_moderator' });
    expect(await act(s, g, { action: 'listReports', profileId: s.modP.id, moderator: true })).toMatchObject({ ok: false, reason: 'not_moderator' });
    // A listed id whose session joined as a guest (upgraded since): the room's copy says guest → refused.
    const upP = newGuestProfile('Upgraded');
    await s.w.persistence.profiles.save(upP);
    const tools2 = createModeratorTools({ persistence: s.w.persistence, moderation: s.w.moderation, building: s.w.building, activities: s.w.activities, moderatorIds: [upP.id], now: s.w.clock.now, log: () => undefined, warn: () => undefined });
    await tools2.load();
    const up = await s.w.join('Upgraded', STAND.x, STAND.z, upP);
    await s.w.persistence.profiles.save({ ...upP, kind: 'registered', username: 'upgraded' });
    await liveSession(s.w, { ...upP, kind: 'registered' });
    expect(await tools2.sessionIsModerator(s.w.ctx, up)).toBe(false);
    // The moderator demoted in storage (kind changed) is refused on the next action, no caching.
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: true });
    await s.w.persistence.sql.write("UPDATE profiles SET kind = 'guest' WHERE id = $1", [s.modP.id]);
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: false, reason: 'not_moderator' });
    await s.w.persistence.sql.write("UPDATE profiles SET kind = 'registered' WHERE id = $1", [s.modP.id]);
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: true });
    // Logged out everywhere (every session revoked): the socket left open is no longer a moderator.
    await s.w.persistence.sessions.revokeAllForProfile(s.modP.id, s.w.clock.t);
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: false, reason: 'not_moderator' });
  });
});

describe('moderator actions', { timeout: 120_000 }, () => {
  it('sanction: durations, reasons, mute / build ban / ban, lift; self and moderator-on-moderator refused', async () => {
    const s = await setup();
    const A = s.mod;
    const target = s.bP.id;
    // Durations: only MOD_DURATIONS.
    for (const [kind, minutes] of [
      ['chat_mute', 30],
      ['chat_mute', null],
      ['chat_mute', '60'],
      ['build_ban', 60],
      ['build_ban', null],
      ['ban', 60],
      ['ban', -1440],
      ['ban', 1440.5],
      ['ban', undefined],
    ] as const) {
      expect(await act(s, A, { action: 'sanction', profileId: target, kind, minutes, reason: 'a good reason' })).toMatchObject({ ok: false, reason: 'bad_request' });
    }
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'warn', minutes: 60, reason: 'x' })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(await act(s, A, { action: 'sanction', profileId: ['x'], kind: 'chat_mute', minutes: 60, reason: '' })).toMatchObject({ ok: false, reason: 'bad_request' });
    // Reasons: a ban and a build ban need 3..200 chars after sanitizing.
    for (const kind of ['ban', 'build_ban'] as const) {
      for (const reason of ['', '  ', 'ab', ' a​​b ', undefined, 42]) {
        expect(await act(s, A, { action: 'sanction', profileId: target, kind, minutes: 1440, reason })).toMatchObject({ ok: false, reason: 'reason_required' });
      }
    }
    // Self / another moderator (valid or a listed guest) / missing.
    expect(await act(s, A, { action: 'sanction', profileId: s.modP.id, kind: 'chat_mute', minutes: 60, reason: '' })).toMatchObject({ ok: false, reason: 'self' });
    expect(await act(s, A, { action: 'sanction', profileId: s.mod2P.id, kind: 'ban', minutes: null, reason: 'abc' })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'sanction', profileId: 'g_nobody', kind: 'chat_mute', minutes: 60, reason: '' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await s.w.persistence.sanctions.list(100)).toEqual([]);
    // A listed GUEST (C) is not a moderator: no protection either (it can be muted, then lifted).
    expect(await act(s, A, { action: 'sanction', profileId: s.cP.id, kind: 'chat_mute', minutes: 60, reason: '' })).toMatchObject({ ok: true });
    const onC = (await s.w.persistence.sanctions.active(s.w.clock.t, s.cP.id))[0]!;
    expect(await act(s, A, { action: 'lift', sanctionId: onC.id })).toMatchObject({ ok: true });

    // Mute 1 h: B cannot chat; createdBy names the moderator.
    const r1 = await act(s, A, { action: 'sanction', profileId: target, kind: 'chat_mute', minutes: 60, reason: '' });
    expect(r1).toMatchObject({ ok: true, text: 'Birch can’t chat for 1 hour.' });
    expect(s.w.moderation.chatMutedFor(target)).toBe(60 * 60_000);
    const mute = (await s.w.persistence.sanctions.active(s.w.clock.t, target))[0]!;
    expect(mute).toMatchObject({ kind: 'chat_mute', createdBy: `mod:${s.modP.id}`, reason: 'moderator action' });
    // Lift: B may chat again.
    expect(await act(s, A, { action: 'lift', sanctionId: mute.id })).toMatchObject({ ok: true, text: 'Lifted Birch’s chat mute.' });
    expect(s.w.moderation.chatMutedFor(target)).toBe(0);
    expect(await act(s, A, { action: 'lift', sanctionId: mute.id })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await act(s, A, { action: 'lift', sanctionId: 42 })).toMatchObject({ ok: false, reason: 'bad_request' });
    // A sanction on another moderator (by the admin) cannot be lifted by a moderator; nor one on yourself.
    const onMod2 = await s.w.moderation.sanction({ profileId: s.mod2P.id, kind: 'chat_mute', minutes: 60, reason: 'admin', createdBy: 'admin' });
    const onSelf = await s.w.moderation.sanction({ profileId: s.modP.id, kind: 'build_ban', minutes: 60, reason: 'admin', createdBy: 'admin' });
    expect(await act(s, A, { action: 'lift', sanctionId: onMod2.id })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'lift', sanctionId: onSelf.id })).toMatchObject({ ok: false, reason: 'self' });
    // Build ban 7 days with a reason (3-200 chars after sanitizing: over 200 is refused, not truncated).
    const long = `Griefing‮ the square ${'x'.repeat(400)}`;
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'build_ban', minutes: 10080, reason: long })).toMatchObject({ ok: false, reason: 'reason_required' });
    const exact = `Griefing‮ the square ${'x'.repeat(200 - 'Griefing the square '.length)}`;
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'build_ban', minutes: 10080, reason: exact })).toMatchObject({ ok: true, text: 'Birch can’t build for 7 days.' });
    const bb = (await s.w.persistence.sanctions.active(s.w.clock.t, target)).find((x) => x.kind === 'build_ban')!;
    expect(bb.reason.length).toBe(200);
    expect(bb.reason.startsWith('Griefing the square')).toBe(true);
    expect(bb.expiresAt).toBe(bb.createdAt + 10080 * 60_000);
    // Ban for good: B is kicked from every room ('banned').
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'ban', minutes: null, reason: 'hate speech' })).toMatchObject({ ok: true, text: 'Birch is banned for good.' });
    expect(s.w.kicked).toEqual([s.b]);
    expect(await s.w.moderation.isBanned(target)).toBe(true);
    const audit = s.tools.audit(1000);
    expect(audit[0]).toMatchObject({ moderatorId: s.modP.id, action: 'sanction', target, ok: true, detail: 'ban permanent' });
  });

  it('reason length: 201 refused, 200 accepted, 3 accepted, 2 refused (ban, build ban, mute, kick)', async () => {
    const s = await setup();
    const A = s.mod;
    const target = s.bP.id;
    const clear = async () => {
      for (const x of await s.w.persistence.sanctions.active(s.w.clock.t, target)) await s.w.moderation.revokeSanction(x.id);
    };
    for (const kind of ['build_ban', 'ban'] as const) {
      expect(await act(s, A, { action: 'sanction', profileId: target, kind, minutes: 1440, reason: 'r'.repeat(201) })).toMatchObject({ ok: false, reason: 'reason_required' });
      expect(await act(s, A, { action: 'sanction', profileId: target, kind, minutes: 1440, reason: 'ab' })).toMatchObject({ ok: false, reason: 'reason_required' });
      expect(await s.w.persistence.sanctions.active(s.w.clock.t, target)).toEqual([]);
      for (const reason of ['r'.repeat(200), 'abc']) {
        expect(await act(s, A, { action: 'sanction', profileId: target, kind, minutes: 1440, reason })).toMatchObject({ ok: true });
        const got = (await s.w.persistence.sanctions.active(s.w.clock.t, target)).find((x) => x.kind === kind)!;
        expect(got.reason).toBe(reason);
        await clear();
      }
    }
    // A mute's reason is optional but capped the same way; so is a kick's.
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'chat_mute', minutes: 60, reason: 'm'.repeat(201) })).toMatchObject({ ok: false, reason: 'reason_required' });
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'chat_mute', minutes: 60, reason: 'm'.repeat(200) })).toMatchObject({ ok: true });
    await clear();
    // 200 code points that are 400 UTF-16 units (the client's maxLength counts units, so it never sends more).
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'build_ban', minutes: 1440, reason: '😀'.repeat(200) })).toMatchObject({ ok: true });
    await clear();
    expect(await act(s, A, { action: 'sanction', profileId: target, kind: 'build_ban', minutes: 1440, reason: '😀'.repeat(201) })).toMatchObject({ ok: false, reason: 'reason_required' });
    const kickedBefore = s.w.kicked.length;
    expect(await act(s, A, { action: 'kick', profileId: target, reason: 'k'.repeat(201) })).toMatchObject({ ok: false, reason: 'reason_required' });
    expect(s.w.kicked.length).toBe(kickedBefore);
  });

  it('kick, removePiece, removePieces (with its cap), removeNote, listReports, resolveReport', async () => {
    const s = await setup();
    const st = await stage(s);
    const A = s.mod;
    // Kick: B only (not found when offline); never a moderator or yourself.
    expect(await act(s, A, { action: 'kick', profileId: s.mod2P.id })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'kick', profileId: s.modP.id })).toMatchObject({ ok: false, reason: 'self' });
    expect(await act(s, A, { action: 'kick', profileId: 'g_offline' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await act(s, A, { action: 'kick', profileId: s.bP.id, reason: 'cool off' })).toMatchObject({ ok: true });
    expect(s.w.kicked).toEqual([s.b]);

    // removePiece: through building.adminRemove (broadcast by 'admin' → the owner's client shows the notice).
    expect(await act(s, A, { action: 'removePiece', pieceId: st.mod2Piece })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'removePiece', pieceId: 'bp_nope' })).toMatchObject({ ok: false, reason: 'not_found' });
    s.w.clearSent();
    expect(await act(s, A, { action: 'removePiece', pieceId: st.bPieces[0] })).toMatchObject({ ok: true, removed: 1 });
    expect(s.w.building!.index.get(st.bPieces[0]!)).toBeUndefined();
    expect(s.w.received(s.b, 'build_removed')).toEqual([{ ids: [st.bPieces[0]], by: 'admin' }]);
    // removePieces: the rest of B's; refused over the cap.
    const spy = vi.spyOn(s.w.building!.index, 'countFor').mockReturnValue(MOD_REMOVE_PIECES_MAX + 1);
    expect(await act(s, A, { action: 'removePieces', profileId: s.bP.id })).toMatchObject({ ok: false, reason: 'failed' });
    spy.mockRestore();
    expect(s.w.building!.index.countFor(s.bP.id)).toBe(1);
    expect(await act(s, A, { action: 'removePieces', profileId: s.bP.id })).toMatchObject({ ok: true, removed: 1, text: 'Removed 1 piece.' });
    expect(await act(s, A, { action: 'removePieces', profileId: s.bP.id })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await act(s, A, { action: 'removePieces', profileId: s.mod2P.id })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(s.w.building!.index.countFor(s.mod2P.id)).toBe(1);

    // removeNote: activities.adminRemoveNote.
    expect(await act(s, A, { action: 'removeNote', noteId: st.noteMod2 })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'removeNote', noteId: st.noteB })).toMatchObject({ ok: true });
    const removedNote = (await s.w.persistence.sql.query<{ removed_by: string }>('SELECT removed_by FROM activity_notes WHERE id = $1', [st.noteB]))[0]!;
    expect(removedNote.removed_by).toBe('admin');
    expect(await act(s, A, { action: 'removeNote', noteId: st.noteB })).toMatchObject({ ok: false, reason: 'not_found' });

    // listReports: only to the asking moderator session; open ones only; names resolved server-side.
    s.w.clearSent();
    expect(await act(s, A, { action: 'listReports' })).toMatchObject({ ok: true, text: '2 open reports.' });
    const sent = s.w.sent.filter((x) => x.type === 'mod_reports');
    expect(sent.map((x) => x.to)).toEqual([A]);
    const rep = sent[0]!.payload as ModReportsPayload;
    expect(rep.reports.map((r) => r.id).sort()).toEqual([st.repB, st.repMod2].sort());
    const rb = rep.reports.find((r) => r.id === st.repB)!;
    expect(rb).toMatchObject({ reason: 'spam', targetProfileId: s.bP.id, targetName: 'Birch', reporterName: 'Cedar', details: 'flooding' });
    expect(Array.isArray(rb.evidence)).toBe(true);
    expect(rep.sanctions.map((x) => x.id).sort()).toEqual([st.sanB, st.sanMod2].sort());
    expect(rep.sanctions.find((x) => x.id === st.sanB)).toMatchObject({ name: 'Birch', kind: 'build_ban', createdBy: 'admin' });

    // resolveReport: status 'closed', the note appended (sanitized, ≤ 200).
    expect(await act(s, A, { action: 'resolveReport', reportId: st.repMod2 })).toMatchObject({ ok: false, reason: 'other_moderator' });
    expect(await act(s, A, { action: 'resolveReport', reportId: 'rep_nope' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await act(s, A, { action: 'resolveReport', reportId: st.repB, note: `Spoke to them\u0000 ${'y'.repeat(300)}` })).toMatchObject({ ok: true, text: 'Report closed.' });
    const closed = (await s.w.persistence.reports.list(10)).find((r) => r.id === st.repB)!;
    expect(closed.status).toBe('closed');
    expect(closed.details).toMatch(new RegExp(`^flooding \\[closed by moderator Ash ${new Date(s.w.clock.t).toISOString().replace(/[.]/g, '\\.')}: Spoke to them y+\\]$`));
    expect(closed.details!.length).toBe('flooding'.length + ` [closed by moderator Ash ${new Date(s.w.clock.t).toISOString()}: `.length + 200 + 1);
    expect(await act(s, A, { action: 'resolveReport', reportId: st.repB })).toMatchObject({ ok: false, reason: 'not_found' });
    // A report without details gets the note alone.
    await s.w.moderation.report(s.w.ctx, s.c, { target: s.b, reason: 'harassment' });
    const fresh = (await s.w.persistence.reports.list(10)).find((r) => r.status === 'open' && r.targetProfileId === s.bP.id)!;
    expect(await act(s, A, { action: 'resolveReport', reportId: fresh.id })).toMatchObject({ ok: true });
    expect((await s.w.persistence.reports.list(10)).find((r) => r.id === fresh.id)!.details).toMatch(/^ \[closed by moderator Ash [^\]]+\]$/);

    // Unknown actions from a moderator: bad_request, audited.
    expect(await act(s, A, { action: 'deleteWorld' })).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(s.tools.audit(1)[0]).toMatchObject({ action: 'invalid', ok: false, reason: 'bad_request' });

    // Reports and sanctions never reached anyone but A (every send of the room).
    const leaks = s.w.sent.filter((x) => x.type === 'mod_reports' && x.to !== A);
    expect(leaks).toEqual([]);
  });

  it('rate limit: the per-profile mod bucket refuses a burst, recovers after refill, and the flood is sampled into the audit', async () => {
    const s = await setup();
    const results: ModResultPayload[] = [];
    for (let i = 0; i < 30; i++) results.push(await s.tools.handle(s.w.ctx, s.mod, { action: 'listReports' }));
    const cap = CONFIG.rateLimits.mod.capacity;
    expect(results.slice(0, cap).every((r) => r.ok)).toBe(true);
    expect(results.slice(cap).every((r) => !r.ok && r.reason === 'rate_limited')).toBe(true);
    // One refusal audited for the flood (the rest within 10 s are dropped), plus the 6 that ran.
    const audit = s.tools.audit(100);
    expect(audit.filter((e) => e.reason === 'rate_limited').length).toBe(1);
    expect(audit.filter((e) => e.ok).length).toBe(cap);
    // A non-moderator is rate-limited the same way (before the moderator check).
    for (let i = 0; i < cap; i++) expect((await s.tools.handle(s.w.ctx, s.b, { action: 'kick', profileId: s.cP.id })).reason).toBe('not_moderator');
    expect((await s.tools.handle(s.w.ctx, s.b, { action: 'kick', profileId: s.cP.id })).reason).toBe('rate_limited');
    s.w.clock.advance(1000 / CONFIG.rateLimits.mod.refillPerSecond + 10);
    expect((await s.tools.handle(s.w.ctx, s.mod, { action: 'listReports' })).ok).toBe(true);
  });

  it('cycle 09 QA: a verified moderator’s own mod flood is refused but never auto-mutes them; anyone else’s flood still does', async () => {
    const s = await setup();
    const settle = () => new Promise((r) => setTimeout(r, 50));
    const flood = async (sid: string, n: number) => {
      const out: string[] = [];
      for (let i = 0; i < n; i++) out.push((await s.tools.handle(s.w.ctx, sid, { action: 'listReports' })).reason ?? 'ok');
      await settle();
      return out;
    };
    const cap = CONFIG.rateLimits.mod.capacity;
    const strikes = CONFIG.moderation.abuseStrikes;
    // The moderator: 30 in a burst, refused after the bucket, and never muted.
    const m = await flood(s.mod, 30);
    expect(m.slice(cap).every((r) => r === 'rate_limited')).toBe(true);
    expect(s.w.moderation.chatMutedFor(s.modP.id)).toBe(0);
    expect((await s.w.persistence.sanctions.list(100)).filter((x) => x.profileId === s.modP.id)).toEqual([]);
    // A registered non-moderator and a listed guest: the same flood mutes them, as before (cap + strikes messages).
    for (const [sid, p] of [[s.b, s.bP], [s.c, s.cP]] as const) {
      await flood(sid, cap + strikes);
      expect(s.w.moderation.chatMutedFor(p.id)).toBeGreaterThan(0);
    }
    // A listed moderator whose sessions are all revoked (logged out, socket left open) is not exempt.
    await s.w.persistence.sql.write('UPDATE sessions SET revoked_at = $1 WHERE profile_id = $2', [s.w.clock.t, s.mod2P.id]);
    await flood(s.mod2, cap + strikes);
    expect(s.w.moderation.chatMutedFor(s.mod2P.id)).toBeGreaterThan(0);
  });

  it('a flood of refusals from profiles that are not moderators: 0 world_kv writes, the ring keeps the moderator’s actions', async () => {
    const s = await setup();
    // The moderator acts first (success + a refusal of their own).
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: true });
    expect(await act(s, s.mod, { action: 'kick', profileId: s.modP.id })).toMatchObject({ ok: false, reason: 'self' });
    await s.tools.flushAudit();
    const ringBefore = s.tools.audit(1000);
    expect(ringBefore.length).toBe(2);
    const kvBefore = JSON.stringify(await s.w.persistence.sql.query('SELECT * FROM world_kv ORDER BY key'));
    const ws = s.w.persistence.worldState;
    const setKv = vi.spyOn(ws, 'setKv');
    const sqlWrite = vi.spyOn(s.w.persistence.sql, 'write');
    // 40 fresh guests × 8 listReports (6 refused not_moderator, then rate-limited), with no clock step.
    const guests: string[] = [];
    for (let i = 0; i < 40; i++) guests.push(await s.w.join(`Flood${i}`, STAND.x, STAND.z));
    s.logs.length = 0;
    for (let round = 0; round < 8; round++) {
      for (const g of guests) {
        const r = await s.tools.handle(s.w.ctx, g, { action: 'listReports' });
        expect(r.ok).toBe(false);
        expect(r.reason).toBe(round < CONFIG.rateLimits.mod.capacity ? 'not_moderator' : 'rate_limited');
      }
    }
    // The registered non-moderator and the listed guest: 1,200 refusals, the clock stepping past the bucket each time.
    for (let i = 0; i < 600; i++) {
      s.w.clock.advance(5_100);
      for (const sid of [s.b, s.c]) expect((await s.tools.handle(s.w.ctx, sid, { action: 'kick', profileId: s.bP.id })).reason).toBe('not_moderator');
    }
    await s.tools.flushAudit();
    expect(setKv).not.toHaveBeenCalled();
    expect(sqlWrite.mock.calls.filter(([q]) => /world_kv/i.test(String(q)))).toEqual([]);
    expect(JSON.stringify(await s.w.persistence.sql.query('SELECT * FROM world_kv ORDER BY key'))).toBe(kvBefore);
    expect(s.tools.audit(1000)).toEqual(ringBefore);
    // Log lines stay bounded: one per guest (all within 10 s), one per 10 s for B and C (600 × 5.1 s ≈ 306 each).
    for (const g of guests) expect(s.logs.filter((l) => l.startsWith(`[mod] ${s.w.ctx.getProfile(g)!.id} `)).length).toBe(1);
    expect(s.logs.filter((l) => l.startsWith(`[mod] ${s.bP.id} `)).length).toBeLessThanOrEqual(310);
    setKv.mockRestore();
    sqlWrite.mockRestore();
    // The moderator's next action still lands after the two kept.
    expect(await act(s, s.mod, { action: 'listReports' })).toMatchObject({ ok: true });
    const ring = s.tools.audit(1000);
    expect(ring.length).toBe(3);
    expect(ring.slice(1)).toEqual(ringBefore);
  });

  it('audit ring: log line + world_kv ring of 20 × 50, wraps at 1,000, survives a restart', async () => {
    const s = await setup();
    const N = 1000;
    const kick = async (i: number) => {
      s.w.clock.advance(5_100);
      await s.tools.handle(s.w.ctx, s.mod, { action: 'kick', profileId: `g_x${i}` });
    };
    for (let i = 0; i < N; i++) await kick(i);
    let audit = s.tools.audit(5000);
    expect(audit.length).toBe(AUDIT_BUCKETS * AUDIT_BUCKET_SIZE);
    expect(audit[0]!.target).toBe(`g_x${N - 1}`);
    expect(audit[999]!.target).toBe('g_x0');
    // The 1,001st entry starts the oldest bucket again: the 50 oldest go, the ring holds the newest 951.
    await kick(N);
    audit = s.tools.audit(5000);
    expect(audit.length).toBe(AUDIT_BUCKETS * AUDIT_BUCKET_SIZE - AUDIT_BUCKET_SIZE + 1);
    expect(audit[0]!.target).toBe(`g_x${N}`);
    expect(audit[audit.length - 1]!.target).toBe('g_x50');
    for (let i = N + 1; i < N + 37; i++) await kick(i);
    await s.tools.flushAudit();
    audit = s.tools.audit(5000);
    expect(audit.length).toBe(950 + 37);
    expect(audit.every((e) => e.moderatorId === s.modP.id && e.action === 'kick' && e.reason === 'not_found')).toBe(true);
    expect(s.logs.filter((l) => l.includes(' kick g_x')).length).toBe(N + 37);
    // Stored: 20 keys, none over 50 entries; a fresh instance reads the same ring and continues it.
    for (let n = 0; n < AUDIT_BUCKETS; n++) expect(((await s.w.persistence.worldState.getKv<{ entries: unknown[] }>(`mod:audit:${n}`))?.entries.length ?? 0) <= AUDIT_BUCKET_SIZE).toBe(true);
    const again = createModeratorTools({ persistence: s.w.persistence, moderation: s.w.moderation, building: s.w.building, activities: s.w.activities, moderatorIds: [s.modP.id], now: s.w.clock.now, log: () => undefined, warn: () => undefined });
    await again.load();
    expect(again.audit(5000)).toEqual(audit);
    s.w.clock.advance(5_100);
    await again.handle(s.w.ctx, s.mod, { action: 'kick', profileId: 'g_after' });
    expect(again.audit(1)[0]!.target).toBe('g_after');
    expect(again.audit(5000).length).toBe(950 + 38);
    // Entries never carry evidence or free text: only the fixed fields.
    for (const e of audit) expect(Object.keys(e).every((k) => ['at', 'moderatorId', 'action', 'target', 'ok', 'reason', 'detail'].includes(k))).toBe(true);
  });

  it('log lines cannot be forged through payload ids', async () => {
    const s = await setup();
    await act(s, s.mod, { action: 'kick', profileId: 'g_a\n[mod] fake ok' });
    expect(s.logs[s.logs.length - 1]).toBe(`[mod] ${s.modP.id} kick g_a??mod??fake?ok not_found`);
  });
});

describe('GET /api/admin/moderators', { timeout: 60_000 }, () => {
  const saved = { token: process.env.ADMIN_TOKEN, mods: process.env.MODERATOR_PROFILES };
  afterEach(() => {
    if (saved.token === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = saved.token;
    if (saved.mods === undefined) delete process.env.MODERATOR_PROFILES;
    else process.env.MODERATOR_PROFILES = saved.mods;
  });

  async function serve(): Promise<{ base: string; close(): Promise<void> }> {
    const express = (await import('express')).default;
    const { createApiRouter } = await import('../src/http/api.js');
    const app = express();
    app.use(createApiRouter());
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    return { base: `http://localhost:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it('404 without ADMIN_TOKEN configured', async () => {
    delete process.env.ADMIN_TOKEN;
    vi.resetModules();
    const s = await serve();
    try {
      const res = await fetch(`${s.base}/api/admin/moderators`, { headers: { authorization: 'Bearer anything-at-all-1234' } });
      expect(res.status).toBe(404);
    } finally {
      await s.close();
    }
  });

  it('401 with a wrong token, 200 with it: the list with validity and the newest audit entries', async () => {
    const TOKEN = 'mod-admin-token-0123456789abcdef';
    const persistence = createPersistence({ dataDir: 'memory://' });
    await persistence.init();
    const mod = registered('Owner');
    const guest = newGuestProfile('Guesty');
    await persistence.profiles.save(mod);
    await persistence.profiles.save(guest);
    process.env.ADMIN_TOKEN = TOKEN;
    process.env.MODERATOR_PROFILES = ` ${mod.id}, ${guest.id} ,g_missing,${mod.id}`;
    vi.resetModules();
    const { initServices } = await import('../src/services.js');
    const svc = await initServices({ persistence });
    const s = await serve();
    try {
      expect((await fetch(`${s.base}/api/admin/moderators`)).status).toBe(401);
      expect((await fetch(`${s.base}/api/admin/moderators`, { headers: { authorization: 'Bearer wrong-token-0123456789abcdef!' } })).status).toBe(401);
      const res = await fetch(`${s.base}/api/admin/moderators`, { headers: { authorization: `Bearer ${TOKEN}` } });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text.includes(TOKEN)).toBe(false);
      const body = JSON.parse(text) as { moderators: unknown[]; audit: unknown[] };
      expect(body.moderators).toEqual([
        { profileId: mod.id, name: 'Owner', kind: 'registered', valid: true },
        { profileId: guest.id, name: 'Guesty', kind: 'guest', valid: false },
        { profileId: 'g_missing', name: '', kind: 'missing', valid: false },
      ]);
      expect(body.audit).toEqual([]);
      expect(svc.moderators.isModerator(mod.id)).toBe(true);
      // Section 4 hook order: `..., letters, weather, moderators, gatherings` (Brief GA's service runs last).
      // Cycle 10 SD: the Seed House garden is appended after gatherings (last).
      expect(svc.hooks.slice(-3)).toEqual([svc.moderators, svc.gatherings, svc.garden]);
    } finally {
      await s.close();
      svc.gazette.stop();
      await persistence.close();
    }
  });
});
