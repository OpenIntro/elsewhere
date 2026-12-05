/**
 * Letters, stage 1 (server/src/letters) over real moderation, building and
 * homes services and an in-memory PGlite: the three routes (pinned home as the
 * sender sees it, reply, same-instance co-presence), one neutral refusal for
 * every undeliverable case with distinct internal codes, the specific
 * refusals, privacy (recipient-only, no memory / Gazette, no online signal),
 * persistence across a restart and forged mail requests.
 *
 * The Post House is injected (`inPostHouse` / `inReach`): a 6 x 6 m square on
 * the meadow, so these tests do not depend on the room's furniture.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONFIG, LETTER_POSTED_TEXT, LETTER_UNDELIVERABLE_TEXT, PIECES, getBuilding, getInteractable, spaceAt, type BuildPlacePayload, type BuildResultPayload, type LetterRecipientsPayload, type LetterResultPayload, type LettersPayload, type LettersWaitingPayload, type PieceKind, type Vec2 } from '@elsewhere/shared';
import { createHomes, linkModeration, type HomesService } from '../src/homes/index.js';
import { createLetters, DEFAULT_LETTER_LIMITS, refusalText, type LetterLimits, type LetterRefusal, type LettersService } from '../src/letters/index.js';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';
import { FakeClock, makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

/** The injected Post House: |x − 40| ≤ 3, |z − 40| ≤ 3. */
const POST = { x: 40, z: 40 };
const inPost = (p: Vec2) => Math.abs(p.x - POST.x) <= 3 && Math.abs(p.z - POST.z) <= 3;
/** Just outside its wall. */
const OUTSIDE = { x: 40, z: 44 };

/** The 4 x 4 hut of the homes tests: wall lines x −20..−16, z −1..3, doorway (−19, 3). */
const HUT = { x0: -20, z0: -1, x1: -16, z1: 3, x: -18, z: 1 };
const STAND = { x: -18, z: 5.5 };

