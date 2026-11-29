/**
 * The Workshop never runs dry (stage 1): after the bunting the town moves on
 * to three more projects. Progression is generic (PROJECTS[index]), so these
 * tests only prove the hand-over points with lowered thresholds:
 *  - finishing project 3 starts project 4;
 *  - a live world saved at index 3 (all three old projects done) picks up
 *    project 4 when it loads;
 *  - finishing all six gives the "all done" state and the dead-end keeper line;
 *  - completed[] (with the new ids) survives a restart.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_KEYS, CONFIG, KEEPERS, PROJECTS, interiorAnchor, keeperLine, parseActivityData, type KeeperContext, type ProjectData } from '@elsewhere/shared';
import { createPersistence } from '../src/persistence/index.js';
import { makeWorld, type World } from './helpers.js';

/** One contribution finishes a stage, three finish a project; no daily cap in the way. */
const FAST = { projectStageContributions: [1, 1, 1], projectStageDistinct: [1, 1, 1], projectDailyPerProfile: 1000 };
const anvil = interiorAnchor('workshop', 'anvil').position;
const proj = (w: World) => parseActivityData<ProjectData>(w.state.activities.get(ACTIVITY_KEYS.project)?.data, {} as ProjectData);
async function work(w: World, sid: string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
    const r = await w.interact(sid, 'station_workshop_anvil');
    expect(r.ok).toBe(true);
  }
}
/** The tinkerer's line as the client builds it from the synced project data (Panels.tsx useKeeperContext). */
function tinkererLines(d: ProjectData): string {
  const tinkerer = KEEPERS.find((k) => k.id === 'keeper_tinkerer')!;
  const def = PROJECTS.find((p) => p.id === d.projectId);
  const ctx: KeeperContext = { open: true, hours: 10, day: 0, fountainStage: 0, pollVotes: 0, pollQuestion: '', project: def ? { name: def.name, stage: d.stage + 1, stages: d.stages } : null, projectsDone: d.completed.length, special: 'Tea', inside: 1 };
  return Array.from({ length: 24 }, (_, h) => keeperLine(tinkerer, { ...ctx, hours: 7 + (h % 12), day: h })).join('\n');
}

describe('workshop: more projects after the bunting', { timeout: 120_000 }, () => {
  it('the original three run in their old order, and finishing project 3 starts project 4', async () => {
    const w = await makeWorld({ activityTunables: FAST });
    const a = await w.join('Alice', anvil.x, anvil.z);
    await work(w, a, 3);
    expect(proj(w).completed).toEqual(['square_lanterns']);
    await work(w, a, 6);
    expect(proj(w).completed).toEqual(['square_lanterns', 'store_vane', 'dock_bunting']);
    expect(proj(w).projectId).toBe('hall_windowboxes');
    expect(proj(w).index).toBe(3);
    expect(proj(w).stage).toBe(0);
    expect(w.state.activities.get(ACTIVITY_KEYS.project)!.active).toBe(false);
    expect(tinkererLines(proj(w))).toContain('window boxes for the Town Hall');
    const done = await w.memory.list({ kind: 'project_completed' });
    expect(done.map((e) => e.objectId).sort()).toEqual(['dock_bunting', 'square_lanterns', 'store_vane']);
    await w.close();
  });

  it('a world saved at index 3 with the three old projects done picks up project 4 on load', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-workshop-'));
    try {
      // What a live world looks like today, once the bunting is up: "every project is finished".
      const seed = createPersistence({ dataDir: dir });
      await seed.init();
      await seed.forWorld('default').setKv('activities:project', { index: 3, stage: 0, contributions: 0, total: 42, completed: ['square_lanterns', 'store_vane', 'dock_bunting'] });
      await seed.close();

      const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST });
      const d = proj(w);
      expect(d.projectId).toBe('hall_windowboxes');
      expect(d.index).toBe(3);
      expect(d.completed).toEqual(['square_lanterns', 'store_vane', 'dock_bunting']);
      expect(d.total).toBe(42);
      expect(w.state.activities.get(ACTIVITY_KEYS.project)!.active).toBe(false);
      // and work counts towards it straight away
      const a = await w.join('Alice', anvil.x, anvil.z);
      await work(w, a, 1);
      expect(proj(w).projectId).toBe('hall_windowboxes');
      expect(proj(w).stage).toBe(1);
      expect(proj(w).total).toBe(43);
      await w.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('finishing all six gives the "all done" state and the dead-end keeper line; completed[] survives a restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-workshop-'));
    try {
      const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST });
      const a = await w.join('Alice', anvil.x, anvil.z);
      for (let k = 0; k < PROJECTS.length; k++) {
        expect(proj(w).projectId).toBe(PROJECTS[k]!.id);
        expect(tinkererLines(proj(w))).not.toContain('Every project on the list is done');
        await work(w, a, 3);
      }
      const done = proj(w);
      expect(done.completed).toEqual(PROJECTS.map((p) => p.id));
      expect(done.projectId).toBe('');
      expect(w.state.activities.get(ACTIVITY_KEYS.project)!.active).toBe(true);
      expect(tinkererLines(done)).toContain('Every project on the list is done');
      // Working at a station now only says so; nothing more is counted.
      w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
      const more = await w.interact(a, 'station_workshop_anvil');
      expect(more.ui && 'message' in more.ui ? more.ui.message : '').toMatch(/Every project on the list is finished/);
      expect(proj(w).total).toBe(done.total);
      expect((await w.memory.list({ kind: 'project_completed' })).length).toBe(PROJECTS.length);
      await w.dispose();
      await w.close();

      const w2 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST, clock: w.clock });
      const after = proj(w2);
      expect(after.completed).toEqual(PROJECTS.map((p) => p.id));
      expect(after.projectId).toBe('');
      expect(after.total).toBe(done.total);
      expect(w2.state.activities.get(ACTIVITY_KEYS.project)!.active).toBe(true);
      await w2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a restart mid-way through the new projects keeps completed[] and the progress', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-workshop-'));
    try {
      const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST });
      const a = await w.join('Alice', anvil.x, anvil.z);
      await work(w, a, 3 * 4 + 2); // four done, two stages into the fire ring
      const before = proj(w);
      expect(before.completed).toEqual(PROJECTS.slice(0, 4).map((p) => p.id));
      expect(before.projectId).toBe('waterfront_firering');
      expect(before.stage).toBe(2);
      await w.dispose();
      await w.close();
      const w2 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST, clock: w.clock });
      const after = proj(w2);
      expect(after.completed).toEqual(before.completed);
      expect(after.projectId).toBe('waterfront_firering');
      expect(after.stage).toBe(2);
      expect(after.total).toBe(before.total);
      await w2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
