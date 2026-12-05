/**
 * Brief SD: the Seed House garden on the client (server/src/garden decides everything). The garden as this
 * player may see it (S2C.garden: on join, whenever a plot changes, after each of their own requests) and the
 * answer to their own request (S2C.gardenResult). The client only draws and asks: no planter or waterer id,
 * count or time ever reaches it. Read-only `snapshot().garden` for tests.
 *
 * The three requests are not limited on the client (rateLimit.ts maps them to null): the server keys its own
 * per-profile bucket and answers every refusal, so the panel always gets a typed result.
 */
import { create } from 'zustand';
import { C2S, S2C, type GardenError, type GardenFlowerKind, type GardenPayload, type GardenPlotView, type GardenResultPayload, type GardenStage } from '@elsewhere/shared';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

export interface GardenState {
  /** Set once the first S2C.garden arrived (the garden meshes mount only then). */
  synced: boolean;
  enabled: boolean;
  plots: GardenPlotView[];
  packet: GardenFlowerKind | null;
  canTake: boolean;
  /** Requests sent and not yet answered. */
  pending: number;
  result: (GardenResultPayload & { at: number }) | null;
  set(patch: Partial<GardenState>): void;
}

export const useGardenStore = create<GardenState>((set) => ({
  synced: false,
  enabled: true,
  plots: [],
  packet: null,
  canTake: false,
  pending: 0,
  result: null,
  set: (patch) => set(patch),
}));

const st = () => useGardenStore.getState();

/** Apply one S2C.garden (pure on the store; unit tested). */
let syncedAt: number | null = null;
export function applyGarden(p: GardenPayload): void {
  if (!st().synced && syncedAt === null) syncedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  st().set({
    synced: true,
    enabled: p.enabled !== false,
    plots: Array.isArray(p.plots) ? p.plots.map((v) => ({ ...v })) : [],
    packet: p.packet ?? null,
    canTake: !!p.canTake,
  });
}
/** Apply one S2C.gardenResult. */
export function applyGardenResult(r: GardenResultPayload): void {
  const s = st();
  s.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, s.pending - 1) });
}

net.on(S2C.garden, applyGarden);
net.on(S2C.gardenResult, applyGardenResult);
net.onLifecycle((e) => {
  if (e === 'joined') st().set({ synced: false, plots: [], packet: null, canTake: false, pending: 0, result: null });
});

let reqSeq = 0;
function sent(ok: boolean): boolean {
  if (ok) st().set({ pending: st().pending + 1, result: null });
  return ok;
}
/** Take today's packet at the seed box. */
export function gardenTake(): boolean {
  return sent(net.send(C2S.gardenTake, { reqId: ++reqSeq }));
}
/** Plant the packet I hold in a free plot. */
export function gardenPlant(plotId: string): boolean {
  return sent(net.send(C2S.gardenPlant, { reqId: ++reqSeq, plotId }));
}
/** Water a planted plot (once per plant per garden day). */
export function gardenWater(plotId: string): boolean {
  return sent(net.send(C2S.gardenWater, { reqId: ++reqSeq, plotId }));
}

// --- words (pure; unit tested) --------------------------------------------------------------------------------

export const FLOWER_NAMES: Readonly<Record<GardenFlowerKind, string>> = {
  snowdrop: 'snowdrops',
  crocus: 'crocuses',
  daffodil: 'daffodils',
  tulip: 'tulips',
  sunflower: 'sunflowers',
  aster: 'asters',
};
const BULBS: ReadonlySet<GardenFlowerKind> = new Set(['snowdrop', 'crocus', 'daffodil', 'tulip']);

/** "a packet of tulip bulbs", "a packet of sunflower seeds". */
export function packetWords(kind: GardenFlowerKind): string {
  return `a packet of ${kind} ${BULBS.has(kind) ? 'bulbs' : 'seeds'}`;
}

/** A plot in words: "An empty plot", "Tulips, just planted", "Tulips — in bud". */
export function plotWords(v: Pick<GardenPlotView, 'stage' | 'kind'>): string {
  if (!v.stage || !v.kind) return 'An empty plot';
  const name = FLOWER_NAMES[v.kind];
  const Name = name.charAt(0).toUpperCase() + name.slice(1);
  const stage: Record<GardenStage, string> = { seed: 'just planted', sprout: 'sprouting', bud: 'in bud', flower: 'in flower' };
  return `${Name}, ${stage[v.stage]}`;
}

/** What the plot needs next (no counts, no names: the server never says who watered). */
export function plotHint(v: Pick<GardenPlotView, 'stage' | 'mine' | 'wateredByMe'>): string {
  if (!v.stage) return 'Take a packet from the seed box and plant it here.';
  if (v.stage === 'flower') return 'In flower. It goes to seed after a few days.';
  const water = v.wateredByMe ? 'You watered it today.' : 'It could use some water today.';
  if (v.stage === 'bud') return `${water} A bud only opens once at least two different people have watered it.`;
  return `${water} It grows a little each day it is watered.`;
}

/** Fallback texts when a result carries none. */
export const GARDEN_ERROR_TEXT: Readonly<Record<GardenError, string>> = {
  rate_limited: 'Slow down a little — the garden will still be here.',
  too_far: 'Walk up to it first.',
  paused: 'The Seed House garden is resting for now.',
  banned: 'You can’t tend the garden right now.',
  bad_request: 'That does not work here.',
  not_found: 'That plot is not in use.',
  already_taken: 'You’ve had today’s packet. Come back tomorrow for another.',
  no_packet: 'Take a packet from the seed box first.',
  already_planted: 'You already have a plant growing. Let it flower first.',
  plot_taken: 'Something is already growing here. Pick a free plot.',
  plot_empty: 'Nothing is planted here yet.',
  already_watered: 'You’ve watered this one today. Come back tomorrow.',
};
export function resultText(r: GardenResultPayload): string {
  if (r.text) return r.text;
  if (!r.ok && r.error) return GARDEN_ERROR_TEXT[r.error] ?? GARDEN_ERROR_TEXT.bad_request;
  return r.ok ? 'Done.' : GARDEN_ERROR_TEXT.bad_request;
}

registerDebugSection('garden', () => {
  const s = st();
  return {
    synced: s.synced,
    /** performance.now() of the first S2C.garden of this page (the meshes mount only after it). */
    syncedAt,
    enabled: s.enabled,
    plots: s.plots.map((p) => ({ id: p.id, stage: p.stage, kind: p.kind, mine: p.mine, wateredByMe: p.wateredByMe })),
    packet: s.packet,
    canTake: s.canTake,
    last: s.result ? { reqId: s.result.reqId, action: s.result.action, ok: s.result.ok, ...(s.result.error ? { error: s.result.error } : {}) } : null,
  };
});
