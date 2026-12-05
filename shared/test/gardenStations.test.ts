/**
 * Cycle 10, Brief SD (R7): the Seed House garden's outdoor stations.
 *
 * The seed box and six plots are collider-less, nature-neutral stations appended at the end of STATIONS (so at
 * the end of the stations block of INTERACTABLES). Every value pinned below was RECORDED ON THE BASE COMMIT
 * f5d0a8e (before any garden station existed) with the same code as the test, and must stay equal:
 *  - COLLIDERS (ids, shapes, positions, order), the garden fences (FENCES) and DECOR;
 *  - the nature lists and the nature-generation obstacles (every interactable that is not natureNeutral);
 *  - clearableNature() and treeKeptFor() for every tree, rock and bush;
 *  - the click-to-move nav grid's walkable cells (the client NavGrid's sampling: 0.5 m cells over WORLD_BOUNDS,
 *    radius playerRadius + 0.1; client/test/garden.test.ts checks the real NavGrid against the same hash);
 *  - every other interactable and station (ids, kinds, positions, yaws, radii, locations).
 * The level-0 movement fixtures are reproduced unchanged by their own tests (levelEquivalence, upstairs).
 * `worldDataHash` changes by design (README).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUSHES,
  COLLIDERS,
  CONFIG,
  DECOR,
  FENCES,
  INTERACTABLES,
  KEEPERS,
  OPENING_HOURS,
  OUTDOOR_STATION,
  PATHS,
  ROCKS,
  STATIONS,
  TREES,
  WORLD_BOUNDS,
  clearableNature,
  collidesAt,
  distanceToPolyline,
  doorPosition,
  getBuilding,
  getInteractable,
  getStation,
  interiorAt,
  isOpenAt,
  isWalkable,
  natureItem,
  sameSpace,
  treeKeptFor,
  type StationInteractable,
} from '../src/index.js';

const sha = (v: unknown) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const GARDEN_IDS = ['station_garden_box', 'garden_plot_1', 'garden_plot_2', 'garden_plot_3', 'garden_plot_4', 'garden_plot_5', 'garden_plot_6'];
const GARDEN = new Set(GARDEN_IDS);

/** Recorded on f5d0a8e (base of brief SD). */
const BASE = {
  colliders: { n: 431, sha: '9b4e873505e72d8f32fae40361ad8232120079ff3c3a46195cedc54254e823ec' },
  fences: { n: 14, sha: '5fe7db5090b8d4d25561b9b9e811d1c02d6cb341dcf63189ad8a9e876b11415e' },
  decor: { n: 17, sha: '3f781eaf67f78c66e4664f029c0bec4f019146ebaf87b36f075d8f010b5fd790' },
  nature: { trees: 175, rocks: 40, bushes: 140, sha: 'a3b547eee42294bd5a0b18b4c69aaab01f07652b751e9e55cb0f4cd82039993e' },
  natureObstacles: { n: 139, sha: '319e01b7a9e67eb5e8dba305da07cc050a8e0d8a7a406643b9768a76cccc4683' },
  clearable: { n: 263, sha: '5a3f8137c91df0b322c0b10802c488dd0241859052283c61078d65e3516e9945' },
  treeKept: '95e3a00be2e8dbe27abedcd8dfb46ec04450aa10259c3c80e2f1df47df1f7ca3',
  nav: { cols: 320, rows: 330, walkable: 40438, sha: 'c08a3f3adbbe52e41a98ef461e64e52ae43b62bf8264e0d73b949c5d66cab7e7' },
  otherInteractables: { n: 140, sha: '923e5eab871018f3b1a6277419c8a812cf9b8aaee0c8c0e70c876807a0bb727a' },
  otherStations: { n: 19, sha: '0db1e0c0b5f3f1406a684d5cb91f79a435aeb37e315a43b5f83c4a9c097e8ed8' },
};

/** The client NavGrid's default sampling (client/src/player/pathfinding.ts buildStep), as a bitmap hash. */
export function navWalkHash(): { cols: number; rows: number; walkable: number; sha: string } {
  const cell = 0.5;
  const r = CONFIG.movement.playerRadius + 0.1;
  const cols = Math.ceil((WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX) / cell);
  const rows = Math.ceil((WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ) / cell);
  const walk = new Uint8Array(cols * rows);
  let walkable = 0;
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const ok = isWalkable({ x: WORLD_BOUNDS.minX + (col + 0.5) * cell, z: WORLD_BOUNDS.minZ + (row + 0.5) * cell }, r);
      walk[row * cols + col] = ok ? 1 : 0;
      if (ok) walkable++;
    }
  return { cols, rows, walkable, sha: createHash('sha256').update(walk).digest('hex') };
}

const gardenStations = () => GARDEN_IDS.map((id) => getInteractable(id) as StationInteractable);