let req = 0;
async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  await w.building!.place(w.ctx, sid, { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
async function hut(w: World, sid: string): Promise<string> {
  const b = HUT;
  const segs: [PieceKind, number, number, number][] = [
    ['wall', b.x0 + 1, b.z0, 0],
    ['wall', b.x0 + 3, b.z0, 0],
    ['wall', b.x0, b.z0 + 1, 1],
    ['wall', b.x0, b.z0 + 3, 1],
    ['wall', b.x1, b.z0 + 1, 1],
    ['wall', b.x1, b.z0 + 3, 1],
    ['doorway', b.x0 + 1, b.z1, 0],
    ['wall_window', b.x0 + 3, b.z1, 0],
  ];
  for (const [k, x, z, rot] of segs) expect(await place(w, sid, k, x, z, rot)).toMatchObject({ ok: true });
  expect(await place(w, sid, 'house_roof', b.x, b.z, 0, 1, { params: { w: 4, d: 4, style: 'gable', pitch: 1 } })).toMatchObject({ ok: true });
  return [...w.building!.index.all()].find((p) => p.kind === 'doorway' && p.x === b.x0 + 1 && p.z === b.z1)!.id;
}

async function setup(opts: { persistence?: PersistenceService; clock?: FakeClock; limits?: Partial<LetterLimits>; generousRate?: boolean } = {}) {
  const w = await makeWorld({ building: { rate: gen }, ...(opts.persistence ? { persistence: opts.persistence } : {}), ...(opts.clock ? { clock: opts.clock } : {}) });
  const homes = createHomes({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, building: w.building!, now: w.clock.now, rate: gen });
  linkModeration(w.moderation, homes);
  w.hooks.push(homes);
  await homes.onRoomCreate!(w.ctx);
  const codes: { code: string; from: string; to?: string }[] = [];
  const letters = createLetters({
    persistence: w.persistence,
    moderation: w.moderation,
    homes,
    now: w.clock.now,
    inPostHouse: inPost,
    inReach: (ctx, sid) => {
      const p = ctx.getPlayer(sid);
      return !!p && inPost(p);
    },
    ...(opts.limits ? { limits: opts.limits } : {}),
    ...(opts.generousRate ? { rate: { letter: gen, mailRead: gen, report: gen, social: gen } } : {}),
    log: (e) => void codes.push(e),
  });
  w.hooks.push(letters);
  await letters.onRoomCreate!(w.ctx);
  return { w, homes, letters, codes };
}

const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
const lastResult = (w: World, sid: string) => {
  const all = w.received(sid, 'letter_result') as LetterResultPayload[];
  return all[all.length - 1]!;
};
const lastList = (w: World, sid: string) => {
  const all = w.received(sid, 'letters') as LettersPayload[];
  return all[all.length - 1]!;
};
const lastWaiting = (w: World, sid: string) => {
  const all = w.received(sid, 'letters_waiting') as LettersWaitingPayload[];
  return all[all.length - 1];
};
/** Between sends: past the `letter` rate limit (capacity 3, one per 20 s). */
const breathe = (w: World) => w.clock.advance(25_000);
async function send(w: World, letters: LettersService, sid: string, to: string, text = 'Hello from the Post House.') {
  const out = await letters.send(w.ctx, sid, { to, text });
  return { out, result: lastResult(w, sid) };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

describe('letters: routes and refusals', { timeout: 120_000 }, () => {
  it('accepts a letter via each route: pinned home (as the sender sees it), reply, same-instance co-presence', async () => {
    const { w, homes, letters } = await setup();
    // Route 1: B's home is pinned; A writes from the desk.
    const b = await w.join('Bryony', STAND.x, STAND.z);
    await homes.set(w.ctx, b, { pieceId: await hut(w, b) });
    await homes.pin(w.ctx, b, { on: true });
    const a = await w.join('Alder', POST.x, POST.z);
    let r = await send(w, letters, a, pid(w, b));
    expect(r.out).toMatchObject({ ok: true });
    expect(r.result).toEqual({ action: 'send', ok: true, text: LETTER_POSTED_TEXT });

    // Route 3: C is in the Post House with A, same room.
    const c = await w.join('Cress', POST.x + 1, POST.z);
    breathe(w);
    r = await send(w, letters, a, pid(w, c));
    expect(r.out.ok).toBe(true);

    // Route 2: D (no home) wrote to A while both were in; D leaves the Post House; A can still reply.
    const d = await w.join('Dill', POST.x - 1, POST.z);
    expect((await send(w, letters, d, pid(w, a))).out.ok).toBe(true);
    w.move(d, OUTSIDE.x, OUTSIDE.z);
    breathe(w);
    r = await send(w, letters, a, pid(w, d));
    expect(r.out.ok).toBe(true);

    // The recipients list shows each route.
    await letters.recipients(w.ctx, a);
    const rec = (w.received(a, 'letter_recipients') as LetterRecipientsPayload[]).pop()!.recipients;
    expect(rec.find((x) => x.profileId === pid(w, b))?.routes).toEqual(['home']);
    expect(rec.find((x) => x.profileId === pid(w, c))?.routes).toEqual(['here']);
    expect(rec.find((x) => x.profileId === pid(w, d))?.routes).toEqual(['reply']);
    expect(rec.find((x) => x.profileId === pid(w, a))).toBeUndefined();

    // Route 2 ends when the letter is thrown away.
    w.move(a, POST.x, POST.z);
    await letters.list(w.ctx, a);
    const fromD = lastList(w, a).letters.find((l) => l.fromProfileId === pid(w, d))!;
    await letters.remove(w.ctx, a, { id: fromD.id });
    expect(lastResult(w, a)).toMatchObject({ action: 'delete', ok: true });
    w.clock.advance(86_400_000); // a new day (caps)
    w.move(d, POST.x - 1, POST.z + 10);
    const again = await send(w, letters, a, pid(w, d));
    expect(again.out).toEqual({ ok: false, code: 'no_route' });
    expect(again.result.text).toBe(LETTER_UNDELIVERABLE_TEXT);
    await w.close();
  });

  it('refuses co-presence in ANOTHER room instance, and a pinned home whose owner blocked the sender', async () => {
    const { w, homes, letters } = await setup();
    const other = await w.openRoom('second');
    const a = await w.join('Alder', POST.x, POST.z);
    const c = await other.join('Cress', POST.x, POST.z); // same spot, other instance
    const r = await send(w, letters, a, other.ctx.getProfile(c)!.id);
    expect(r.out).toEqual({ ok: false, code: 'no_route' });
    expect(r.result).toEqual({ action: 'send', ok: false, text: LETTER_UNDELIVERABLE_TEXT });
    // …and C is not offered as a recipient.
    await letters.recipients(w.ctx, a);
    expect((w.received(a, 'letter_recipients') as LetterRecipientsPayload[]).pop()!.recipients).toEqual([]);

    // B pins a home, then blocks A: the pin is hidden from A and the route closes.
    const b = await w.join('Bryony', STAND.x, STAND.z);
    await homes.set(w.ctx, b, { pieceId: await hut(w, b) });
    await homes.pin(w.ctx, b, { on: true });
    await w.moderation.block(w.ctx, b, { profileId: pid(w, a) });
    await tick();
    expect(homes.wireFor(homes.get(pid(w, b))!, pid(w, a)).pinned).toBe(false);
    breathe(w);
    const blocked = await send(w, letters, a, pid(w, b));
    expect(blocked.out.ok).toBe(false);
    expect(blocked.result.text).toBe(LETTER_UNDELIVERABLE_TEXT);
    await letters.recipients(w.ctx, a);
    expect((w.received(a, 'letter_recipients') as LetterRecipientsPayload[]).pop()!.recipients.map((x) => x.profileId)).not.toContain(pid(w, b));
    // Offline owner too (their block list comes from storage).
    await w.leave(b);
    breathe(w);
    expect((await send(w, letters, a, (await w.persistence.sql.query<{ profile_id: string }>('SELECT profile_id FROM homes'))[0]!.profile_id)).out.ok).toBe(false);
    await w.close();
  });

  it('no route, switch off, blocked either way, banned, no such profile: the identical client text, distinct internal codes', async () => {
    const { w, letters, codes } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    const mk = async (name: string) => w.join(name, POST.x + 1, POST.z + 1); // co-present: a route exists
    const far = await w.join('Faraway', 0, 0); // no route
    const off = await mk('Offswitch');
    await letters.receive(w.ctx, off, { on: false });
    const blockedByThem = await mk('Blocker');
    await w.moderation.block(w.ctx, blockedByThem, { profileId: pid(w, a) });
    const blockedByMe = await mk('Blockee');
    await w.moderation.block(w.ctx, a, { profileId: pid(w, blockedByMe) });
    const banned = await mk('Banned');
    await w.moderation.sanction({ profileId: pid(w, banned), kind: 'ban', reason: 'test', createdBy: 'test' });

    const cases: [string, LetterRefusal][] = [
      [pid(w, far), 'no_route'],
      [pid(w, off), 'switched_off'],
      [pid(w, blockedByThem), 'blocked'],
      [pid(w, blockedByMe), 'blocked'],
      [pid(w, banned), 'banned'],
      ['p_nobody_at_all', 'no_profile'],
      [pid(w, a), 'no_profile'], // yourself
    ];
    const texts = new Set<string>();
    for (const [to, code] of cases) {
      const r = await send(w, letters, a, to);
      expect(r.out, `${code} → ${to}`).toEqual({ ok: false, code });
      texts.add(JSON.stringify(r.result));
      expect(codes[codes.length - 1]).toMatchObject({ action: 'send', code });
    }
    expect([...texts]).toEqual([JSON.stringify({ action: 'send', ok: false, text: LETTER_UNDELIVERABLE_TEXT })]);
    // The codes never reach the client.
    for (const s of w.sent.filter((x) => x.to === a && x.type.startsWith('letter'))) expect(JSON.stringify(s.payload)).not.toMatch(/no_route|switched_off|blocked|banned|no_profile/);

    // Switching back on reopens delivery.
    await letters.receive(w.ctx, off, { on: true });
    expect((await send(w, letters, a, pid(w, off))).out.ok).toBe(true);
    await w.close();
  });

  it('muted, out of range / wrong side of the wall, empty, too long, the two daily caps and a full pigeonhole each have their own text', async () => {
    const { w, letters } = await setup();
    const a = await w.join('Alder', POST.x, POST.z);
    const friends = [];
    for (let i = 0; i < 7; i++) friends.push(await w.join(`Friend ${i}`, POST.x + 1, POST.z - 1));
    const to = (i: number) => pid(w, friends[i]!);
    const expectRefused = async (sid: string, recipient: string, code: LetterRefusal, text?: string) => {
      const r = await send(w, letters, sid, recipient, text);
      expect(r.out).toEqual({ ok: false, code });
      expect(r.result).toEqual({ action: 'send', ok: false, text: refusalText(code) });
      expect(r.result.text).not.toBe(LETTER_UNDELIVERABLE_TEXT);
      return r;
    };

    // Wrong side of the wall: just outside the Post House.
    w.move(a, OUTSIDE.x, OUTSIDE.z);
    await expectRefused(a, to(0), 'too_far');
    w.move(a, POST.x, POST.z);
    await expectRefused(a, to(0), 'empty', ' \n​ ');
    await expectRefused(a, to(0), 'too_long', 'x'.repeat(401));
    expect((await send(w, letters, a, to(0), 'y'.repeat(400))).out.ok).toBe(true);

    // 1 per sender → recipient per real day.
    breathe(w);
    await expectRefused(a, to(0), 'pair_cap');
    // 5 per sender per real day.
    for (let i = 1; i < 5; i++) {
      breathe(w);
      expect((await send(w, letters, a, to(i))).out.ok).toBe(true);
    }
    breathe(w);
    await expectRefused(a, to(5), 'daily_cap');
    expect(DEFAULT_LETTER_LIMITS).toEqual({ perDay: 5, perPairPerDay: 1, inboxMax: 50 });
    // The rate limit (3 in a burst).
    const m = friends[6]!;
    await expectRefused(m, to(5), 'empty', '');
    for (let i = 0; i < 3; i++) await send(w, letters, m, to(i), 'quick');
    await expectRefused(m, to(4), 'rate_limited');

    // Muted.
    await w.moderation.sanction({ profileId: pid(w, friends[5]!), kind: 'chat_mute', minutes: 10, reason: 'test', createdBy: 'test' });
    await expectRefused(friends[5]!, to(6), 'muted');

    // A new day: the caps reset.
    w.clock.advance(86_400_000);
    expect((await send(w, letters, a, to(5))).out.ok).toBe(true);
    await w.close();
  });

  it('a full pigeonhole: the oldest READ letter makes room; all unread → "Their pigeonhole is full"', async () => {
    const { w, letters } = await setup({ limits: { inboxMax: 3 }, generousRate: true });
    const b = await w.join('Bryony', POST.x, POST.z);
    const senders = [];
    for (let i = 0; i < 5; i++) senders.push(await w.join(`Sender ${i}`, POST.x + 1, POST.z));
    for (let i = 0; i < 3; i++) {
      w.clock.advance(1000);
      expect((await send(w, letters, senders[i]!, pid(w, b), `letter ${i}`)).out.ok).toBe(true);
    }
    const full = await send(w, letters, senders[3]!, pid(w, b));
    expect(full.out).toEqual({ ok: false, code: 'inbox_full' });
    expect(full.result.text).toBe('Their pigeonhole is full.');
    await letters.list(w.ctx, b); // all three are read now
    w.clock.advance(1000);
    expect((await send(w, letters, senders[3]!, pid(w, b), 'letter 3')).out.ok).toBe(true);
    await letters.list(w.ctx, b);
    expect(lastList(w, b).letters.map((l) => l.text)).toEqual(['letter 1', 'letter 2', 'letter 3']);
    expect(lastList(w, b).letters.map((l) => l.read)).toEqual([true, true, false]);
    expect(await letters.repo.count(pid(w, b))).toBe(3);
    await w.close();
  });
});

describe('letters: the real Post House (default reach and co-presence)', { timeout: 120_000 }, () => {
  it('desk / pigeonholes in reach inside house_3; just outside the wall (still within range) is refused; co-presence counts inside only', async () => {
    const w = await makeWorld();
    const homes = { get: () => undefined, list: () => [], wireFor: () => ({ pinned: false }) } as unknown as HomesService;
    const letters = createLetters({ persistence: w.persistence, moderation: w.moderation, homes, now: w.clock.now });
    w.hooks.push(letters);
    await letters.onRoomCreate!(w.ctx);
    const desk = getInteractable('station_post_desk')!;
    const slots = getInteractable('station_post_pigeonholes')!;
    expect(spaceAt(desk.position)).toBe('house_3');
    expect(spaceAt(slots.position)).toBe('house_3');
    const a = await w.join('Alder', desk.position.x, desk.position.z);
    const b = await w.join('Bryony', slots.position.x, slots.position.z);
    expect((await send(w, letters, a, pid(w, b))).out).toEqual({ ok: true, id: expect.any(String) });
    await letters.list(w.ctx, b);
    expect(lastList(w, b).letters).toHaveLength(1);

    // Walk from the desk station away from the room's centre until outdoors, then a little further.
    const c = getBuilding('house_3')!.position;
    const d = { x: desk.position.x - c.x, z: desk.position.z - c.z };
    const n = Math.hypot(d.x, d.z);
    let out = { ...desk.position };
    for (let k = 0; k < 100 && spaceAt(out) === 'house_3'; k++) out = { x: out.x + (d.x / n) * 0.05, z: out.z + (d.z / n) * 0.05 };
    out = { x: out.x + (d.x / n) * 0.3, z: out.z + (d.z / n) * 0.3 };
    expect(spaceAt(out)).toBe('outdoors');
    expect(Math.hypot(out.x - desk.position.x, out.z - desk.position.z)).toBeLessThan(desk.radius! + CONFIG.interaction.serverSlack);
    const e = await w.join('Elder', out.x, out.z);
    expect((await send(w, letters, e, pid(w, b))).out).toEqual({ ok: false, code: 'too_far' });
    // B is inside, E outside: no co-presence route from B to E.
    w.move(b, desk.position.x, desk.position.z);
    w.clock.advance(25_000);
    expect((await send(w, letters, b, pid(w, e))).out).toEqual({ ok: false, code: 'no_route' });
    await w.close();
  });
});

describe('letters: privacy', { timeout: 120_000 }, () => {
  it('only the recipient lists, reads and deletes; reports carry the text; HTML stays text and profanity is masked', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    const b = await w.join('Bryony', POST.x + 1, POST.z);
    const c = await w.join('Cress', POST.x - 1, POST.z);
    expect((await send(w, letters, a, pid(w, b), '<b>hi</b> <script>alert(1)</script> you shit')).out.ok).toBe(true);

    // Waiting count: B's sessions only.
    await tick();
    expect(lastWaiting(w, b)).toEqual({ count: 1, receiving: true });
    expect(w.received(a, 'letters_waiting').slice(1)).toEqual([]); // A only got its own join-time count
    expect(w.received(c, 'letters_waiting').slice(1)).toEqual([]);

    await letters.list(w.ctx, c);
    expect(lastList(w, c).letters).toEqual([]);
    await letters.list(w.ctx, a);
    expect(lastList(w, a).letters).toEqual([]);
    await letters.list(w.ctx, b);
    const [l] = lastList(w, b).letters;
    expect(l).toMatchObject({ fromProfileId: pid(w, a), fromName: 'Alder', text: '<b>hi</b> <script>alert(1)</script> you s***', read: false });
    expect(lastWaiting(w, b)).toEqual({ count: 0, receiving: true });

    // Reading needs the pigeonholes.
    w.move(b, OUTSIDE.x, OUTSIDE.z);
    w.clearSent();
    await letters.list(w.ctx, b);
    expect(w.received(b, 'letters')).toEqual([]);
    expect(w.received(b, 'error')).toMatchObject([{ code: 'too_far' }]);
    w.move(b, POST.x + 1, POST.z);

    // Neither the sender nor a third player can delete or report it.
    for (const sid of [a, c]) {
      await letters.remove(w.ctx, sid, { id: l!.id });
      expect(lastResult(w, sid)).toMatchObject({ action: 'delete', ok: false });
      await letters.report(w.ctx, sid, { id: l!.id, reason: 'harassment' });
      expect(lastResult(w, sid)).toMatchObject({ action: 'report', ok: false });
    }
    expect(await letters.repo.count(pid(w, b))).toBe(1);
    expect(await w.persistence.reports.list(10)).toEqual([]);

    // B reports it: a normal report with the text as evidence.
    await letters.report(w.ctx, b, { id: l!.id, reason: 'harassment', details: 'not nice' });
    expect(lastResult(w, b)).toMatchObject({ action: 'report', ok: true });
    const [rep] = await w.persistence.reports.list(10);
    expect(rep).toMatchObject({ reporterProfileId: pid(w, b), targetProfileId: pid(w, a), reason: 'harassment', details: 'not nice', status: 'open' });
    expect(rep!.evidence.join('\n')).toContain('<b>hi</b> <script>alert(1)</script> you s***');

    // B deletes it.
    await letters.remove(w.ctx, b, { id: l!.id });
    expect(lastResult(w, b)).toMatchObject({ action: 'delete', ok: true });
    expect(await letters.repo.count(pid(w, b))).toBe(0);
    await w.close();
  });

  it('nothing reaches World Memory or the Gazette input', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const recorded: unknown[] = [];
    const record = w.memory.record.bind(w.memory);
    w.memory.record = async (e) => {
      recorded.push(e);
      return record(e);
    };
    const a = await w.join('Alder', POST.x, POST.z);
    const b = await w.join('Bryony', POST.x + 1, POST.z);
    const before = await w.persistence.events.range(0, Number.MAX_SAFE_INTEGER);
    const kvBefore = await w.persistence.sql.query('SELECT key FROM world_kv ORDER BY key');
    recorded.length = 0;
    const ids: string[] = [];
    for (const [from, to, text] of [
      [a, b, 'secret one'],
      [b, a, 'secret two'],
    ] as const) {
      const r = await letters.send(w.ctx, from, { to: pid(w, to), text });
      if (r.ok) ids.push(r.id);
    }
    await letters.list(w.ctx, b);
    await letters.report(w.ctx, b, { id: ids[0]! });
    await letters.receive(w.ctx, a, { on: false });
    await letters.remove(w.ctx, b, { id: ids[0]! });
    await tick();
    expect(ids).toHaveLength(2);
    expect(recorded).toEqual([]);
    const after = await w.persistence.events.range(0, Number.MAX_SAFE_INTEGER);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toMatch(/secret|letter_/);
    // Only the switch key was added to world kv.
    const kvAfter = (await w.persistence.sql.query<{ key: string }>('SELECT key FROM world_kv ORDER BY key')).map((r) => r.key);
    expect(kvAfter.filter((k) => !kvBefore.some((x) => (x as { key: string }).key === k))).toEqual([`letters:off:${pid(w, a)}`]);
    // Sets: only read ids under letters:read:*.
    const sets = await w.persistence.sql.query<{ set_name: string; member: string }>("SELECT set_name, member FROM world_sets WHERE member LIKE 'letter_%' OR set_name LIKE 'letters%'");
    for (const s of sets) expect(s.set_name).toMatch(/^letters:read:/);
    await w.close();
  });

  it('nothing the sender receives differs between an online and an offline recipient', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    const b = await w.join('Bryony', POST.x + 1, POST.z);
    const c = await w.join('Cress', POST.x - 1, POST.z);
    const bId = pid(w, b);
    const cId = pid(w, c);
    // Both write to A first (co-present), then leave the Post House: A has the reply route to each.
    await send(w, letters, b, pid(w, a));
    await send(w, letters, c, pid(w, a));
    w.move(b, OUTSIDE.x, OUTSIDE.z);
    await w.leave(c); // C goes offline
    await tick();

    const capture = async (to: string, text: string) => {
      w.clearSent();
      await letters.recipients(w.ctx, a);
      const rec = (w.received(a, 'letter_recipients') as LetterRecipientsPayload[])[0]!.recipients.find((x) => x.profileId === to);
      const out = await letters.send(w.ctx, a, { to, text });
      await tick();
      return { rec: { routes: rec?.routes }, ok: out.ok, msgs: w.sent.filter((s) => s.to === a).map((s) => (s.type === 'letter_recipients' ? s.type : s)) };
    };
    const online = await capture(bId, 'same words');
    const bWaiting = lastWaiting(w, b);
    const offline = await capture(cId, 'same words');
    expect(online.ok).toBe(true);
    expect(offline).toEqual(online);
    expect(online.msgs).toEqual(['letter_recipients', { to: a, type: 'letter_result', payload: { action: 'send', ok: true, text: LETTER_POSTED_TEXT } }]);
    // The online recipient was told; the offline one hears at the next join.
    expect(bWaiting).toEqual({ count: 1, receiving: true });
    const back = await w.join('Cress', 0, 0, (await w.persistence.profiles.get(cId))!);
    expect(lastWaiting(w, back)).toEqual({ count: 1, receiving: true });
    await w.close();
  });

  it('the waiting count reaches every session of the recipient’s profile in the room (two tabs), and nobody else', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    const b1 = await w.join('Bryony', POST.x + 1, POST.z);
    const b2 = await w.join('Bryony', 0, 0, w.ctx.getProfile(b1)!); // the same profile in a second tab, outside
    const c = await w.join('Cress', 2, 2);
    w.clearSent();
    expect((await send(w, letters, a, pid(w, b1))).out.ok).toBe(true);
    await tick();
    expect(lastWaiting(w, b1)).toEqual({ count: 1, receiving: true });
    expect(lastWaiting(w, b2)).toEqual({ count: 1, receiving: true });
    expect(lastWaiting(w, a)).toBeUndefined();
    expect(lastWaiting(w, c)).toBeUndefined();
    await w.close();
  });
});

