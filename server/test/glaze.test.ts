/**
 * Brief GZ: the Workshop's finale, "Glazes for the kiln" — the server side.
 *  - finishing project 7 unlocks its styles in every room instance (S2C.buildUnlocked), and the unlock
 *    survives a restart (rebuilt from the project's persisted completed[]);
 *  - a forged placement of a locked style is refused ('locked'), and accepted once unlocked;
 *  - a late joiner gets the unlocked set in the first snapshot chunk;
 *  - the profile-age rule: a profile younger than N minutes does not count as a distinct contributor
 *    (its work still counts), and does once it is old enough — and with N = 0 (the default) at once.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_KEYS, CONFIG, PROJECTS, getInteractable, interiorAnchor, parseActivityData, type BuildResultPayload, type BuildSnapshotPayload, type ProjectData } from '@elsewhere/shared';
import { createActivities } from '../src/activities/index.js';
import { newGuestProfile } from '../src/auth/index.js';
import { createPersistence } from '../src/persistence/index.js';
import { DAY_MS, TEST_ACTIVITY_TUNABLES, makeWorld, type World } from './helpers.js';

/** One contribution by one person finishes a stage, three finish a project; no daily cap in the way. */
const FAST = { projectStageContributions: [1, 1, 1], projectStageDistinct: [1, 1, 1], projectDailyPerProfile: 1000 };
const anvil = interiorAnchor('workshop', 'anvil').position;
/** Open meadow by the Residential lane (shared/test/building.test.ts SITE); builders stand just south of it. */
const SITE = { x: -17, z: 17 };
const proj = (w: World) => parseActivityData<ProjectData>(w.state.activities.get(ACTIVITY_KEYS.project)?.data, {} as ProjectData);
let req = 0;

