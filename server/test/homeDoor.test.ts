/**
 * Things by your home's door (cycle 04, Brief HD) over real moderation,
 * building, homes and letters services and an in-memory PGlite:
 *  - the letterbox ("hl:<profileId>"): owner only, reads through the letters
 *    service's own list path and marks letters read everywhere;
 *  - the guest book ("hb:<profileId>"): once per world-day, removal rules, the
 *    neutral block text, chat-mute, the inside-or-doorway rule (no signing
 *    through a wall), nothing in `state.activities` / World Memory, cleared and
 *    re-homed;
 *  - the player-card and reply routes for letters (same instance, chat
 *    proximity, the neutral refusal), and the unread count reaching every
 *    session of a profile.
 *
 * Interacts go through `act`, which does exactly what WorldRoom.handleInteract
 * does: resolve the id, check range + same space, then hand "hl:" / "hb:" to
 * the homes door module.
 */
import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  HOME_BOOK_REFUSED_TEXT,
  LETTER_POSTED_TEXT,
  LETTER_UNDELIVERABLE_TEXT,
  PIECES,
  dist,
  getInteractable,
  homeBookId,
  homeLetterboxId,
  sameSpace,
  type BuildPlacePayload,
  type BuildResultPayload,
  type HomeBookPayload,
  type HomeBookResultPayload,
  type HomeDoorInteractPayload,
  type InteractResult,
  type LetterResultPayload,
  type LettersPayload,
  type LettersWaitingPayload,
  type PieceKind,
  type Vec2,
} from '@elsewhere/shared';
import { createHomes, linkModeration, type HomesService } from '../src/homes/index.js';
import { createLetters, type LettersService } from '../src/letters/index.js';
import { DAY_MS, makeWorld, type World } from './helpers.js';

const gen = { capacity: 1000, refillPerSecond: 1000 };

/** The injected Post House: |x − 40| ≤ 3, |z − 40| ≤ 3 (as in letters.test.ts). */
const POST = { x: 40, z: 40 };
const inPost = (p: Vec2) => Math.abs(p.x - POST.x) <= 3 && Math.abs(p.z - POST.z) <= 3;
/** The 4 x 4 hut: wall lines x −20..−16, z −1..3, doorway (−19, 3) facing south. */
const HUT = { x0: -20, z0: -1, x1: -16, z1: 3, x: -18, z: 1 };
const STAND = { x: -18, z: 5.5 };
const INSIDE = { x: -18.2, z: 1.6 };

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
  return [...w.building!.index.all()].find((p) => p.kind === 'doorway' && p.x === b.x0 + 1 && p.z === b.z1 && p.ownerId === pid(w, sid))!.id;
}

async function setup() {
  const w = await makeWorld({ building: { rate: gen } });
  const homes = createHomes({ persistence: w.persistence, memory: w.memory, moderation: w.moderation, building: w.building!, now: w.clock.now, rate: gen, doorRate: { homeBook: gen, report: gen } });
  linkModeration(w.moderation, homes);
  w.hooks.push(homes);
  await homes.onRoomCreate!(w.ctx);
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
    rate: { letter: gen, mailRead: gen, report: gen, social: gen },
  });
  w.hooks.push(letters);
  await letters.onRoomCreate!(w.ctx);
  return { w, homes, letters };
}
/** A owns the hut and made it home. */
async function withHome() {
  const s = await setup();
  const a = await s.w.join('Alder', STAND.x, STAND.z);
  const door = await hut(s.w, a);
  await s.homes.set(s.w.ctx, a, { pieceId: door });
  expect(s.homes.get(pid(s.w, a))).toBeDefined();
  return { ...s, a, door };
}

const pid = (w: World, sid: string) => w.ctx.getProfile(sid)!.id;
const last = <T>(w: World, sid: string, type: string): T | undefined => {
  const all = w.received(sid, type as never) as T[];
  return all[all.length - 1];
};
const tick = () => new Promise((r) => setTimeout(r, 20));

