/**
 * Drag to build — the send queue (pure; clock, timers, validation and sending are injected, so it
 * runs under a fake clock in tests).
 *
 * A drag's pieces go to the server one ordinary request at a time (C2S.buildPlace / buildRemove, the
 * same messages a single click sends): no batch message, no privilege. The queue
 *  - keeps one request in flight and sends the next only when a token of the build bucket is free
 *    (a mirror of CONFIG.rateLimits.build: 8 burst, 2 per second), so it never trips the limit itself;
 *  - re-validates every request just before sending it, against the index as it is then — pieces the
 *    queue placed a moment ago included (on a slope the next wall's foundation follows the first);
 *  - skips a cell the shared predicate or the server refuses for its position (occupied, protected,
 *    nature, unsupported, too steep…) and carries on;
 *  - on `rate_limited` waits once (the server's / limiter's retryInMs) and resumes; a second one stops;
 *  - stops on account / world refusals (`player_cap`, `world_cap`, `banned`, `disabled`, `muted`) with
 *    the reason;
 *  - can be cancelled (Esc, leaving build mode, disconnecting): the rest is dropped; nothing already
 *    placed is rolled back (Undo stays explicit).
 */
import type { DragRequest } from './dragPlan.js';

export type QueueItem = { op: 'place'; req: DragRequest } | { op: 'remove'; id: string; level: number; y: number };

export type ItemState = 'waiting' | 'sending' | 'placed' | 'removed' | 'refused' | 'dropped';

export interface ItemStatus {
  state: ItemState;
  reason?: string;
  message?: string;
  pieceId?: string;
}

export type QueuePhase = 'idle' | 'running' | 'done' | 'stopped' | 'cancelled';

export interface QueueSnapshot {
  phase: QueuePhase;
  op: 'place' | 'remove';
  total: number;
  /** 1-based index of the item being worked on (running). */
  current: number;
  done: number;
  refused: number;
  rateWaits: number;
  stopReason?: string;
  stopMessage?: string;
  items: ItemStatus[];
  /** The status line text ("placing 4 of 9…", "7 placed, 2 refused"). */
  text: string;
}

export type CheckResult = { ok: true } | { ok: false; reason: string; message: string };

export interface QueueDeps {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Re-validate an item right before sending it (the shared predicate against the current index). */
  check(item: QueueItem): CheckResult;
  /** Send it. False = not sent: `disconnected` stops the queue, `limited` counts as rate limited (`retryInMs`). */
  send(item: QueueItem, reqId: number): true | { why: 'disconnected' } | { why: 'limited'; retryInMs: number };
  nextReqId(): number;
  /** Called on every change. */
  onUpdate?(s: QueueSnapshot): void;
  /** Bucket mirror (defaults to the build bucket). */
  bucket?: TokenBucket;
  /** Give up waiting for a server answer after this long (ms). */
  answerTimeoutMs?: number;
}

/** Refusals that end the whole drag: they would refuse every other piece too. */
export const STOP_REASONS: ReadonlySet<string> = new Set(['player_cap', 'world_cap', 'banned', 'disabled', 'muted']);

/**
 * A token bucket (capacity, refill per second) — the client's mirror of the server's per-profile
 * build bucket. Every build request the client sends takes a token from it (see actions.ts).
 */
export class TokenBucket {
  private tokens: number;
  private at: number;
  constructor(
    readonly capacity: number,
    readonly refillPerSecond: number,
    private readonly now: () => number,
  ) {
    this.tokens = capacity;
    this.at = now();
  }
  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.at) / 1000) * this.refillPerSecond);
    this.at = t;
  }
  /** ms until a token is free (0 = now). */
  wait(): number {
    this.refill();
    return this.tokens >= 1 ? 0 : Math.ceil(((1 - this.tokens) / this.refillPerSecond) * 1000);
  }
  /** Spend a token (call when wait() is 0; also used for sends outside the queue). */
  take(): void {
    this.refill();
    this.tokens = Math.max(this.tokens - 1, -this.capacity);
  }
  /** The server said "too fast": assume the bucket is empty. */
  drain(): void {
    this.refill();
    this.tokens = Math.min(this.tokens, 0);
  }
  level(): number {
    this.refill();
    return this.tokens;
  }
}

