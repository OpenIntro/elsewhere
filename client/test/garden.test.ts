/**
 * Brief SD: the Seed House garden on the client — the store (S2C.garden / S2C.gardenResult), the panel's words,
 * the rate-limit choice (null: the server answers every refusal), the meshes' budget (≤ 4 instanced meshes, one
 * existing material, ≤ 2,000 triangles, nothing before the first S2C.garden) and the real click-to-move NavGrid,
 * which must be exactly the base commit's (the garden stations have no collider).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { InstancedMesh } from 'three';
import { C2S, S2C, STATIONS, type GardenPayload, type GardenPlotView, type WorldEvent } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { GARDEN_ERROR_TEXT, applyGarden, applyGardenResult, packetWords, plotHint, plotWords, resultText, useGardenStore } from '../src/net/garden.js';
import { ClientRateLimiter, rateLimitActionFor } from '../src/net/rateLimit.js';
import { NavGrid } from '../src/player/pathfinding.js';
import { GARDEN_CAPACITY, Garden, HEAD_COLOR, PLANTS_PER_PLOT, buildGardenMeshes, gardenStaticGeometry, plantInstances, plantTemplates, triangles, updateGardenMeshes } from '../src/world/Garden.js';
import { barkMaterial } from '../src/world/materials.js';
import { describeEvent } from '../src/ui/lib/format.js';

function emit(type: string, p: unknown): void {
  (net as unknown as { events: { emit(t: string, p: unknown): void } }).events.emit(type, p);
}
function lifecycle(e: string): void {
  (net as unknown as { emitLifecycle(e: string): void }).emitLifecycle(e);
}
const PLOT_IDS = STATIONS.filter((s) => s.kind === 'garden_plot').map((s) => s.id);
const view = (id: string, patch: Partial<GardenPlotView> = {}): GardenPlotView => ({ id, stage: null, kind: null, mine: false, wateredByMe: false, ...patch });

afterEach(() => lifecycle('joined'));

describe('the store', () => {
  it('starts unsynced; S2C.garden fills it; a (re)join resets it', () => {
    lifecycle('joined');
    expect(useGardenStore.getState()).toMatchObject({ synced: false, plots: [], packet: null, canTake: false, pending: 0, result: null });
    const p: GardenPayload = { enabled: true, plots: [view('garden_plot_1', { stage: 'bud', kind: 'tulip', mine: true })], packet: 'crocus', canTake: false };
    emit(S2C.garden, p);
    const s = useGardenStore.getState();
    expect(s).toMatchObject({ synced: true, enabled: true, packet: 'crocus', canTake: false });
    expect(s.plots).toEqual(p.plots);
    expect(s.plots[0]).not.toBe(p.plots[0]); // copied
    applyGarden({ enabled: false, plots: [], packet: null, canTake: true });
    expect(useGardenStore.getState()).toMatchObject({ enabled: false, plots: [], canTake: true });
    lifecycle('joined');
    expect(useGardenStore.getState().synced).toBe(false);
  });

  it('a result lowers pending and is kept for the panel', () => {
    useGardenStore.getState().set({ pending: 2 });
    emit(S2C.gardenResult, { reqId: 4, action: 'water', ok: false, error: 'already_watered' });
    const s = useGardenStore.getState();
    expect(s.pending).toBe(1);
    expect(s.result).toMatchObject({ reqId: 4, action: 'water', ok: false, error: 'already_watered' });
    applyGardenResult({ reqId: 5, action: 'take', ok: true });
    applyGardenResult({ reqId: 6, action: 'take', ok: true });
    expect(useGardenStore.getState().pending).toBe(0);
  });
});

describe('words', () => {
  it('packets, plots and hints read as plain sentences with no counts or names', () => {
    expect(packetWords('tulip')).toBe('a packet of tulip bulbs');
    expect(packetWords('sunflower')).toBe('a packet of sunflower seeds');
    expect(plotWords({ stage: null, kind: null })).toBe('An empty plot');
    expect(plotWords({ stage: 'seed', kind: 'crocus' })).toBe('Crocuses, just planted');
    expect(plotWords({ stage: 'flower', kind: 'aster' })).toBe('Asters, in flower');
    expect(plotHint({ stage: 'bud', mine: false, wateredByMe: true })).toMatch(/^You watered it today\. A bud only opens once at least two different people/);
    expect(plotHint({ stage: 'sprout', mine: true, wateredByMe: false })).toMatch(/could use some water/);
    for (const t of [plotHint({ stage: null, mine: false, wateredByMe: false }), plotHint({ stage: 'flower', mine: false, wateredByMe: false })]) expect(t).not.toMatch(/\d/);
  });

  it('every refusal has its own text; the server’s text wins when it sends one', () => {
    const errors = Object.keys(GARDEN_ERROR_TEXT) as (keyof typeof GARDEN_ERROR_TEXT)[];
    expect(errors.sort()).toEqual(['already_planted', 'already_taken', 'already_watered', 'bad_request', 'banned', 'no_packet', 'not_found', 'paused', 'plot_empty', 'plot_taken', 'rate_limited', 'too_far'].sort());
    expect(new Set(errors.map((e) => GARDEN_ERROR_TEXT[e])).size).toBe(errors.length);
    for (const e of errors) expect(resultText({ reqId: 1, action: 'take', ok: false, error: e })).toBe(GARDEN_ERROR_TEXT[e]);
    expect(resultText({ reqId: 1, action: 'take', ok: false, error: 'already_taken', text: 'From the server.' })).toBe('From the server.');
    expect(resultText({ reqId: 1, action: 'plant', ok: true })).toBe('Done.');
  });
});

describe('activity lists', () => {
  it('garden_bloom reads as the first flower of the season, with no name even if an actor were present', () => {
    const e = { id: 'e1', ts: 0, kind: 'garden_bloom', actors: [], locationId: 'residential', objectId: 'garden_plot_1', significance: 1, data: { kind: 'tulip', waterers: 3, season: 'spring' } } as unknown as WorldEvent;
    expect(describeEvent(e)).toBe('The first tulip of spring opened in the Seed House garden.');
    expect(describeEvent({ ...e, actors: [{ profileId: 'a', name: 'Alice' }] })).not.toContain('Alice');
    expect(describeEvent({ ...e, data: {} })).toBe('The first flower of the season opened in the Seed House garden.');
  });
});

describe('rate limits: the server answers every refusal (rateLimit.ts maps the three requests to null)', () => {
  it('the client never drops a garden request locally', () => {
    for (const t of [C2S.gardenTake, C2S.gardenPlant, C2S.gardenWater]) expect(rateLimitActionFor(t)).toBeNull();
    const lim = new ClientRateLimiter(() => 0);
    for (let i = 0; i < 50; i++) for (const t of [C2S.gardenTake, C2S.gardenPlant, C2S.gardenWater]) expect(lim.take(t)).toBe(0);
  });
});

describe('meshes', () => {
  it('nothing is built before the first S2C.garden (Garden renders null while unsynced, the meshes once synced)', () => {
    lifecycle('joined');
    expect(renderToStaticMarkup(createElement(Garden))).toBe('');
    expect(useGardenStore.getState().synced).toBe(false);
    emit(S2C.garden, { enabled: true, plots: [], packet: null, canTake: true } satisfies GardenPayload);
    expect(useGardenStore.getState().synced).toBe(true);
  });

  it('static + one of each plant template at full capacity stays within 2,000 triangles', () => {
    const tpl = plantTemplates();
    const stat = triangles(gardenStaticGeometry());
    expect(stat).toBeGreaterThan(0);
    const plants = GARDEN_CAPACITY * (triangles(tpl.leaves) + triangles(tpl.bud) + triangles(tpl.head));
    expect(GARDEN_CAPACITY).toBe(6 * PLANTS_PER_PLOT);
    expect(stat + plants).toBeLessThanOrEqual(2000);
  });

  it('instances follow the plots: empty plots draw nothing; each stage draws its parts; heads coloured per kind', () => {
    expect(plantInstances(PLOT_IDS.map((id) => view(id)))).toEqual({ leaves: [], buds: [], heads: [] });
    const all = plantInstances(PLOT_IDS.map((id) => view(id, { stage: 'flower', kind: 'sunflower' })));
    expect([all.leaves.length, all.buds.length, all.heads.length]).toEqual([GARDEN_CAPACITY, 0, GARDEN_CAPACITY]);
    const mixed = plantInstances([
      view('garden_plot_1', { stage: 'seed', kind: 'tulip' }),
      view('garden_plot_2', { stage: 'sprout', kind: 'tulip' }),
      view('garden_plot_3', { stage: 'bud', kind: 'tulip' }),
      view('garden_plot_4', { stage: 'flower', kind: 'tulip' }),
      view('not_a_plot', { stage: 'flower', kind: 'tulip' }),
    ]);
    expect(mixed.leaves.length).toBe(3 * PLANTS_PER_PLOT); // sprout, bud, flower
    expect(mixed.buds.length).toBe(2 * PLANTS_PER_PLOT); // seed mound, bud
    expect(mixed.heads.length).toBe(PLANTS_PER_PLOT);
    expect(`#${mixed.heads[0]!.c.getHexString()}`).toBe(HEAD_COLOR.tulip);
  });

  it('at most four instanced meshes, all drawn with the island’s existing bark material (no new program), no shadow casting', () => {
    const set = buildGardenMeshes();
    const list = [set.base, set.leaves, set.buds, set.heads].filter((m): m is InstancedMesh => !!m);
    expect(list.length).toBeLessThanOrEqual(4);
    expect(set.base).not.toBeNull();
    for (const m of list) {
      expect(m).toBeInstanceOf(InstancedMesh);
      expect(m.material).toBe(barkMaterial); // the program the instanced rocks already compile (instancing + instance colour)
      expect(m.instanceColor).not.toBeNull();
      expect(m.castShadow).toBe(false);
    }
    // Empty plots: only the static bed draws (1 call); a full garden: at most 4.
    expect(list.filter((m) => m.visible)).toEqual([set.base]);
    updateGardenMeshes(set, PLOT_IDS.map((id, i) => view(id, { stage: i % 2 ? 'bud' : 'flower', kind: 'daffodil' })));
    expect(list.filter((m) => m.visible).length).toBe(4);
    updateGardenMeshes(set, []);
    expect(list.filter((m) => m.visible)).toEqual([set.base]);
    // No other material or light is made in the module.
    const src = readFileSync(new URL('../src/world/Garden.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/new\s+\w*Material\(/);
    expect(src).not.toMatch(/\w+Light\b/);
  });
});

describe('the click-to-move NavGrid is the base commit’s (R7)', () => {
  it('walkable cells and component labels hash to the values recorded on f5d0a8e', () => {
    const g = new NavGrid().build();
    expect([g.cols, g.rows]).toEqual([320, 330]);
    expect(createHash('sha256').update(g.walk).digest('hex')).toBe('c08a3f3adbbe52e41a98ef461e64e52ae43b62bf8264e0d73b949c5d66cab7e7');
    expect(createHash('sha256').update(new Uint8Array(g.comp.buffer)).digest('hex')).toBe('762cc06e73df36687a9f6edc47f22a182aea73cd5e25155b716787c73f075485');
  });
});