/** WorldRoom.handleInteract for "hl:" / "hb:": resolve, range + same space, then the door module. */
async function act(w: World, homes: HomesService, sid: string, id: string, extra: Omit<HomeDoorInteractPayload, 'id'> = {}): Promise<InteractResult> {
  const target = getInteractable(id);
  if (!target) return { id, ok: false, error: 'not_found' };
  const p = w.ctx.getPlayer(sid)!;
  const range = (target.radius ?? CONFIG.interaction.radius) + CONFIG.interaction.serverSlack;
  if (dist(p, target.position) > range || !sameSpace(p, target.position)) return { id, ok: false, error: 'too_far' };
  return homes.door.interact(w.ctx, sid, target, { id, ...extra });
}
/** Stand right by a door thing (inside the hut). */
function by(w: World, sid: string, id: string): void {
  const it = getInteractable(id)!;
  w.move(sid, it.position.x, it.position.z - 0.4);
}
const bookResult = (w: World, sid: string) => last<HomeBookResultPayload>(w, sid, 'home_book_result');
const book = (w: World, sid: string) => last<HomeBookPayload>(w, sid, 'home_book');

describe('home door: the letterbox', { timeout: 120_000 }, () => {
  it('owner only: a forged hl: interact, list or mailRead by another profile gets nothing', async () => {
    const { w, homes, letters, a } = await withHome();
    const lb = homeLetterboxId(pid(w, a));
    const it = getInteractable(lb)!;
    expect(it.kind).toBe('home_letterbox');
    expect(it.kind).not.toBe('mailbox');
    // A letter for A (from B in the Post House with A… then A goes home).
    const b = await w.join('Bryony', POST.x, POST.z);
    w.move(a, POST.x + 1, POST.z);
    expect(await letters.send(w.ctx, b, { to: pid(w, a), text: 'Private words for Alder.' })).toMatchObject({ ok: true });
    w.move(a, INSIDE.x, INSIDE.z);

    // B walks into A's house and stands at A's letterbox.
    by(w, b, lb);
    w.clearSent();
    const forged = await act(w, homes, b, lb);
    expect(forged).toEqual({ id: lb, ok: false, error: 'forbidden' });
    await letters.list(w.ctx, b);
    w.interactions.mailRead(w.ctx, b, { mailboxId: lb });
    await w.interactions.mailSend(w.ctx, b, { mailboxId: lb, text: 'forged' });
    await tick();
    const toB = w.sent.filter((s) => s.to === b);
    expect(toB.filter((s) => s.type === 'letters' || s.type === 'mail')).toEqual([]);
    expect(JSON.stringify(toB)).not.toContain('Private words');
    expect(toB.filter((s) => s.type === 'error').map((s) => (s.payload as { code: string }).code)).toEqual(['too_far', 'not_found', 'not_found']);
    await w.close();
  });

  it('the owner reads at home; letters read there show as read at the Post House (and on every session of the owner)', async () => {
    const { w, homes, letters, a } = await withHome();
    const lb = homeLetterboxId(pid(w, a));
    const a2 = await w.join('Alder', INSIDE.x, INSIDE.z, w.ctx.getProfile(a)); // a second tab of the same profile
    const b = await w.join('Bryony', POST.x, POST.z);
    w.move(a, POST.x + 1, POST.z);
    expect(await letters.send(w.ctx, b, { to: pid(w, a), text: 'Hello neighbour.' })).toMatchObject({ ok: true });
    for (const s of [a, a2]) expect(last<LettersWaitingPayload>(w, s, 'letters_waiting')?.count).toBe(1);

    // Not reachable from outside the wall (in range of the letterbox, but behind the window wall).
    const it = getInteractable(lb)!;
    w.move(a, it.position.x, HUT.z1 + 0.6);
    expect(dist(w.ctx.getPlayer(a)!, it.position)).toBeLessThan(it.radius! + CONFIG.interaction.serverSlack);
    expect(await act(w, homes, a, lb)).toMatchObject({ ok: false, error: 'too_far' });
    await letters.list(w.ctx, a);
    expect(last<{ code: string }>(w, a, 'error')?.code).toBe('too_far');

    by(w, a, lb);
    expect(await act(w, homes, a, lb)).toEqual({ id: lb, ok: true, ui: { panel: 'activity', station: lb } });
    await letters.list(w.ctx, a);
    const listed = last<LettersPayload>(w, a, 'letters')!;
    expect(listed.letters.map((l) => [l.text, l.read])).toEqual([['Hello neighbour.', false]]);
    // Marked read everywhere: both sessions' counts drop to 0…
    for (const s of [a, a2]) expect(last<LettersWaitingPayload>(w, s, 'letters_waiting')?.count).toBe(0);
    // …and the Post House pigeonholes show it as read.
    w.move(a, POST.x, POST.z + 1);
    await letters.list(w.ctx, a);
    expect(last<LettersPayload>(w, a, 'letters')!.letters.map((l) => l.read)).toEqual([true]);
    await w.close();
  });
});