export class DragQueue {
  private items: QueueItem[] = [];
  private status: ItemStatus[] = [];
  private i = 0;
  private phase: QueuePhase = 'idle';
  private inFlight: { reqId: number; index: number } | null = null;
  private timer: unknown = null;
  private answerTimer: unknown = null;
  private rateWaits = 0;
  private stopReason: string | undefined;
  private stopMessage: string | undefined;
  private op: 'place' | 'remove' = 'place';
  readonly bucket: TokenBucket;

  constructor(private readonly deps: QueueDeps) {
    this.bucket = deps.bucket ?? new TokenBucket(8, 2, deps.now);
  }

  /** Start (replacing anything still queued: that is cancelled first). */
  start(items: readonly QueueItem[]): void {
    if (this.phase === 'running') this.cancel();
    this.items = [...items];
    this.status = items.map(() => ({ state: 'waiting' as ItemState }));
    this.i = 0;
    this.rateWaits = 0;
    this.stopReason = this.stopMessage = undefined;
    this.inFlight = null;
    this.op = items[0]?.op ?? 'place';
    this.phase = items.length ? 'running' : 'done';
    this.emit();
    this.pump();
  }

  get running(): boolean {
    return this.phase === 'running';
  }

  /** Request ids this queue is waiting on (the caller routes S2C.buildResult here). */
  owns(reqId: number): boolean {
    return this.inFlight?.reqId === reqId;
  }

  /** The server's answer to one of our requests. */
  result(reqId: number, r: { ok: boolean; reason?: string; message?: string; pieceId?: string; retryInMs?: number }): void {
    if (!this.inFlight || this.inFlight.reqId !== reqId) return;
    const idx = this.inFlight.index;
    this.inFlight = null;
    this.clearAnswerTimer();
    if (this.phase !== 'running') return;
    const it = this.items[idx]!;
    if (r.ok) {
      this.status[idx] = { state: it.op === 'place' ? 'placed' : 'removed', ...(r.pieceId ? { pieceId: r.pieceId } : {}) };
      this.i = idx + 1;
    } else if (r.reason === 'rate_limited') {
      this.bucket.drain();
      if (!this.rateLimited(idx, r.retryInMs ?? this.bucket.wait(), r.message)) return;
    } else if (r.reason && STOP_REASONS.has(r.reason)) {
      this.status[idx] = { state: 'refused', reason: r.reason, message: r.message ?? r.reason };
      return this.stop(r.reason, r.message ?? r.reason);
    } else {
      // A position refusal (or anything about this one cell): skip it and carry on.
      this.status[idx] = { state: 'refused', ...(r.reason ? { reason: r.reason } : {}), message: r.message ?? 'Not here' };
      this.i = idx + 1;
    }
    this.emit();
    this.pump();
  }

  /** Drop the rest (Esc, leaving build mode, disconnecting). Pieces already placed stay. */
  cancel(why = 'cancelled'): boolean {
    if (this.phase !== 'running') return false;
    this.clearTimer();
    this.clearAnswerTimer();
    this.inFlight = null;
    for (let k = 0; k < this.status.length; k++) if (this.status[k]!.state === 'waiting' || this.status[k]!.state === 'sending') this.status[k] = { state: 'dropped' };
    this.phase = 'cancelled';
    this.stopReason = why;
    this.emit();
    return true;
  }

