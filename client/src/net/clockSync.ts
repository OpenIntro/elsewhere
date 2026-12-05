/**
 * The client's estimate of the server clock (serverNow() = Date.now() + offset), pure and unit tested.
 *
 * Samples:
 *  - the welcome's `serverTime`, read when the page handles it: a lower bound (a page busy at join reads it
 *    late, seconds late on a phone compiling the world), so it only ever moves the estimate forward;
 *  - S2C.timeSync answers to our own C2S.timeSync `{ t }`: round trip `rtt` = receive − t, estimate
 *    serverTime + rtt / 2 − receive, error at most rtt / 2. A late-handled answer has a long round trip.
 *
 * The target is the sample with the shortest round trip so far (the welcome counts as an infinitely long
 * one), so a late-processed sample never pulls the clock back. What serverNow() uses slews towards the target
 * at `slewRate` (never runs backwards, no visible jump) and snaps only when more than `snapMs` off.
 */
export interface ClockSyncOptions {
  /** Snap instead of slewing when the estimate is more than this far off (ms). */
  snapMs: number;
  /** Slew speed: ms of correction per ms of real time (< 1, so the slewed clock never runs backwards). */
  slewRate: number;
}

export const CLOCK_SYNC_DEFAULTS: ClockSyncOptions = { snapMs: 2000, slewRate: 0.2 };

export class ClockEstimator {
  /** The best estimate of server − client (ms), or null before any sample. */
  target: number | null = null;
  /** The round trip of the sample behind `target` (Infinity: only the welcome). */
  bestRtt = Infinity;
  /** What serverNow() uses now (slews towards target). */
  private applied: number | null = null;
  private appliedAt = 0;
  samples = 0;
  snaps = 0;
  /** The last welcome's own estimate (what the clock ran on before time-sync existed; diagnostics). */
  welcomeEstimate: number | null = null;

  constructor(private readonly opts: ClockSyncOptions = CLOCK_SYNC_DEFAULTS) {}

  /** A fresh join: the welcome's server time, handled at `receivedAt` (client ms). */
  welcome(serverTime: number, receivedAt: number): void {
    const est = serverTime - receivedAt;
    this.welcomeEstimate = est;
    // A new session (maybe a new server): its round-trip samples start over; the welcome is only a lower bound.
    this.bestRtt = Infinity;
    this.samples++;
    this.target = this.target === null ? est : Math.max(this.target, est);
  }

  /** A time-sync answer: `sentAt` (our echoed t) and `receivedAt` in client ms, `serverTime` the server's. */
  sample(sentAt: number, receivedAt: number, serverTime: number): boolean {
    const rtt = receivedAt - sentAt;
    if (!Number.isFinite(rtt) || rtt < 0 || !Number.isFinite(serverTime)) return false;
    this.samples++;
    if (rtt >= this.bestRtt) return false;
    this.bestRtt = rtt;
    this.target = serverTime + rtt / 2 - receivedAt;
    return true;
  }

  /** The offset to use at client time `now` (slewed; snaps when off by more than snapMs). */
  offsetAt(now: number): number {
    if (this.target === null) return 0;
    if (this.applied === null) {
      this.applied = this.target;
      this.appliedAt = now;
      return this.applied;
    }
    const diff = this.target - this.applied;
    if (Math.abs(diff) > this.opts.snapMs) {
      this.applied = this.target;
      this.snaps++;
    } else if (diff !== 0) {
      const step = Math.max(0, now - this.appliedAt) * this.opts.slewRate;
      this.applied = Math.abs(diff) <= step ? this.target : this.applied + Math.sign(diff) * step;
    }
    this.appliedAt = Math.max(this.appliedAt, now);
    return this.applied;
  }

  /** Debug / tests. */
  state(now: number): { target: number | null; applied: number; bestRtt: number | null; samples: number; snaps: number; welcomeLagMs: number | null } {
    const applied = this.offsetAt(now);
    // How far the welcome-only estimate was behind the best one (the old code's lag for this session).
    const welcomeLagMs = this.target !== null && this.welcomeEstimate !== null ? Math.round(this.target - this.welcomeEstimate) : null;
    return { target: this.target, applied, bestRtt: Number.isFinite(this.bestRtt) ? this.bestRtt : null, samples: this.samples, snaps: this.snaps, welcomeLagMs };
  }
}

/** When to ask after a join (ms after it), then every `TIME_SYNC_EVERY_MS`. */
export const TIME_SYNC_SCHEDULE_MS: readonly number[] = [500, 1500, 3000, 6000, 12000];
export const TIME_SYNC_EVERY_MS = 30_000;

/** The page's one estimator (serverNow() reads it). */
export const clockSync = new ClockEstimator();
