/**
 * Shadow casters culled to the view (client/src/build/shadowCull.ts): a build group stops casting in the
 * shadow pass only when its shadow cannot fall inside the camera's view. The camera here is built exactly
 * like CameraRig's (orthographic, 37° elevation, 70 m away, 1440x900, zoom = px per metre) and the light
 * comes from the real environment code (env.keyDir after updateEnvironment).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Box3, Frustum, Matrix4, OrthographicCamera, Sphere, Vector3 } from 'three';
import { SHADOW_CULL, shadowBoxReachesView, shadowReachesView, shadowSweepLength } from '../src/build/shadowCull.js';
import { BASE_YAW, ELEVATION, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from '../src/player/camera.js';
import { env, updateEnvironment } from '../src/world/env.js';

const W = 1440;
const H = 900;
const DISTANCE = 70;
const YAWS = [0, 1, 2, 3].map((k) => BASE_YAW + (k * Math.PI) / 2);
const ZOOMS = [ZOOM_MIN, ZOOM_DEFAULT, ZOOM_MAX];
/** 07:12 (low morning sun), 12:00, 17:30 (low evening sun), 00:00 (moon). */
const TIMES = { low: 0.3, noon: 0.5, evening: 0.73, night: 0 } as const;

function keyDirAt(timeOfDay: number): Vector3 {
  updateEnvironment(timeOfDay, 0);
  return env.keyDir.clone().normalize();
}

/** The game's camera (CameraRig): focus at `f`, yaw, zoom in px per metre at 1440x900. */
function view(yaw: number, zoom: number, f = new Vector3(0, 0, 0)): { frustum: Frustum; cam: OrthographicCamera } {
  const cam = new OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 1, 220);
  cam.zoom = zoom;
  cam.updateProjectionMatrix();
  const hd = Math.cos(ELEVATION) * DISTANCE;
  cam.position.set(f.x + Math.sin(yaw) * hd, f.y + Math.sin(ELEVATION) * DISTANCE, f.z + Math.cos(yaw) * hd);
  cam.lookAt(f);
  cam.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  return { frustum, cam };
}

/** A build group as a box (a cell's pieces): its sphere, as BuildLayer fits it (centre of the box, half diagonal). */
function group(cx: number, cz: number, half: number, top: number, bottom = 0) {
  const box = new Box3(new Vector3(cx - half, bottom, cz - half), new Vector3(cx + half, top, cz + half));
  const sphere = box.getBoundingSphere(new Sphere());
  return { box, sphere, top };
}
/** What BuildLayer decides: the sphere's sweep and the box's sweep must both reach the view. */
const casts = (g: ReturnType<typeof group>, key: Vector3, f: Frustum) =>
  shadowReachesView(g.sphere.center, g.sphere.radius, g.top, key, f.planes) && shadowBoxReachesView(g.box.min, g.box.max, key, f.planes);
const castsBySphere = (g: ReturnType<typeof group>, key: Vector3, f: Frustum) => shadowReachesView(g.sphere.center, g.sphere.radius, g.top, key, f.planes);
const castsByBox = (g: ReturnType<typeof group>, key: Vector3, f: Frustum) => shadowBoxReachesView(g.box.min, g.box.max, key, f.planes);

/**
 * Ground truth (brute force): does any point of the box shade anything that is on screen? Every point of the
 * box is followed down its light ray to the ground (y = 0 here, also the lowest receiver of this scene); if
 * any point of any ray is inside the view, a receiver there would show this group's shadow.
 */
function shadowOnScreen(box: Box3, key: Vector3, f: Frustum, groundY = 0): boolean {
  const p = new Vector3();
  const q = new Vector3();
  const N = 6;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++)
      for (let k = 0; k <= N; k++) {
        p.set(box.min.x + ((box.max.x - box.min.x) * i) / N, box.min.y + ((box.max.y - box.min.y) * j) / N, box.min.z + ((box.max.z - box.min.z) * k) / N);
        const t = (p.y - groundY) / key.y;
        for (let s = 0; s <= 40; s++) {
          q.copy(p).addScaledVector(key, (-t * s) / 40);
          if (f.containsPoint(q)) return true;
        }
      }
  return false;
}

