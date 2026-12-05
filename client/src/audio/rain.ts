/**
 * Cycle 09 (Brief RA): the rain bed — a soft, filtered-noise hiss with a light patter, on the existing
 * ambience bus (so the Ambience and master volume settings and Mute apply), louder as it rains harder and
 * muffled indoors by the existing interior logic (AudioDirector's `indoors`, 0..1 inside a walk-in
 * building): quieter, and its high end closed down, as the outdoor ambience is.
 *
 * Nodes are created only when it starts to rain (never otherwise) and torn down after a while at zero,
 * like the ambience beds. Works on realtime and offline contexts. TEMPORARY placeholder synthesis.
 */
import type { AudioGraph } from './graph.js';

/** Bed loudness at rain 1, outdoors (linear, before the ambience bus). */
export const RAIN_BED_LEVEL = 0.14;
/** Indoors: this share of the loudness is kept… */
export const RAIN_INDOOR_KEEP = 0.4;
/** …and the hiss is low-passed at this frequency (outdoors: RAIN_OPEN_HZ). */
export const RAIN_INDOOR_HZ = 750;
export const RAIN_OPEN_HZ = 6500;
/** Silent beds are torn down after this long (s). */
const IDLE_TEARDOWN_S = 8;

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

/** Pure (unit tested): the bed's gain and low-pass cut-off for a rain strength and an indoors share. */
export function rainBedLevels(rain: number, indoors: number): { gain: number; cutoffHz: number } {
  const r = clamp01(rain);
  const i = clamp01(indoors);
  // Light rain is still audible (√), heavy rain does not overwhelm the rest of the ambience.
  const gain = r > 0 ? RAIN_BED_LEVEL * Math.sqrt(r) * (1 - (1 - RAIN_INDOOR_KEEP) * i) : 0;
  // Exponential sweep between the open and the muffled cut-off.
  const cutoffHz = RAIN_OPEN_HZ * Math.pow(RAIN_INDOOR_HZ / RAIN_OPEN_HZ, i);
  return { gain, cutoffHz };
}

interface Nodes {
  level: GainNode;
  lp: BiquadFilterNode;
  all: AudioNode[];
  sources: AudioScheduledSourceNode[];
}

export class RainBed {
  private nodes: Nodes | null = null;
  private zeroSince = Infinity;

  constructor(private readonly g: AudioGraph) {}

  /** Nodes exist (it rains, or rained within the teardown delay). */
  get active(): boolean {
    return this.nodes !== null;
  }

  /** Call every ambience tick with the rain falling now (0..1) and the listener's indoors share (0..1). */
  update(rain: number, indoors: number): void {
    const t = this.g.now;
    const { gain, cutoffHz } = rainBedLevels(rain, indoors);
    if (!this.nodes && gain > 0.001) this.nodes = this.create(t);
    const n = this.nodes;
    if (!n) return;
    n.level.gain.setTargetAtTime(gain, t, 1.5);
    n.lp.frequency.setTargetAtTime(cutoffHz, t, 0.6);
    if (gain > 0.0005) this.zeroSince = Infinity;
    else if (this.zeroSince === Infinity) this.zeroSince = t;
    else if (t - this.zeroSince > IDLE_TEARDOWN_S) this.stop();
  }

  stop(): void {
    const n = this.nodes;
    if (!n) return;
    for (const s of n.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    for (const node of n.all) this.g.drop(node);
    this.nodes = null;
    this.zeroSince = Infinity;
  }

  private create(t: number): Nodes {
    const g = this.g;
    const ctx = g.ctx;
    const all: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    const keep = <T extends AudioNode>(node: T): T => {
      all.push(g.keep(node));
      return node;
    };
    const filt = (type: BiquadFilterType, f: number, q = 0.7) => {
      const node = keep(ctx.createBiquadFilter());
      node.type = type;
      node.frequency.value = f;
      node.Q.value = q;
      return node;
    };
    const gainOf = (v: number) => {
      const node = keep(ctx.createGain());
      node.gain.value = v;
      return node;
    };
    const loop = (kind: 'white' | 'pink' | 'brown', rate: number, offset: number) => {
      const s = keep(ctx.createBufferSource());
      s.buffer = g.noise(kind);
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(t, offset);
      sources.push(s);
      return s;
    };
    const level = gainOf(0);
    const lp = filt('lowpass', RAIN_OPEN_HZ, 0.5);
    lp.connect(level);
    level.connect(g.dry.ambience);
    const send = gainOf(0.15);
    level.connect(send);
    send.connect(g.wet.ambience);
    // The hiss: pink noise above the low rumble.
    const hp = filt('highpass', 450, 0.5);
    const hiss = gainOf(0.8);
    loop('pink', 1, 0.7).connect(hp);
    hp.connect(hiss);
    hiss.connect(lp);
    // The patter: brighter white noise in a band, a little quieter.
    const bp = filt('bandpass', 3200, 0.6);
    const patter = gainOf(0.35);
    loop('white', 0.93, 2.1).connect(bp);
    bp.connect(patter);
    patter.connect(lp);
    return { level, lp, all, sources };
  }
}