describe('home door: the guest book', { timeout: 120_000 }, () => {
  it('a visitor signs once per world-day; the owner sees it live; nothing in state.activities or World Memory', async () => {
    const { w, homes, a } = await withHome();
    const hb = homeBookId(pid(w, a));
    expect(getInteractable(hb)?.kind).toBe('home_book');
    const recorded: unknown[] = [];
    const record = w.memory.record.bind(w.memory);
    w.memory.record = async (e) => {
      recorded.push(e);
      return record(e);
    };
    const activitiesBefore = [...w.state.activities.keys()].sort();
    // The owner has the book open.
    by(w, a, hb);
    expect(await act(w, homes, a, hb)).toMatchObject({ ok: true, ui: { panel: 'activity', station: hb } });
    expect(book(w, a)).toEqual({ owner: pid(w, a), entries: [], signedToday: false });
    // The owner may not sign their own book.
    await act(w, homes, a, hb, { action: 'sign', text: 'me' });
    expect(bookResult(w, a)).toMatchObject({ ok: false, text: 'This is your own book — visitors sign it.' });

    const c = await w.join('Cress', INSIDE.x, INSIDE.z);
    by(w, c, hb);
    await act(w, homes, c, hb);
    await act(w, homes, c, hb, { action: 'sign', text: '  What a <b>lovely</b> hut!  ' });
    expect(bookResult(w, c)).toEqual({ owner: pid(w, a), action: 'sign', ok: true, text: 'Signed. Thank you for visiting.' });
    // Pushed to the owner (open viewer) and to C.
    const seen = book(w, a)!;
    expect(seen.entries).toHaveLength(1);
    expect(seen.entries[0]).toMatchObject({ authorProfileId: pid(w, c), authorName: 'Cress' });
    expect(seen.entries[0]!.text).toContain('lovely');
    expect(book(w, c)!.signedToday).toBe(true);
    // Once a world-day.
    await act(w, homes, c, hb, { action: 'sign', text: 'again' });
    expect(bookResult(w, c)).toMatchObject({ ok: false, text: 'You have signed this book today already.' });
    w.clock.advance(DAY_MS);
    await act(w, homes, c, hb, { action: 'sign', text: 'Back the next day.' });
    expect(bookResult(w, c)).toMatchObject({ ok: true });
    expect(book(w, a)!.entries.map((e) => e.text)).toEqual([seen.entries[0]!.text, 'Back the next day.']);
    expect(seen.entries[0]!.text.trim()).toBe(seen.entries[0]!.text);
    // Length and content validation.
    const d = await w.join('Dill', INSIDE.x, INSIDE.z);
    by(w, d, hb);
    await act(w, homes, d, hb, { action: 'sign', text: 'x'.repeat(121) });
    expect(bookResult(w, d)).toMatchObject({ ok: false, text: 'Keep it under 120 characters.' });
    await act(w, homes, d, hb, { action: 'sign', text: '   ' });
    expect(bookResult(w, d)).toMatchObject({ ok: false, text: 'Write something first.' });
    await act(w, homes, d, hb, { action: 'sign', text: 'You are a shit host' });
    expect(bookResult(w, d)).toMatchObject({ ok: true });
    expect(book(w, a)!.entries.at(-1)!.text).not.toMatch(/shit/i);

    await tick();
    expect([...w.state.activities.keys()].sort()).toEqual(activitiesBefore);
    expect(JSON.stringify([...w.state.activities.values()].map((v) => v.toJSON()))).not.toContain('lovely');
    // (Making the home is remembered once, asynchronously, by the homes service; the book never is.)
    expect(recorded.filter((e) => (e as { kind: string }).kind !== 'home_made')).toEqual([]);
    expect(JSON.stringify(recorded)).not.toContain('lovely');
    await w.close();
  });

  it('removal: the owner takes down any entry, the author their own, anyone else is refused; anyone may report', async () => {
    const { w, homes, a } = await withHome();
    const hb = homeBookId(pid(w, a));
    const c = await w.join('Cress', INSIDE.x, INSIDE.z);
    const d = await w.join('Dill', INSIDE.x, INSIDE.z);
    for (const s of [a, c, d]) by(w, s, hb);
    await act(w, homes, a, hb);
    await act(w, homes, c, hb, { action: 'sign', text: 'From Cress' });
    await act(w, homes, d, hb, { action: 'sign', text: 'From Dill' });
    const entries = book(w, a)!.entries;
    const fromC = entries.find((e) => e.text === 'From Cress')!;
    const fromD = entries.find((e) => e.text === 'From Dill')!;
    // D may not take down C's entry.
    await act(w, homes, d, hb, { action: 'remove', entryId: fromC.id });
    expect(bookResult(w, d)).toMatchObject({ action: 'remove', ok: false, text: 'Only the owner of this home or the person who wrote it can take it down.' });
    // D reports C's entry.
    await act(w, homes, d, hb, { action: 'report', entryId: fromC.id });
    expect(bookResult(w, d)).toMatchObject({ action: 'report', ok: true });
    const [rep] = await w.persistence.reports.list(10);
    expect(rep).toMatchObject({ reporterProfileId: pid(w, d), targetProfileId: pid(w, c) });
    expect(rep!.evidence.join(' ')).toContain('From Cress');
    // The author removes their own; the owner removes anyone's.
    await act(w, homes, d, hb, { action: 'remove', entryId: fromD.id });
    expect(bookResult(w, d)).toMatchObject({ action: 'remove', ok: true });
    await act(w, homes, a, hb, { action: 'remove', entryId: fromC.id });
    expect(bookResult(w, a)).toMatchObject({ action: 'remove', ok: true, text: 'Taken down.' });
    expect(book(w, a)!.entries).toEqual([]);
    // Removing it again: gone.
    await act(w, homes, a, hb, { action: 'remove', entryId: fromC.id });
    expect(bookResult(w, a)).toMatchObject({ ok: false, text: 'It is not there any more.' });
    await w.close();
  });

  it('a block either way → the neutral text; chat-muted → refused; a signer outside the wall within range → refused', async () => {
    const { w, homes, a } = await withHome();
    const hb = homeBookId(pid(w, a));
    const blockedByOwner = await w.join('Burdock', INSIDE.x, INSIDE.z);
    const blockerOfOwner = await w.join('Briar', INSIDE.x, INSIDE.z);
    const muted = await w.join('Mallow', INSIDE.x, INSIDE.z);
    const outside = await w.join('Oxeye', STAND.x, STAND.z);
    await w.moderation.block(w.ctx, a, { profileId: pid(w, blockedByOwner) });
    await w.moderation.block(w.ctx, blockerOfOwner, { profileId: pid(w, a) });
    await w.moderation.sanction({ profileId: pid(w, muted), kind: 'chat_mute', minutes: 10, reason: 'test', createdBy: 'test' });
    for (const s of [blockedByOwner, blockerOfOwner, muted]) {
      by(w, s, hb);
      await act(w, homes, s, hb, { action: 'sign', text: 'Hello!' });
    }
    expect(bookResult(w, blockedByOwner)).toMatchObject({ ok: false, text: HOME_BOOK_REFUSED_TEXT });
    expect(bookResult(w, blockerOfOwner)).toMatchObject({ ok: false, text: HOME_BOOK_REFUSED_TEXT });
    expect(HOME_BOOK_REFUSED_TEXT).toBe('You can’t sign this book.');
    expect(bookResult(w, muted)).toMatchObject({ ok: false, text: 'Writing is paused for you right now.' });

    // Behind the wall, right next to the book: within the interaction range, but not inside.
    const it = getInteractable(hb)!;
    for (const p of [
      { x: it.position.x, z: HUT.z1 + 0.6 }, // south, outside the window wall
      { x: HUT.x1 + 0.6, z: it.position.z }, // east, outside the side wall
    ]) {
      w.move(outside, p.x, p.z);
      const r = await act(w, homes, outside, hb, { action: 'sign', text: 'Through the wall' });
      expect(r.error === 'too_far' || bookResult(w, outside)?.text === 'Step inside to use the book.').toBe(true);
      expect(dist(p, it.position)).toBeLessThan(it.radius! + CONFIG.interaction.serverSlack);
      // The door module refuses even without WorldRoom's range check.
      await homes.door.interact(w.ctx, outside, it, { id: hb, action: 'sign', text: 'Through the wall' });
      expect(bookResult(w, outside)).toMatchObject({ ok: false, text: 'Step inside to use the book.' });
      expect(await homes.door.interact(w.ctx, outside, it, { id: hb })).toMatchObject({ ok: false, error: 'too_far' });
    }
    // From the doorway band it works.
    w.move(outside, HUT.x0 + 1.7, HUT.z1 + 0.3); // in the opening (0.7 m off its centre), a step out
    await act(w, homes, outside, hb, { action: 'sign', text: 'From the doorstep' });
    expect(bookResult(w, outside)).toMatchObject({ ok: true });
    await w.close();
  });

  it('home cleared → neither resolves; re-homed on the same door → the old entries return', async () => {
    const { w, homes, a, door } = await withHome();
    const hb = homeBookId(pid(w, a));
    const lb = homeLetterboxId(pid(w, a));
    const c = await w.join('Cress', INSIDE.x, INSIDE.z);
    by(w, c, hb);
    await act(w, homes, c, hb);
    await act(w, homes, c, hb, { action: 'sign', text: 'Kept for later' });
    expect(bookResult(w, c)).toMatchObject({ ok: true });
    await homes.clear(w.ctx, a);
    expect(getInteractable(hb)).toBeUndefined();
    expect(getInteractable(lb)).toBeUndefined();
    expect(book(w, c)).toMatchObject({ closed: true, entries: [] });
    expect(await act(w, homes, c, hb, { action: 'sign', text: 'x' })).toEqual({ id: hb, ok: false, error: 'not_found' });
    w.clock.advance(10_000);
    await homes.set(w.ctx, a, { pieceId: door });
    expect(getInteractable(hb)).toBeDefined();
    expect(getInteractable(lb)).toBeDefined();
    by(w, c, hb);
    await act(w, homes, c, hb);
    expect(book(w, c)!.entries.map((e) => e.text)).toEqual(['Kept for later']);
    await w.close();
  });
});