async function work(w: World, sid: string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
    const r = await w.interact(sid, 'station_workshop_anvil');
    expect(r.ok).toBe(true);
  }
}
async function place(w: World, sid: string, kind: string, variant: string, x: number, z: number, rot = 0, level = 0, extra: Record<string, unknown> = {}): Promise<BuildResultPayload> {
  const id = ++req;
  w.clock.advance(2000); // the build rate limit
  await w.building!.place(w.ctx, sid, { reqId: id, kind: kind as never, variant, x, z, rot, level, ...extra });
  return (w.received(sid, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === id)!;
}
async function tmpDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-glaze-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('glaze colours (Brief GZ): unlocks', { timeout: 180_000 }, () => {
  it('a forged locked placement is refused; finishing project 7 unlocks in every room instance; a late joiner gets the set; it survives a restart', async () => {
    await tmpDir(async (dir) => {
      const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST, building: true });
      w.activities.linkBuilding(w.building!);
      const other = await w.openRoom('room-2');
      const worker = await w.join('Wren', anvil.x, anvil.z);
      const builder = await w.join('Bea', SITE.x, SITE.z + 3);
      const elsewhere = await other.join('Oli', SITE.x + 6, SITE.z + 3);

      // Before: a forged request for each new style (no swatch to press: straight to the server) is refused.
      for (const [kind, variant] of [['wall', 'oxblood'], ['wall', 'painted_sage'], ['half_wall', 'oxblood'], ['doorway', 'painted_sage']] as const) {
        const r = await place(w, builder, kind, variant, SITE.x, SITE.z + 1);
        expect(r).toMatchObject({ ok: false, reason: 'locked', message: 'Made at the Workshop — the town unlocks it by finishing “Glazes for the kiln”' });
      }
      const roofForged = await place(w, builder, 'house_roof', 'seagreen', SITE.x, SITE.z, 0, 1, { params: { w: 4, d: 4, style: 'gable', pitch: 1 } });
      expect(roofForged).toMatchObject({ ok: false, reason: 'locked' });
      expect(w.building!.index.size).toBe(0);
      expect(w.building!.unlocked()).toEqual([]);
      // the first snapshot chunk of a world without unlocks is exactly as before
      expect(Object.keys((w.received(builder, 'build_snapshot') as BuildSnapshotPayload[])[0]!)).not.toContain('unlocked');

      // Projects 1-6: nothing unlocks.
      await work(w, worker, 3 * 6);
      expect(proj(w).completed).toEqual(PROJECTS.slice(0, 6).map((p) => p.id));
      expect(proj(w).projectId).toBe('glazes');
      expect(w.building!.unlocked()).toEqual([]);
      expect(w.received(builder, 'build_unlocked')).toEqual([]);
      expect((await place(w, builder, 'wall', 'oxblood', SITE.x, SITE.z + 1)).reason).toBe('locked');

      // Project 7.
      await work(w, worker, 2);
      expect(proj(w).stage).toBe(2);
      expect(w.building!.unlocked()).toEqual([]);
      await work(w, worker, 1);
      expect(proj(w).completed).toEqual(PROJECTS.map((p) => p.id));
      expect(w.building!.unlocked()).toEqual(['glazes']);
      // every player in every room instance hears it, once
      for (const [world, sid] of [[w, worker], [w, builder], [other, elsewhere]] as const) expect(world.received(sid, 'build_unlocked')).toEqual([{ unlocked: ['glazes'] }]);
      // the Gazette has the finished project with who did the work
      const done = (await w.memory.list({ kind: 'project_completed' })).find((e) => e.objectId === 'glazes');
      expect(done?.actors.map((a) => a.name)).toEqual(['Wren']);

      // Now accepted (same requests), in this room and the other.
      const wall = await place(w, builder, 'wall', 'oxblood', SITE.x, SITE.z + 1);
      expect(wall).toMatchObject({ ok: true });
      expect(w.building!.index.get(wall.pieceId!)?.variant).toBe('oxblood');
      w.clock.advance(2000);
      await w.building!.place(other.ctx, elsewhere, { reqId: 9001, kind: 'wall', variant: 'painted_sage', x: SITE.x + 6, z: SITE.z + 1, rot: 0, level: 0 });
      expect((other.received(elsewhere, 'build_result') as BuildResultPayload[]).find((r) => r.reqId === 9001)).toMatchObject({ ok: true });
      // a second unlock call changes nothing and tells nobody again
      w.building!.setUnlocked(['glazes', 'not_a_project']);
      expect(w.building!.unlocked()).toEqual(['glazes']);
      expect(w.received(builder, 'build_unlocked')).toHaveLength(1);

      // A late joiner gets the set in the first snapshot chunk.
      const late = await other.join('Late', SITE.x, SITE.z + 4);
      const chunks = other.received(late, 'build_snapshot') as BuildSnapshotPayload[];
      expect(chunks[0]).toMatchObject({ reset: true, unlocked: ['glazes'] });
      expect(chunks.slice(1).every((c) => c.unlocked === undefined)).toBe(true);

      await other.dispose();
      await w.dispose();
      await w.close();

      // Restart: rebuilt from the project's persisted completed[] (no table of its own).
      const w2 = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST, building: true, clock: w.clock });
      w2.activities.linkBuilding(w2.building!);
      expect(w2.building!.unlocked()).toEqual(['glazes']);
      const back = await w2.join('Bea again', SITE.x, SITE.z + 3);
      expect((w2.received(back, 'build_snapshot') as BuildSnapshotPayload[])[0]).toMatchObject({ unlocked: ['glazes'] });
      expect(await place(w2, back, 'half_wall', 'painted_sage', SITE.x + 2, SITE.z + 1)).toMatchObject({ ok: true });
      expect(proj(w2).projectId).toBe('');
      await w2.close();
    });
  });

  it('a world saved with project 7 finished loads unlocked; one saved before it stays locked', async () => {
    for (const [completed, expected] of [
      [PROJECTS.map((p) => p.id), ['glazes']],
      [PROJECTS.slice(0, 6).map((p) => p.id), []],
    ] as const) {
      await tmpDir(async (dir) => {
        const seed = createPersistence({ dataDir: dir });
        await seed.init();
        await seed.forWorld('default').setKv('activities:project', { index: completed.length, stage: 0, contributions: 0, total: 99, completed: [...completed] });
        await seed.close();
        const w = await makeWorld({ persistence: createPersistence({ dataDir: dir }), activityTunables: FAST, building: true });
        expect(w.building!.unlocked()).toEqual(expected);
        await w.close();
      });
    }
  });
});

