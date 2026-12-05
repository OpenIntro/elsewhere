/**
 * Drag to build — the send queue (client/src/build/dragQueue.ts) under a fake clock: pacing to the
 * 8-burst / 2-per-second build bucket, one ordinary request at a time; position refusals skipped;
 * a rate limit waited out once, then a stop; account / world refusals stop with the reason; cancel;
 * Undo top-down; and on a slope each request re-validated against the pieces placed before it.
 */
import { describe, expect, it } from 'vitest';
import { PIECES, PieceIndex, validatePlacement, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import type { DragRequest } from '../src/build/dragPlan.js';
import { DragQueue, TokenBucket, topDown, type CheckResult, type QueueItem, type QueueSnapshot } from '../src/build/dragQueue.js';

/** A fake clock with timers. */
function clock() {
  let t = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      timers.set(++id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    /** Advance, firing due timers in order. */
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        let next: [number, { at: number; fn: () => void }] | null = null;
        for (const e of timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
    pending: () => timers.size,
  };
}

const req = (x: number, kind: PieceKind = 'floor', z = 0, level = 0): DragRequest => ({ kind, variant: PIECES[kind].variants[0]!.id, x, z, rot: 0, level });
const places = (n: number): QueueItem[] => Array.from({ length: n }, (_, i) => ({ op: 'place', req: req(i * 2) }));

/**
 * A queue wired to a fake server: `answer(item, reqId)` decides each result (default ok), answered
 * after `rtt` ms. Records what was sent and when.
 */
function harness(opts: { answer?: (it: QueueItem, n: number) => { ok: boolean; reason?: string; message?: string; retryInMs?: number }; check?: (it: QueueItem) => CheckResult; rtt?: number; bucket?: [number, number] } = {}) {
  const c = clock();
  const sent: { at: number; item: QueueItem; reqId: number }[] = [];
  const updates: QueueSnapshot[] = [];
  let reqSeq = 0;
  const rtt = opts.rtt ?? 20;
  const q: DragQueue = new DragQueue({
    now: c.now,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    bucket: new TokenBucket(opts.bucket?.[0] ?? 8, opts.bucket?.[1] ?? 2, c.now),
    nextReqId: () => ++reqSeq,
    check: opts.check ?? (() => ({ ok: true })),
    send(item, reqId) {
      sent.push({ at: c.now(), item, reqId });
      const n = sent.length;
      c.setTimer(() => {
        const a = opts.answer ? opts.answer(item, n) : { ok: true };
        q.result(reqId, { ...a, ...(a.ok ? { pieceId: `p${reqId}` } : {}) });
      }, rtt);
      return true;
    },
    onUpdate: (s) => updates.push(s),
  });
  return { q, c, sent, updates };
}

describe('pacing', () => {
  it('paces to an 8-burst, 2-per-second bucket: one request in flight, the 9th waits for a token', () => {
    const h = harness({ rtt: 20 });
    h.q.start(places(16));
    h.c.advance(20_000);
    expect(h.sent.length).toBe(16);
    const at = h.sent.map((s) => s.at);
    // The burst: one after another as each answer comes back (20 ms round trips).
    for (let i = 0; i < 8; i++) expect(at[i]).toBe(i * 20);
    // Then one token every 500 ms.
    for (let i = 8; i < 16; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(i === 8 ? 340 : 480);
    // Never more than the bucket allows in any window: ≤ 8 + 2/s · t.
    for (let i = 0; i < at.length; i++) for (let j = i; j < at.length; j++) expect(j - i + 1).toBeLessThanOrEqual(8 + Math.floor(((at[j]! - at[i]!) / 1000) * 2) + 1);
    const s = h.q.snapshot();
    expect(s.phase).toBe('done');
    expect(s.text).toBe('16 placed');
    // "placing 4 of 9…" while running.
    expect(h.updates.some((u) => u.text === 'placing 4 of 16…')).toBe(true);
  });

  it('never has two requests in flight', () => {
    const h = harness({ rtt: 300, bucket: [8, 100] });
    h.q.start(places(5));
    h.c.advance(250);
    expect(h.sent.length).toBe(1);
    h.c.advance(5000);
    expect(h.sent.length).toBe(5);
    expect(h.sent.map((s) => s.at)).toEqual([0, 300, 600, 900, 1200]);
  });
});

describe('refusals', () => {
  it('skips occupied / protected / nature and carries on ("7 placed, 3 refused")', () => {
    const by: Record<number, string> = { 2: 'occupied', 4: 'protected', 7: 'nature' };
    const h = harness({ answer: (_it, n) => (by[n] ? { ok: false, reason: by[n], message: `no: ${by[n]}` } : { ok: true }) });
    h.q.start(places(10));
    h.c.advance(30_000);
    const s = h.q.snapshot();
    expect(h.sent.length).toBe(10);
    expect(s.phase).toBe('done');
    expect(s.done).toBe(7);
    expect(s.refused).toBe(3);
    expect(s.text).toBe('7 placed, 3 refused');
    expect(s.items[1]).toEqual({ state: 'refused', reason: 'occupied', message: 'no: occupied' });
    expect(s.items[3]!.reason).toBe('protected');
    expect(s.items[6]!.reason).toBe('nature');
  });

  it('re-validates before sending: a cell the shared predicate refuses now is not sent, and the rest go on', () => {
    const h = harness({ check: (it) => (it.op === 'place' && it.req.x === 4 ? { ok: false, reason: 'overlap', message: 'Overlaps another piece' } : { ok: true }) });
    h.q.start(places(4));
    h.c.advance(10_000);
    expect(h.sent.map((s) => (s.item as { req: DragRequest }).req.x)).toEqual([0, 2, 6]);
    expect(h.q.snapshot().items[2]).toEqual({ state: 'refused', reason: 'overlap', message: 'Overlaps another piece' });
    expect(h.q.snapshot().text).toBe('3 placed, 1 refused');
  });

  it('on rate_limited waits retryInMs once and resends the same piece; a second one stops', () => {
    const h = harness({ answer: (_it, n) => (n === 3 || n === 6 ? { ok: false, reason: 'rate_limited', message: 'Too fast', retryInMs: 1500 } : { ok: true }) });
    h.q.start(places(8));
    h.c.advance(20 + 20 + 20); // 3 sent, 3rd answered rate_limited
    expect(h.sent.length).toBe(3);
    h.c.advance(1400);
    expect(h.sent.length).toBe(3); // still waiting
    h.c.advance(200);
    expect(h.sent.length).toBeGreaterThanOrEqual(4);
    // Resent exactly retryInMs after the refusal arrived.
    expect(h.sent[3]!.at).toBe(60 + 1500);
    // The same piece again.
    expect(h.sent[3]!.item).toEqual(h.sent[2]!.item);
    h.c.advance(20_000);
    const s = h.q.snapshot();
    expect(s.phase).toBe('stopped');
    expect(s.stopReason).toBe('rate_limited');
    expect(s.rateWaits).toBe(1);
    expect(h.sent.length).toBe(6);
    expect(s.done).toBe(4);
    expect(s.items.filter((i) => i.state === 'dropped').length).toBe(3);
    expect(s.text).toBe('4 placed — stopped: Too fast');
  });

  it('a send the local limiter refuses counts as the one rate-limit wait', () => {
    const c = clock();
    let limited = 1;
    const sent: number[] = [];
    let reqSeq = 0;
    const q: DragQueue = new DragQueue({
      now: c.now,
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      nextReqId: () => ++reqSeq,
      check: () => ({ ok: true }),
      send(_item, reqId) {
        if (limited-- > 0) return { why: 'limited', retryInMs: 700 };
        sent.push(c.now());
        c.setTimer(() => q.result(reqId, { ok: true }), 10);
        return true;
      },
    });
    q.start(places(2));
    expect(sent.length).toBe(0);
    c.advance(10_000);
    expect(sent[0]).toBe(700);
    expect(q.snapshot().text).toBe('2 placed');
    expect(q.snapshot().rateWaits).toBe(1);
  });

  for (const reason of ['player_cap', 'world_cap', 'banned', 'disabled']) {
    it(`stops on ${reason} with the reason`, () => {
      const h = harness({ answer: (_it, n) => (n === 3 ? { ok: false, reason, message: `refused: ${reason}` } : { ok: true }) });
      h.q.start(places(9));
      h.c.advance(30_000);
      const s = h.q.snapshot();
      expect(h.sent.length).toBe(3);
      expect(s.phase).toBe('stopped');
      expect(s.stopReason).toBe(reason);
      expect(s.text).toBe(`2 placed — stopped: refused: ${reason}`);
      expect(s.items.slice(3).every((i) => i.state === 'dropped')).toBe(true);
      expect(h.c.pending()).toBe(0);
    });
  }

  it('a disconnected send cancels the rest', () => {
    const c = clock();
    const q = new DragQueue({ now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, nextReqId: () => 1, check: () => ({ ok: true }), send: () => ({ why: 'disconnected' }) });
    q.start(places(3));
    expect(q.snapshot().phase).toBe('cancelled');
    expect(q.snapshot().stopReason).toBe('disconnected');
  });
});

describe('cancel', () => {
  it('Esc / leaving build mode / disconnecting drops the rest; nothing placed is rolled back', () => {
    const h = harness({ rtt: 100 });
    h.q.start(places(10));
    h.c.advance(250); // 3 sent, 2 answered
    expect(h.q.cancel()).toBe(true);
    h.c.advance(60_000);
    const s = h.q.snapshot();
    expect(h.sent.length).toBe(3);
    expect(s.phase).toBe('cancelled');
    expect(s.done).toBe(2);
    expect(s.items.filter((i) => i.state === 'dropped').length).toBe(8);
    expect(s.text).toBe('2 placed — the rest was cancelled');
    // A late answer to the request in flight changes nothing.
    h.q.result(3, { ok: true, pieceId: 'late' });
    expect(h.q.snapshot().done).toBe(2);
    expect(h.q.cancel()).toBe(false);
  });
});

describe('undo', () => {
  it('removes a drag top-down: upper storey first, then the highest within a storey', () => {
    const list = [
      { id: 'a', level: 0, y: 1.2 },
      { id: 'b', level: 1, y: 3.8 },
      { id: 'c', level: 0, y: 1.6 },
      { id: 'd', level: 2, y: 6.4 },
      { id: 'e', level: 1, y: 3.9 },
    ];
    expect(topDown(list).map((p) => p.id)).toEqual(['d', 'e', 'b', 'c', 'a']);
    const h = harness();
    h.q.start(topDown(list).map((p) => ({ op: 'remove' as const, id: p.id, level: p.level, y: p.y })));
    h.c.advance(10_000);
    expect(h.sent.map((s) => (s.item as { id: string }).id)).toEqual(['d', 'e', 'b', 'c', 'a']);
    expect(h.q.snapshot().text).toBe('5 removed');
  });
});

describe('on a slope', () => {
  it("the second wall's request is re-validated against the first (it joins the first wall's level)", () => {
    // A slope where a lone wall at x = -4 would stand at its own ground (3.21 m) but, next to the first
    // wall of the run, stands at that wall's level (2.64 m): found by scanning the island.
    const index = new PieceIndex<PieceRecord>();
    const ctx = { index, builderId: 'me', builderPos: null, players: [] };
    const w1 = req(-6, 'wall', -12);
    const w2 = req(-4, 'wall', -12);
    const alone = validatePlacement(w2, ctx);
    expect(alone.ok).toBe(true);
    const seen: { x: number; y: number; others: number }[] = [];
    let n = 0;
    const c = clock();
    const q: DragQueue = new DragQueue({
      now: c.now,
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      nextReqId: () => ++n,
      check(it) {
        if (it.op !== 'place') return { ok: true };
        const v = validatePlacement(it.req, ctx);
        if (v.ok) seen.push({ x: it.req.x, y: v.y, others: index.size });
        return v.ok ? { ok: true } : { ok: false, reason: v.reason, message: v.reason };
      },
      send(it, reqId) {
        // The fake server validates the same way and adds the piece (the broadcast arrives before the result).
        c.setTimer(() => {
          if (it.op === 'place') {
            const v = validatePlacement(it.req, ctx);
            if (v.ok) index.add({ id: `w${reqId}`, kind: v.kind, variant: v.variant, x: v.x, z: v.z, rot: v.rot, level: v.level, y: v.y, ownerId: 'me', ownerName: '' });
          }
          q.result(reqId, { ok: true, pieceId: `w${reqId}` });
        }, 30);
        return true;
      },
    });
    q.start([
      { op: 'place', req: w1 },
      { op: 'place', req: w2 },
    ]);
    c.advance(5000);
    expect(seen.length).toBe(2);
    expect(seen[1]!.others).toBe(1);
    expect(alone.ok && Math.abs(alone.y - seen[0]!.y)).toBeGreaterThan(0.3);
    expect(seen[1]!.y).toBe(seen[0]!.y);
    expect([...index.all()].map((p) => p.y)).toEqual([seen[0]!.y, seen[0]!.y]);
  });
});