describe('letters: the player-card and reply routes', { timeout: 120_000 }, () => {
  it('same instance and within chat proximity → posted; another instance or out of range → the neutral text', async () => {
    const { w, letters } = await setup();
    const a = await w.join('Alder', 10, 10);
    const b = await w.join('Bryony', 14, 10); // 4 m away, far from the Post House
    const r = await letters.send(w.ctx, b, { to: pid(w, a), text: 'Nice to meet you.', via: 'card' } as never);
    expect(r).toMatchObject({ ok: true });
    expect(last<LetterResultPayload>(w, b, 'letter_result')).toEqual({ action: 'send', ok: true, text: LETTER_POSTED_TEXT });
    expect(last<LettersWaitingPayload>(w, a, 'letters_waiting')?.count).toBe(1);

    // Out of chat range.
    const c = await w.join('Cress', 10 + CONFIG.chat.proximityRadius + 5, 10);
    const far = await letters.send(w.ctx, c, { to: pid(w, a), text: 'Hello from far away.', via: 'card' } as never);
    expect(far).toEqual({ ok: false, code: 'no_route' });
    expect(last<LetterResultPayload>(w, c, 'letter_result')).toEqual({ action: 'send', ok: false, text: LETTER_UNDELIVERABLE_TEXT });

    // Same spot, another room instance.
    const other = await w.openRoom('second');
    const d = await other.join('Dill', 11, 10);
    const elsewhere = await letters.send(other.ctx, d, { to: pid(w, a), text: 'Hello from the other room.', via: 'card' } as never);
    expect(elsewhere).toEqual({ ok: false, code: 'no_route' });
    expect(last<LetterResultPayload>(other, d, 'letter_result')).toEqual({ action: 'send', ok: false, text: LETTER_UNDELIVERABLE_TEXT });

    // A block either way still closes the card route, with the same text.
    const e = await w.join('Eyebright', 12, 10);
    await w.moderation.block(w.ctx, a, { profileId: pid(w, e) });
    expect(await letters.send(w.ctx, e, { to: pid(w, a), text: 'Hi', via: 'card' } as never)).toEqual({ ok: false, code: 'blocked' });
    expect(last<LetterResultPayload>(w, e, 'letter_result')?.text).toBe(LETTER_UNDELIVERABLE_TEXT);
    // Nothing tells A anything about refused letters.
    expect(last<LettersWaitingPayload>(w, a, 'letters_waiting')?.count).toBe(1);
    await w.close();
  });

  it('reply: from your own letterbox to someone who wrote to you; nobody else', async () => {
    const { w, homes, letters, a } = await withHome();
    const b = await w.join('Bryony', POST.x, POST.z);
    const c = await w.join('Cress', POST.x + 1, POST.z + 1);
    w.move(a, POST.x + 1, POST.z);
    expect(await letters.send(w.ctx, b, { to: pid(w, a), text: 'Write back?' })).toMatchObject({ ok: true });
    // At home, by the letterbox.
    by(w, a, homeLetterboxId(pid(w, a)));
    expect(homes.door.atOwnLetterbox(w.ctx, a)).toBe(true);
    expect(await letters.send(w.ctx, a, { to: pid(w, b), text: 'Of course!', via: 'reply' } as never)).toMatchObject({ ok: true });
    w.clock.advance(86_400_000);
    expect(await letters.send(w.ctx, a, { to: pid(w, c), text: 'Hi Cress', via: 'reply' } as never)).toEqual({ ok: false, code: 'no_route' });
    expect(last<LetterResultPayload>(w, a, 'letter_result')?.text).toBe(LETTER_UNDELIVERABLE_TEXT);
    // A plain (desk) letter from home: walk to the desk.
    expect(await letters.send(w.ctx, a, { to: pid(w, b), text: 'And again' })).toEqual({ ok: false, code: 'too_far' });
    // Away from home and the Post House, a reply has nowhere to be written.
    w.move(a, 10, 10);
    expect(await letters.send(w.ctx, a, { to: pid(w, b), text: 'From the road', via: 'reply' } as never)).toEqual({ ok: false, code: 'too_far' });
    expect(last<LetterResultPayload>(w, a, 'letter_result')?.text).toBe('Open your letterbox or your pigeonhole to reply.');
    await w.close();
  });
});