  snapshot(): QueueSnapshot {
    const done = this.status.filter((s) => s.state === 'placed' || s.state === 'removed').length;
    const refused = this.status.filter((s) => s.state === 'refused').length;
    const total = this.items.length;
    const verb = this.op === 'place' ? 'placed' : 'removed';
    let text = '';
    if (this.phase === 'running') text = `${this.op === 'place' ? 'placing' : 'removing'} ${Math.min(total, this.i + 1)} of ${total}…`;
    else if (this.phase === 'done') text = refused ? `${done} ${verb}, ${refused} refused` : `${done} ${verb}`;
    else if (this.phase === 'stopped') text = `${done} ${verb} — stopped: ${this.stopMessage ?? this.stopReason}`;
    else if (this.phase === 'cancelled') text = `${done} ${verb} — the rest was cancelled`;
    return {
      phase: this.phase,
      op: this.op,
      total,
      current: this.phase === 'running' ? Math.min(total, this.i + 1) : 0,
      done,
      refused,
      rateWaits: this.rateWaits,
      ...(this.stopReason ? { stopReason: this.stopReason } : {}),
      ...(this.stopMessage ? { stopMessage: this.stopMessage } : {}),
      items: this.status.map((s) => ({ ...s })),
      text,
    };
  }

  // -------------------------------------------------------------------------

  private emit(): void {
    this.deps.onUpdate?.(this.snapshot());
  }

  /** A rate limit: wait once, then retry the same item; the second one stops. Returns false if stopped. */
  private rateLimited(idx: number, retryInMs: number, message?: string): boolean {
    if (this.rateWaits >= 1) {
      this.status[idx] = { state: 'refused', reason: 'rate_limited', message: message ?? 'Too fast — wait a moment' };
      this.stop('rate_limited', message ?? 'Too fast — wait a moment');
      return false;
    }
    this.rateWaits++;
    this.status[idx] = { state: 'waiting' };
    this.i = idx;
    this.wait(Math.max(50, retryInMs));
    this.emit();
    return false;
  }

  private stop(reason: string, message: string): void {
    this.clearTimer();
    this.clearAnswerTimer();
    for (let k = 0; k < this.status.length; k++) if (this.status[k]!.state === 'waiting' || this.status[k]!.state === 'sending') this.status[k] = { state: 'dropped' };
    this.phase = 'stopped';
    this.stopReason = reason;
    this.stopMessage = message;
    this.emit();
  }

  private wait(ms: number): void {
    this.clearTimer();
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      this.pump();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }
  private clearAnswerTimer(): void {
    if (this.answerTimer !== null) this.deps.clearTimer(this.answerTimer);
    this.answerTimer = null;
  }

  /** Send the next item when nothing is in flight and a token is free. */
  private pump(): void {
    if (this.phase !== 'running' || this.inFlight || this.timer !== null) return;
    while (this.i < this.items.length) {
      const idx = this.i;
      const it = this.items[idx]!;
      // Re-validate now, against the world as it is (earlier pieces of this drag included).
      const c = this.deps.check(it);
      if (!c.ok) {
        this.status[idx] = { state: 'refused', reason: c.reason, message: c.message };
        this.i++;
        this.emit();
        continue;
      }
      const w = this.bucket.wait();
      if (w > 0) {
        this.wait(w);
        return;
      }
      const reqId = this.deps.nextReqId();
      const sent = this.deps.send(it, reqId);
      if (sent !== true) {
        if (sent.why === 'disconnected') {
          this.cancel('disconnected');
          return;
        }
        this.rateLimited(idx, sent.retryInMs);
        return;
      }
      this.bucket.take();
      this.status[idx] = { state: 'sending' };
      this.inFlight = { reqId, index: idx };
      const ms = this.deps.answerTimeoutMs ?? 10_000;
      this.answerTimer = this.deps.setTimer(() => {
        this.answerTimer = null;
        if (this.inFlight?.reqId === reqId) {
          this.inFlight = null;
          this.status[idx] = { state: 'refused', reason: 'no_answer', message: 'No answer from the island' };
          this.stop('no_answer', 'No answer from the island');
        }
      }, ms);
      this.emit();
      return;
    }
    this.phase = 'done';
    this.emit();
  }
}

/** Undo of a drag: its pieces, top storey first (highest first within a storey), so nothing rests on a removed piece. */
export function topDown<T extends { level: number; y: number }>(pieces: readonly T[]): T[] {
  return [...pieces].sort((a, b) => b.level - a.level || b.y - a.y);
}