/** Horizontal unit vector of the shadow's direction on the ground (away from the light). */
function shadowHeading(key: Vector3): Vector3 {
  return new Vector3(-key.x, 0, -key.z).normalize();
}

/** Step a group of the given size out from the focus along `dir` until its sphere just leaves the view. */
function justOutside(dir: Vector3, f: Frustum, half: number, top: number, extra = 0.25) {
  for (let d = 0; d < 400; d += 0.25) {
    const g = group(dir.x * d, dir.z * d, half, top);
    if (!f.intersectsSphere(g.sphere)) return group(dir.x * (d + extra), dir.z * (d + extra), half, top);
  }
  throw new Error('never left the view');
}

describe('shadowCull: sweep length', () => {
  it('a box that is not a box (empty / non-finite) always casts', () => {
    const planes = view(BASE_YAW, ZOOM_DEFAULT).frustum.planes;
    const key = new Vector3(0, 1, 0);
    expect(shadowBoxReachesView({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 1 }, key, planes)).toBe(true);
    expect(shadowBoxReachesView({ x: Infinity, y: 0, z: 0 }, { x: -Infinity, y: 1, z: 1 }, key, planes)).toBe(true);
    expect(shadowReachesView({ x: NaN, y: 0, z: 0 }, 1, 1, key, planes)).toBe(true);
  });
  it('reaches the floor along the light and is clamped at a sun on the horizon', () => {
    const top = 8;
    const l = shadowSweepLength(top, { x: 0, y: 0.5, z: Math.sqrt(0.75) });
    expect(l).toBeCloseTo((top - SHADOW_CULL.floorY) / 0.5, 6);
    expect(shadowSweepLength(top, { x: 1, y: 0, z: 0 })).toBe(Math.min(SHADOW_CULL.maxLength, (top - SHADOW_CULL.floorY) / SHADOW_CULL.minLightY));
    expect(shadowSweepLength(top, { x: 1, y: -0.2, z: 0 })).toBeLessThanOrEqual(SHADOW_CULL.maxLength);
    expect(SHADOW_CULL.margin).toBeGreaterThanOrEqual(2);
  });
  it('the 07:12 sun is low (long shadows) and the night key light is the moon', () => {
    expect(keyDirAt(TIMES.low).y).toBeLessThan(0.45);
    expect(keyDirAt(TIMES.noon).y).toBeGreaterThan(0.6);
    updateEnvironment(TIMES.night, 0);
    expect(env.sunElevation).toBeLessThan(0);
    expect(keyDirAt(TIMES.night).toArray().map((v) => Math.round(v * 100) / 100)).toEqual(new Vector3(-0.45, 0.78, -0.42).normalize().toArray().map((v) => Math.round(v * 100) / 100));
  });
});

