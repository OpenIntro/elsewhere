/**
 * Cycle 12 (Brief GB): the bed map — its fixed cell order (derived from the stations' positions, as the beds lie
 * at camera turn 0), the words of every stage, the viewer's own flags only, a plot not in service as "resting",
 * and that rendering the map (both sheets) from the store sends nothing.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STATIONS, getInteractable, type GardenPlotView } from '@elsewhere/shared';
import { net } from '../src/net/connection.js';
import { plotHint, plotWords, useGardenStore } from '../src/net/garden.js';
import { BASE_YAW } from '../src/player/camera.js';
import { MAP_VIEW_YAW, bedMapCells, gardenPlotIds } from '../src/activities/bedMap.js';
import { BedMapView, PlotPanel, SeedBoxPanel } from '../src/activities/GardenPanel.js';

const IDS = gardenPlotIds();
const view = (id: string, patch: Partial<GardenPlotView> = {}): GardenPlotView => ({ id, stage: null, kind: null, ...patch });
const all = (patch: Record<string, Partial<GardenPlotView>> = {}) => IDS.map((id) => view(id, patch[id]));

afterEach(() => {
  useGardenStore.getState().set({ synced: false, enabled: true, plots: [], packet: null, canTake: false, pending: 0, result: null });
  vi.restoreAllMocks();
});

describe('cell order (constraint 1)', () => {
  it('the six plot stations, in the stations’ order', () => {
    expect(IDS).toEqual(STATIONS.filter((s) => s.kind === 'garden_plot').map((s) => s.id));
    expect(IDS).toHaveLength(6);
  });

  it('the map’s view is camera turn 0', () => {
    expect(MAP_VIEW_YAW).toBe(BASE_YAW);
  });

  it('pinned: front row (by the seed box) 3, 2, 1; back row 6, 5, 4 — left to right at camera turn 0', () => {
    const cells = bedMapCells(all(), IDS);
    expect(cells.map((c) => c.id)).toEqual(['garden_plot_3', 'garden_plot_2', 'garden_plot_1', 'garden_plot_6', 'garden_plot_5', 'garden_plot_4']);
    expect(cells.map((c) => `${c.row}${c.col}`)).toEqual(['front0', 'front1', 'front2', 'back0', 'back1', 'back2']);
    expect(cells.map((c) => c.n)).toEqual([3, 2, 1, 6, 5, 4]);
    // The same order whatever order the ids come in.
    expect(bedMapCells(all(), [...IDS].reverse()).map((c) => c.id)).toEqual(cells.map((c) => c.id));
  });

  it('equals the station layout: the front row lies further the way the plots face (the seed box side), and each row runs left to right on screen at turn 0', () => {
    const cells = bedMapCells(all(), IDS);
    const pos = (id: string) => getInteractable(id)!.position;
    const yaw = getInteractable(IDS[0])!.yaw ?? 0;
    const ahead = (id: string) => pos(id).x * Math.sin(yaw) + pos(id).z * Math.cos(yaw);
    const front = cells.filter((c) => c.row === 'front');
    const back = cells.filter((c) => c.row === 'back');
    expect(Math.min(...front.map((c) => ahead(c.id)))).toBeGreaterThan(Math.max(...back.map((c) => ahead(c.id))) + 0.5);
    // The seed box is on the front row's side.
    const box = getInteractable('station_garden_box')!.position;
    expect(box.x * Math.sin(yaw) + box.z * Math.cos(yaw)).toBeGreaterThan(Math.max(...front.map((c) => ahead(c.id))));
    // Screen x at camera turn 0: the camera sits at +(sin, cos)·d and looks the other way; its right is (cos, −sin).
    const screenX = (id: string) => pos(id).x * Math.cos(BASE_YAW) - pos(id).z * Math.sin(BASE_YAW);
    for (const row of [front, back]) for (let i = 1; i < row.length; i++) expect(screenX(row[i].id)).toBeGreaterThan(screenX(row[i - 1].id));
    // The front row is the far one from the turn-0 camera (on top of the map, as on screen): each front cell is
    // further along the view than the back cell in its column.
    const depth = (id: string) => -(pos(id).x * Math.sin(BASE_YAW) + pos(id).z * Math.cos(BASE_YAW));
    for (let c = 0; c < 3; c++) expect(depth(front[c].id)).toBeGreaterThan(depth(back[c].id));
  });
});

describe('words and flags (constraint 2)', () => {
  it('every stage word, with the flower’s name, from plotWords / plotHint', () => {
    const plots = all({
      garden_plot_1: { stage: 'seed', kind: 'tulip' },
      garden_plot_2: { stage: 'sprout', kind: 'crocus' },
      garden_plot_3: { stage: 'bud', kind: 'snowdrop' },
      garden_plot_4: { stage: 'flower', kind: 'sunflower' },
    });
    const byId = Object.fromEntries(bedMapCells(plots, IDS).map((c) => [c.id, c]));
    expect(byId.garden_plot_1).toMatchObject({ stage: 'seed', kind: 'tulip', words: 'Tulips, just planted' });
    expect(byId.garden_plot_2).toMatchObject({ stage: 'sprout', kind: 'crocus', words: 'Crocuses, sprouting' });
    expect(byId.garden_plot_3).toMatchObject({ stage: 'bud', kind: 'snowdrop', words: 'Snowdrops, in bud' });
    expect(byId.garden_plot_4).toMatchObject({ stage: 'flower', kind: 'sunflower', words: 'Sunflowers, in flower' });
    expect(byId.garden_plot_5).toMatchObject({ stage: 'empty', kind: null, words: 'An empty plot' });
    for (const p of plots) expect(byId[p.id].words).toBe(plotWords(p));
    for (const p of plots) expect(byId[p.id].hint).toBe(plotHint(p));
  });

  it('another player’s plant shows its stage and no "yours"; the flags appear only when present', () => {
    const plots = all({
      garden_plot_1: { stage: 'bud', kind: 'tulip' },
      garden_plot_2: { stage: 'sprout', kind: 'aster', mine: true },
      garden_plot_3: { stage: 'seed', kind: 'daffodil', wateredByMe: true },
    });
    const byId = Object.fromEntries(bedMapCells(plots, IDS).map((c) => [c.id, c]));
    expect(byId.garden_plot_1).toMatchObject({ stage: 'bud', mine: false, wateredByMe: false });
    expect(byId.garden_plot_2).toMatchObject({ mine: true, wateredByMe: false });
    expect(byId.garden_plot_3).toMatchObject({ mine: false, wateredByMe: true });
    const html = renderToStaticMarkup(createElement(BedMapView, { cells: bedMapCells(plots, IDS), enabled: true, onPick() {} }));
    const cell = (id: string) => new RegExp(`<button[^>]*data-plot="${id}"[^>]*>(.*?)</button>`).exec(html)?.[1] ?? '';
    expect(cell('garden_plot_1')).toContain('Tulips, in bud');
    expect(cell('garden_plot_1')).not.toContain('yours');
    expect(cell('garden_plot_1')).not.toContain('watered today');
    expect(cell('garden_plot_2')).toContain('yours');
    expect(cell('garden_plot_2')).not.toContain('watered today');
    expect(cell('garden_plot_3')).toContain('watered today');
    expect(cell('garden_plot_3')).not.toContain('yours');
    expect((html.match(/yours/g) ?? []).length).toBe(2); // the cell's text and its aria-label
  });

  it('a plot missing from the payload (not in service) is "resting"', () => {
    const plots = all().filter((p) => p.id !== 'garden_plot_4');
    const c = bedMapCells(plots, IDS).find((q) => q.id === 'garden_plot_4')!;
    expect(c).toMatchObject({ stage: 'resting', words: 'Resting', mine: false, wateredByMe: false });
    expect(bedMapCells([], IDS).every((q) => q.stage === 'resting')).toBe(true);
  });

  it('a paused garden says so under the map', () => {
    const html = renderToStaticMarkup(createElement(BedMapView, { cells: bedMapCells(all(), IDS), enabled: false, onPick() {} }));
    expect(html).toContain('data-enabled="0"');
    expect(html).toContain('the garden is resting');
    expect(renderToStaticMarkup(createElement(BedMapView, { cells: bedMapCells(all(), IDS), enabled: true, onPick() {} }))).not.toContain('resting');
  });
});

describe('renders from the store only (constraint 3)', () => {
  // renderToStaticMarkup reads a zustand store's initial state (the server snapshot): the sheets render with an
  // empty garden there; the view is rendered from a filled store's plots below.
  it('both sheets show the map (the open plot outlined) and rendering them sends nothing', () => {
    const send = vi.spyOn(net, 'send');
    useGardenStore.getState().set({
      synced: true,
      plots: all({ garden_plot_1: { stage: 'seed', kind: 'tulip', mine: true }, garden_plot_6: { stage: 'flower', kind: 'aster', wateredByMe: true } }),
      packet: 'crocus',
      canTake: false,
    });
    const filled = renderToStaticMarkup(createElement(BedMapView, { cells: bedMapCells(useGardenStore.getState().plots, IDS), enabled: true, open: 'garden_plot_6', onPick() {} }));
    expect(filled).toContain('Tulips, just planted');
    expect(filled).toContain('Asters, in flower');
    const box = renderToStaticMarkup(createElement(SeedBoxPanel, { station: 'station_garden_box', onClose() {} }));
    expect(box).toContain('data-testid="garden-map"');
    expect((box.match(/data-testid="garden-map-cell"/g) ?? []).length).toBe(6);
    expect(box).toContain('From the path');
    // Above the seed box's actions.
    expect(box.indexOf('garden-map')).toBeLessThan(box.indexOf('garden-take'));
    const plot = renderToStaticMarkup(createElement(PlotPanel, { station: 'garden_plot_6', onClose() {} }));
    expect((plot.match(/aria-current="true"/g) ?? []).length).toBe(1);
    expect(/<button[^>]*is-open[^>]*data-plot="garden_plot_6"/.test(plot)).toBe(true);
    // Under the plot's own text.
    expect(plot.indexOf('garden-stage')).toBeLessThan(plot.indexOf('garden-map'));
    expect(send).not.toHaveBeenCalled();
  });

  it('no name or id other than the station ids reaches the markup', () => {
    const html = renderToStaticMarkup(createElement(BedMapView, { cells: bedMapCells(all({ garden_plot_2: { stage: 'bud', kind: 'tulip', mine: true } }), IDS), enabled: true, onPick() {} }));
    const ids = [...html.matchAll(/data-plot="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.sort()).toEqual([...IDS].sort());
  });
});