describe('letters: persistence and security', { timeout: 120_000 }, () => {
  it('a restart keeps letters, read state and the receive switch', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-letters-'));
    dirs.push(dir);
    const clock = new FakeClock();
    const s1 = await setup({ persistence: createPersistence({ dataDir: dir }), clock, generousRate: true });
    const a = await s1.w.join('Alder', POST.x, POST.z);
    const b = await s1.w.join('Bryony', POST.x + 1, POST.z);
    const aProfile = s1.w.ctx.getProfile(a)!;
    const bProfile = s1.w.ctx.getProfile(b)!;
    await send(s1.w, s1.letters, a, bProfile.id, 'first');
    await send(s1.w, s1.letters, b, aProfile.id, 'to you');
    await s1.letters.list(s1.w.ctx, b); // B has read "first"
    await s1.letters.receive(s1.w.ctx, a, { on: false });
    await s1.w.persistence.flush();
    await s1.w.close();

    const s2 = await setup({ persistence: createPersistence({ dataDir: dir }), clock, generousRate: true });
    const b2 = await s2.w.join('Bryony', POST.x + 1, POST.z, (await s2.w.persistence.profiles.get(bProfile.id))!);
    expect(lastWaiting(s2.w, b2)).toEqual({ count: 0, receiving: true });
    const a2 = await s2.w.join('Alder', POST.x, POST.z, (await s2.w.persistence.profiles.get(aProfile.id))!);
    expect(lastWaiting(s2.w, a2)).toEqual({ count: 1, receiving: false });
    await s2.letters.list(s2.w.ctx, b2);
    expect(lastList(s2.w, b2).letters).toMatchObject([{ text: 'first', read: true, fromProfileId: aProfile.id }]);
    // A's switch is still off: B's reply cannot be delivered.
    s2.w.clock.advance(86_400_000);
    expect((await send(s2.w, s2.letters, b2, aProfile.id)).out).toEqual({ ok: false, code: 'switched_off' });
    expect(await s2.letters.adminList(bProfile.id)).toMatchObject({ profileId: bProfile.id, receiving: true, letters: [{ text: 'first', read: true }] });
    await s2.w.close();
  });

  it('forged mailRead / mailSend on a letters: box are refused; letterList returns only the caller’s inbox', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    const b = await w.join('Bryony', POST.x + 1, POST.z);
    const c = await w.join('Cress', POST.x - 1, POST.z);
    await send(w, letters, a, pid(w, b), 'for Bryony only');
    w.clearSent();
    await w.interactions.mailRead(w.ctx, c, { mailboxId: `letters:${pid(w, b)}` });
    await w.interactions.mailSend(w.ctx, c, { mailboxId: `letters:${pid(w, b)}`, text: 'sneaky' });
    expect(w.received(c, 'mail')).toEqual([]);
    expect(w.received(c, 'error')).toMatchObject([{ code: 'not_found' }, { code: 'not_found' }]);
    expect(await letters.repo.count(pid(w, b))).toBe(1);
    // A forged letterList carries no box: C gets C's (empty) pigeonhole.
    await (letters.list as (ctx: unknown, sid: string, m: unknown) => Promise<void>)(w.ctx, c, { mailboxId: `letters:${pid(w, b)}`, profileId: pid(w, b) });
    expect(lastList(w, c).letters).toEqual([]);
    expect(JSON.stringify(w.sent.filter((s) => s.to === c))).not.toContain('for Bryony only');
    await letters.list(w.ctx, b);
    expect(lastList(w, b).letters.map((l) => l.text)).toEqual(['for Bryony only']);
    await w.close();
  });

  it('bad payloads are refused without throwing', async () => {
    const { w, letters } = await setup({ generousRate: true });
    const a = await w.join('Alder', POST.x, POST.z);
    for (const m of [{}, { to: 5, text: 'x' }, { to: 'x'.repeat(200), text: 'hi' }, { to: null, text: null }] as unknown[]) {
      const out = await letters.send(w.ctx, a, m as never);
      expect(out.ok).toBe(false);
    }
    await letters.remove(w.ctx, a, { id: 42 } as never);
    await letters.receive(w.ctx, a, { on: 'yes' } as never);
    expect(lastResult(w, a)).toMatchObject({ action: 'receive', ok: false });
    await w.close();
  });
});