describe('glaze colours (Brief GZ): the profile-age rule', { timeout: 120_000 }, () => {
  /** Two pieces of work by two different people finish a stage. */
  const TWO = { projectStageContributions: [2, 2, 2], projectStageDistinct: [2, 2, 2], projectDailyPerProfile: 1000 };
  /** A second activities service over the same world, with the age option (makeWorld's own keeps the default). */
  function withAge(w: World, minutes: number | undefined) {
    return createActivities({
      persistence: w.persistence,
      memory: w.memory,
      moderation: w.moderation,
      worldId: w.collective.worldId,
      clock: () => ({ epochMs: w.collective.facts().clockEpochMs, dayLengthMs: DAY_MS }),
      tunables: { ...TEST_ACTIVITY_TUNABLES, ...TWO },
      now: w.clock.now,
      ...(minutes === undefined ? {} : { minProfileAgeMinutes: minutes }),
    });
  }
  const it_ = getInteractable('station_workshop_anvil')!;
  async function joinAged(w: World, name: string, ageMinutes: number): Promise<string> {
    const p = newGuestProfile(name);
    p.createdAt = w.clock.now() - ageMinutes * 60_000;
    return w.join(name, anvil.x, anvil.z, p);
  }

  it('a profile younger than N does not count as distinct (its work counts), and does once old enough', async () => {
    const w = await makeWorld({ activityTunables: TWO });
    const svc = withAge(w, 30);
    await svc.onRoomCreate!(w.ctx);
    const old = await joinAged(w, 'Old', 600);
    const young = await joinAged(w, 'Young', 5);
    for (const sid of [old, young]) {
      w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
      expect((await svc.interact(w.ctx, sid, it_)).ok).toBe(true);
    }
    let d = proj(w);
    expect(d.stage).toBe(0);
    expect(d.contributions).toBe(2);
    expect(d.distinct).toBe(1);
    // A second piece of work while still too new: still one distinct contributor, no stage.
    w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
    expect((await svc.interact(w.ctx, young, it_)).ok).toBe(true);
    d = proj(w);
    expect(d.stage).toBe(0);
    expect(d.distinct).toBe(1);
    // 26 minutes later the profile is 31 minutes old: now it counts, and the stage is reached.
    w.clock.advance(26 * 60_000);
    expect((await svc.interact(w.ctx, young, it_)).ok).toBe(true);
    d = proj(w);
    expect(d.stage).toBe(1);
    expect(d.distinct).toBe(0);
    // the stage's credit names both (the young profile's work was real)
    const stage = (await w.memory.list({ kind: 'project_stage' }))[0]!;
    expect(stage.actors.map((a) => a.name).sort()).toEqual(['Old', 'Young']);
    await svc.onRoomDispose!(w.ctx);
    await w.close();
  });

  it('with N = 0, and with N not given (the default), the same young profile counts at once', async () => {
    for (const minutes of [0, undefined]) {
      const w = await makeWorld({ activityTunables: TWO });
      const svc = withAge(w, minutes);
      await svc.onRoomCreate!(w.ctx);
      const old = await joinAged(w, 'Old', 600);
      const young = await joinAged(w, 'Young', 0);
      for (const sid of [old, young]) {
        w.clock.advance(CONFIG.activities.projectCooldownMs + 10);
        expect((await svc.interact(w.ctx, sid, it_)).ok).toBe(true);
      }
      expect(proj(w).stage).toBe(1);
      await svc.onRoomDispose!(w.ctx);
      await w.close();
    }
  });
});