for (const [label, time] of Object.entries(TIMES)) {
  describe(`shadowCull at ${label} (time ${time}), every camera yaw`, () => {
    let key: Vector3;
    beforeAll(() => {
      key = keyDirAt(time);
    });
    for (const [yi, yaw] of YAWS.entries()) {
      for (const zoom of ZOOMS) {
        const name = `yaw ${yi} (${Math.round((yaw * 180) / Math.PI)}°), zoom ${zoom}`;
        it(`${name}: a group in view casts`, () => {
          const { frustum } = view(yaw, zoom);
          expect(casts(group(0, 0, 4, 6), key, frustum)).toBe(true);
          // A whole 48 m cell around the focus, and a small group right at the view's edge.
          expect(casts(group(0, 0, 24, 9), key, frustum)).toBe(true);
          const edge = justOutside(new Vector3(1, 0, 0), frustum, 1, 3, -0.5);
          expect(frustum.intersectsSphere(edge.sphere)).toBe(true);
          expect(casts(edge, key, frustum)).toBe(true);
        });
        it(`${name}: a group outside the view with its shadow falling away does not cast`, () => {
          const { frustum } = view(yaw, zoom);
          const away = shadowHeading(key);
          // Some metres outside the view: past the margin and the conservative sweep (the sphere of a 6 x 6 x 6 m
          // group reaches ~5 m below its base, and the sweep drops to the floor below the water line, which on
          // screen moves back towards the top / bottom edge). Its shadow heads further out.
          const g = justOutside(away, frustum, 3, 6, SHADOW_CULL.margin + 10);
          expect(frustum.intersectsSphere(g.sphere)).toBe(false);
          expect(shadowOnScreen(g.box, key, frustum)).toBe(false);
          expect(casts(g, key, frustum)).toBe(false);
        });
        it(`${name}: a group just outside the view whose shadow reaches in casts`, () => {
          const { frustum } = view(yaw, zoom);
          // Two storeys and a roof (8 m), stepped just out of the view in every direction; where its shadow
          // still falls back onto the screen (the up-light side; at 07:12 the shadows are long) it must cast.
          let reaching = 0;
          for (let a = 0; a < 72; a++) {
            const th = (a / 72) * Math.PI * 2;
            const g = justOutside(new Vector3(Math.cos(th), 0, Math.sin(th)), frustum, 1, 8, 0.5);
            expect(frustum.intersectsSphere(g.sphere)).toBe(false);
            if (!shadowOnScreen(g.box, key, frustum)) continue;
            reaching++;
            expect(casts(g, key, frustum)).toBe(true);
          }
          if (time === TIMES.low) expect(reaching).toBeGreaterThan(0);
        });
      }
    }
  });
}

describe('shadowCull never drops a shadow that is on screen (brute force)', () => {
  it('all four yaws, both zoom extremes, low sun, noon, evening and moon: groups all around the view', () => {
    let checked = 0;
    let culled = 0;
    let shadowsOnScreen = 0;
    // Deterministic pseudo-random groups.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const time of Object.values(TIMES)) {
      const key = keyDirAt(time);
      for (const yaw of YAWS) {
        for (const zoom of [ZOOM_MIN, ZOOM_MAX]) {
          const focus = new Vector3((rnd() - 0.5) * 40, 0, (rnd() - 0.5) * 40);
          const { frustum } = view(yaw, zoom, focus);
          // Spread over a ring wider than the view (its half-width is 30 m at the widest zoom).
          const spread = (W / 2 / zoom) * 2.4 + 20;
          for (let n = 0; n < 60; n++) {
            const half = [0.6, 2, 6, 24][n % 4]!;
            const top = 1 + rnd() * 11;
            const g = group(focus.x + (rnd() - 0.5) * 2 * spread, focus.z + (rnd() - 0.5) * 2 * spread, half, top);
            // Receivers down to the lowest floor the culling assumes (the creek bed is below the water line).
            const truth = shadowOnScreen(g.box, key, frustum, SHADOW_CULL.floorY);
            const cast = casts(g, key, frustum);
            if (truth) {
              shadowsOnScreen++;
              expect(castsBySphere(g, key, frustum)).toBe(true);
              expect(castsByBox(g, key, frustum)).toBe(true);
              expect(cast, `group at ${g.box.min.x.toFixed(1)},${g.box.min.z.toFixed(1)} (half ${half}, top ${top.toFixed(1)}) yaw ${yaw.toFixed(2)} zoom ${zoom} time ${time}`).toBe(true);
            }
            if (!cast) culled++;
            checked++;
          }
        }
      }
    }
    // The test means something: plenty of both kinds.
    expect(shadowsOnScreen).toBeGreaterThan(checked * 0.15);
    expect(culled).toBeGreaterThan(checked * 0.25);
  });

});