describe('R7 pins: nothing that existed changes', () => {
  it('COLLIDERS (ids, shapes, positions, order) are the base commit’s', () => {
    expect(COLLIDERS.length).toBe(BASE.colliders.n);
    expect(sha(COLLIDERS)).toBe(BASE.colliders.sha);
    for (const id of GARDEN_IDS) expect(COLLIDERS.some((c) => c.id === `col_${id}`)).toBe(false);
  });

  it('garden fences and decor are the base commit’s', () => {
    expect(FENCES.length).toBe(BASE.fences.n);
    expect(sha(FENCES)).toBe(BASE.fences.sha);
    expect(DECOR.length).toBe(BASE.decor.n);
    expect(sha(DECOR)).toBe(BASE.decor.sha);
  });

  it('nature lists and the nature-generation obstacles are the base commit’s (the garden is natureNeutral)', () => {
    expect([TREES.length, ROCKS.length, BUSHES.length]).toEqual([BASE.nature.trees, BASE.nature.rocks, BASE.nature.bushes]);
    expect(sha([TREES, ROCKS, BUSHES])).toBe(BASE.nature.sha);
    const obstacles = INTERACTABLES.filter((i) => !i.natureNeutral).map((i) => [i.id, i.position.x, i.position.z]);
    expect(obstacles.length).toBe(BASE.natureObstacles.n);
    expect(sha(obstacles)).toBe(BASE.natureObstacles.sha);
  });

  it('clearableNature() and treeKeptFor() for every tree, rock and bush are the base commit’s', () => {
    const clear = [...clearableNature().keys()].sort();
    expect(clear.length).toBe(BASE.clearable.n);
    expect(sha(clear)).toBe(BASE.clearable.sha);
    const kept = [...TREES, ...ROCKS, ...BUSHES].map((n) => [n.id, treeKeptFor(natureItem(n.id)!)]);
    expect(sha(kept)).toBe(BASE.treeKept);
  });

  it('the nav grid’s walkable cells are the base commit’s', () => {
    const nav = navWalkHash();
    expect(nav).toEqual(BASE.nav);
  });

  it('every other interactable and station is the base commit’s (same ids, kinds, places, order)', () => {
    const others = INTERACTABLES.filter((i) => !GARDEN.has(i.id)).map((i) => [i.id, i.kind, i.position.x, i.position.z, i.yaw, i.radius ?? null, i.locationId, !!i.natureNeutral]);
    expect(others.length).toBe(BASE.otherInteractables.n);
    expect(sha(others)).toBe(BASE.otherInteractables.sha);
    const st = STATIONS.filter((s) => !GARDEN.has(s.id));
    expect(st.length).toBe(BASE.otherStations.n);
    expect(sha(st)).toBe(BASE.otherStations.sha);
  });
});

describe('R7: the outdoor stations', () => {
  it('are appended at the end of STATIONS, and right after the last base station in INTERACTABLES', () => {
    expect(STATIONS.slice(-7).map((s) => s.id)).toEqual(GARDEN_IDS);
    const ids = INTERACTABLES.map((i) => i.id);
    const at = ids.indexOf('station_post_pigeonholes');
    expect(ids.slice(at + 1, at + 8)).toEqual(GARDEN_IDS);
    expect(INTERACTABLES[at + 8]!.kind).toBe('keeper');
  });

  it('map to collider-less, nature-neutral stations at their outdoor spot (no interior anchor)', () => {
    for (const st of STATIONS.filter((s) => GARDEN.has(s.id))) {
      expect(st.kind).toBe(st.id === 'station_garden_box' ? 'garden_box' : 'garden_plot');
      expect(st.interiorId).toBe(OUTDOOR_STATION);
      expect(OUTDOOR_STATION).toBe('outdoors');
      expect(st.anchor).toBe('');
      expect(st.outdoor).toBeDefined();
      const it = getInteractable(st.id) as StationInteractable;
      expect(it).toMatchObject({ kind: 'station', stationId: st.id, interiorId: 'outdoors', locationId: 'residential', natureNeutral: true, synced: false, radius: st.radius, prompt: st.prompt, name: st.name });
      expect(it.position).toEqual(st.outdoor!.position);
      expect(it.yaw).toBe(st.outdoor!.yaw);
      expect(getStation(st.id)).toBe(st);
    }
    // Only the garden is outdoors.
    expect(STATIONS.filter((s) => s.outdoor).map((s) => s.id)).toEqual(GARDEN_IDS);
  });

  it('stand in House 4’s front garden: ≤ 9 m from its door, ≥ 0.9 m from any path edge, ≥ 1.0 m from any collider, outdoors', () => {
    const door = doorPosition(getBuilding('house_4'));
    for (const it of gardenStations()) {
      const p = it.position;
      expect(Math.hypot(p.x - door.x, p.z - door.z), it.id).toBeLessThanOrEqual(9);
      for (const path of PATHS) expect(distanceToPolyline(p, path.points) - path.width / 2, `${it.id} vs ${path.id}`).toBeGreaterThanOrEqual(0.9);
      expect(collidesAt(p, 1.0), it.id).toBeNull();
      expect(interiorAt(p), it.id).toBeNull();
      expect(sameSpace(p, door, true)).toBe(true);
      expect(isWalkable(p)).toBe(true);
    }
    // Plots one metre apart (distinct targets), the box clear of them.
    const all = gardenStations();
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) expect(Math.hypot(all[i]!.position.x - all[j]!.position.x, all[i]!.position.z - all[j]!.position.z)).toBeGreaterThanOrEqual(0.99);
  });

  it('never reach keeper, opening-hours or interior code (the kinds each path accepts)', () => {
    // Keepers belong to interiors; none is outdoors. Opening hours: none (always "open").
    expect(KEEPERS.some((k) => k.interiorId === OUTDOOR_STATION)).toBe(false);
    expect(OPENING_HOURS[OUTDOOR_STATION]).toBeUndefined();
    expect(isOpenAt(OUTDOOR_STATION, 3)).toBe(true);
    // Hearth / kettle (home stations) and the post desk are interior kinds; the garden kinds are their own.
    const interiorKinds = new Set(['hearth', 'kettle', 'guestbook', 'nets', 'work', 'project', 'post_desk', 'post_slots', 'piano', 'shelf', 'mirror', 'notices', 'poll']);
    for (const st of STATIONS) {
      if (st.outdoor) expect(interiorKinds.has(st.kind)).toBe(false);
      else expect(st.interiorId).not.toBe(OUTDOOR_STATION);
    }
  });
});
