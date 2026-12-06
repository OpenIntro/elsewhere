/**
 * Shared Playwright helpers for the browser scripts (e2e-build, build-screenshots,
 * build-scale): snapshot polling, click/tap-to-move hops, keyboard walking along
 * an A* route over the shared collision, and the real build UI (palette, ghost
 * aiming by hover or tap, Place / Rotate buttons). Every action is a real input
 * in a real page; nothing here talks to the server directly.
 */
import { BUILDINGS, CONFIG, PIECES, isWalkable, zoneContains } from '@elsewhere/shared';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const snap = (page) => page.evaluate(() => window.__ELSEWHERE__?.snapshot() ?? null);
export const query = (page, name, ...args) => page.evaluate(([n, a]) => window.__ELSEWHERE__.query(n, ...a), [name, args]);
/**
 * The closed roof under a screen point, or null (Brief QL: a tap whose ray meets a closed roof walks to that
 * building's door, not to the ground behind it). Null too on a client without the query (before QL).
 */
export const roofAt = (page, x, y) => query(page, 'roofFromScreen', x, y).catch(() => null);
export function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export async function waitSnap(page, pred, label, timeout = 90_000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeout) {
    last = await snap(page).catch(() => null);
    if (last && pred(last)) return last;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${label}; last local ${JSON.stringify(last?.local)} build ${JSON.stringify(last?.build ? { ...last.build, pieces: undefined } : null).slice(0, 400)}`);
}

export async function onCanvas(page, x, y) {
  return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y]);
}

/** Screen point of a world point (ground height by default) that lands on the canvas. */
export async function screenOf(page, x, z, y) {
  const p = await query(page, 'worldToScreen', x, z, y);
  assert(p, `no screen point for (${x.toFixed(1)}, ${z.toFixed(1)})`);
  const vp = page.viewportSize();
  assert(p.x > 6 && p.y > 6 && p.x < vp.width - 6 && p.y < vp.height - 6, `(${x.toFixed(1)}, ${z.toFixed(1)}) is off screen at ${p.x.toFixed(0)},${p.y.toFixed(0)}`);
  if (!(await onCanvas(page, p.x, p.y))) {
    // Cycle 10 QA: name what covers it (e2e:phone check 2 failed this way in both full runs, never alone).
    const what = await page.evaluate(([px, py]) => {
      const e = document.elementFromPoint(px, py);
      const t = e?.closest('[data-testid]');
      return e ? `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0]}` : ''}${t ? ` in [${t.getAttribute('data-testid')}] "${(t.textContent ?? '').trim().slice(0, 80)}"` : ` "${(e.textContent ?? '').trim().slice(0, 40)}"`}` : 'nothing';
    }, [p.x, p.y]);
    assert(false, `UI covers ${p.x.toFixed(0)},${p.y.toFixed(0)} (world ${x.toFixed(1)}, ${z.toFixed(1)}): ${what}`);
  }
  return p;
}

/** Click (desktop) or tap (touch) a UI element. */
export async function press(page, sel) {
  if (page.__touch) await page.locator(sel).tap();
  else await page.click(sel);
}

export async function tapOrClick(page, x, y) {
  if (page.__touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

/**
 * Wait (up to `timeout`) until the camera has stopped easing: focus, zoom and yaw unchanged between two
 * looks, and the screen-space focus shift (a sheet or the build strip covering part of the screen) at
 * its target. A screen point chosen while it still moves can land somewhere else by the time it is
 * tapped — at a few fps the easing used to be over before the next action; at test-profile frame
 * rates the next tap can come mid-ease.
 */
export async function cameraSettled(page, timeout = 4_000) {
  const t0 = Date.now();
  let prev = null;
  while (Date.now() - t0 < timeout) {
    const s = await snap(page);
    const c = s?.camera;
    if (!c) return;
    const sh = s.cameraShift;
    const shifted = !sh || (Math.abs(sh.shift.x - sh.target.x) < 0.5 && Math.abs(sh.shift.y - sh.target.y) < 0.5);
    if (prev && shifted && Math.hypot(c.focus.x - prev.focus.x, c.focus.z - prev.focus.z) < 0.02 && Math.abs(c.zoom - prev.zoom) < 0.05 && Math.abs(c.yaw - prev.yaw) < 1e-3) return;
    prev = c;
    await sleep(150);
  }
}

/** Cycle 10 (Brief TS): a hop tap must bring the walker at least this much nearer the target (m, server positions). */
export const HOP_PROGRESS = 0.25;
/** The nudge looks for a tap that makes progress within this many metres of the aim point. */
export const NUDGE_RING = 3;
/** Taps (or roof routes) in a row that end no nearer the target than the best so far before the hop gives up. */
export const HOP_STALLS = 4;

/**
 * Brief TS: the tap near screen point (x, y) that makes progress towards `target`. Candidates are (x, y)
 * itself, then rings of ground points round the spot it aims at (0.35 m … NUDGE_RING m). A candidate counts
 * only when its tap walks (on the canvas, picks nothing, not on a closed roof, walkable ground or a ground
 * storey's floor) and where that walk ends is at least `HOP_PROGRESS` m nearer the target than the walker
 * (`here`): never the walker's own spot. The nearest ring with such a tap wins; within it, the tap whose walk
 * ends nearest the target. One page round trip. Returns { best: { x, y, d } | null, roofs: [ids of closed
 * roofs met by taps that would otherwise have made progress] }.
 */
export async function progressNudge(page, x, y, target, here, kind = page.__touch ? 'touch' : 'mouse') {
  const vp = page.viewportSize();
  return page.evaluate(
    ([x, y, target, here, kind, W, H, PROG, RING]) => {
      const Q = (n, ...a) => {
        try {
          return window.__ELSEWHERE__.query(n, ...a) ?? null;
        } catch {
          return null;
        }
      };
      const ground = (px, py) => {
        const sg = Q('storeyFromScreen', px, py);
        return sg && !sg.level ? sg : Q('groundFromScreen', px, py);
      };
      const roofs = new Set();
      const centre = ground(x, y);
      for (const r of [0, 0.35, 0.7, 1.1, 1.6, 2.2, RING]) {
        const n = r === 0 ? 1 : r < 1.5 ? 8 : 12;
        let best = null;
        for (let k = 0; k < n; k++) {
          let p = { x, y };
          if (r > 0) {
            if (!centre) break;
            const th = (k / n) * 2 * Math.PI + (r * 0.7) % 1; // rings turned against each other
            p = Q('worldToScreen', centre.x + Math.cos(th) * r, centre.z + Math.sin(th) * r);
            if (!p) continue;
          }
          if (!(p.x > 6 && p.y > 6 && p.x < W - 6 && p.y < H - 6)) continue;
          const g = ground(p.x, p.y);
          if (!g) continue;
          const d = Math.hypot(g.x - target.x, g.z - target.z);
          if (d > here - PROG || (best && d >= best.d)) continue;
          const roof = Q('roofFromScreen', p.x, p.y);
          if (roof) {
            roofs.add(roof.id);
            continue;
          }
          if (!Q('isWalkable', g.x, g.z) || Q('pick', p.x, p.y, kind) || document.elementFromPoint(p.x, p.y)?.tagName !== 'CANVAS') continue;
          best = { x: p.x, y: p.y, d };
        }
        if (best) return { best, roofs: [...roofs] };
      }
      return { best: null, roofs: [...roofs] };
    },
    [x, y, target, here, kind, vp.width, vp.height, HOP_PROGRESS, NUDGE_RING],
  );
}

/** Brief TS: the message a hop that cannot make progress throws (never a bare `last null`). */
export function hopGaveUp(local, target, roofs) {
  const d = Math.hypot(local.x - target.x, local.z - target.z);
  return `hop gave up at (${local.x.toFixed(2)}, ${local.z.toFixed(2)}), ${d.toFixed(2)} m from target (${target.x.toFixed(2)}, ${target.z.toFixed(2)}): every tap within ${NUDGE_RING} m hit a roof (${[...roofs].join(', ') || 'none'}) or made no progress`;
}

/** Click/tap-to-move in hops towards a far target (the camera follows), until within `near`. */
export async function hopToward(page, target, near = 1.5, timeout = 150_000) {
  const vp = page.viewportSize();
  const t0 = Date.now();
  let last = null;
  // Brief TS: the best distance reached so far, and how many hops in a row have not improved on it by HOP_PROGRESS.
  let bestD = Infinity;
  let stalled = 0;
  const roofsSeen = new Set();
  // A panel the caller left open is theirs; one that opens during the walk was opened by a hop tap.
  const panel0 = (await snap(page))?.ui?.panel ?? null;
  while (Date.now() - t0 < timeout) {
    const s = await snap(page);
    const dNow = Math.hypot(s.local.x - target.x, s.local.z - target.z);
    if (dNow < near) return s;
    if (dNow <= bestD - HOP_PROGRESS) {
      bestD = dNow;
      stalled = 0;
    } else if (last && ++stalled >= HOP_STALLS) throw new Error(`${hopGaveUp(s.local, target, roofsSeen)} (${HOP_STALLS} hops in a row ended no nearer than ${bestD.toFixed(2)} m; last ${JSON.stringify(last)})`);
    // A hop tap landed on someone or something (a profile, a sign, a seat card…) and opened its panel:
    // close it, as a player would — left open it covers the screen and blocks the next taps.
    const opened = s.ui?.panel ?? null;
    if (last && opened && opened !== panel0 && (await page.locator('[data-testid=sheet-close]').first().isVisible().catch(() => false))) {
      await press(page, '[data-testid=sheet-close] >> nth=0');
      await waitSnap(page, (q) => (q.ui?.panel ?? null) !== opened, `${opened} closed`, 10_000);
    }
    // The camera eases after the player for a moment after each hop: aim once it has stopped.
    await cameraSettled(page);
    const me = await query(page, 'worldToScreen', s.local.x, s.local.z);
    let tp = await query(page, 'worldToScreen', target.x, target.z);
    // A built floor above the ground (a house on a stone foundation) is where a tap there walks (the client
    // picks the floor's top, cycle 07 QA D1), not the ground under it: aim at the target drawn on that floor.
    const st = await query(page, 'storeyFromScreen', tp.x, tp.y);
    if (st && !st.level && Math.hypot(st.x - target.x, st.z - target.z) > 0.05) {
      const s0 = await query(page, 'worldToScreen', st.x, st.z, 0);
      const s1 = await query(page, 'worldToScreen', st.x, st.z, 10);
      const h = s0 && s1 && Math.abs(s1.y - s0.y) > 1e-6 ? (10 * (tp.y - s0.y)) / (s1.y - s0.y) : null;
      const on = h === null ? null : await query(page, 'worldToScreen', target.x, target.z, h);
      const back = on ? await query(page, 'storeyFromScreen', on.x, on.y) : null;
      if (back && !back.level && Math.hypot(back.x - target.x, back.z - target.z) < 0.15) tp = on;
    }
    let x = tp.x;
    let y = tp.y;
    const m = 0.18;
    const inside = (px, py) => px > vp.width * m && px < vp.width * (1 - m) && py > vp.height * m && py < vp.height * (1 - m);
    if (!inside(x, y)) {
      let k = 1;
      for (; k > 0.05; k -= 0.05) if (inside(me.x + (tp.x - me.x) * k, me.y + (tp.y - me.y) * k)) break;
      x = me.x + (tp.x - me.x) * k;
      y = me.y + (tp.y - me.y) * k;
    }
    if (!(await onCanvas(page, x, y))) y -= 40;
    // A tap on a person or a thing would open / use it instead of walking: tap beside it, like a player would.
    const kind = page.__touch ? 'touch' : 'mouse';
    // Cycle 10 (Brief TS): the nudge must make progress. Of the taps within NUDGE_RING m of the aim point that
    // walk, the one whose walk ends nearest the target, and only if that is at least HOP_PROGRESS m nearer
    // than the walker is now (progressNudge). Before, it took the "free" spot nearest the target even when
    // that was the walker's own spot (e2e:build2 12: the target behind House 1's roof from B's phone camera)
    // and tapped it until the timeout, so the roof detour below never ran.
    const { best: nudge, roofs } = await progressNudge(page, x, y, target, dNow, kind);
    for (const r of roofs) roofsSeen.add(r);
    let planned = !!nudge;
    if (nudge) {
      x = nudge.x;
      y = nudge.y;
    } else if (await roofAt(page, x, y)) {
      // Brief QL: the target is behind (or under) a closed roof from here. Go round it: the free screen point
      // whose walk ends nearest the target, if that is nearer than where the player stands; only when there
      // is none (the target is under the roof) in through the building's door.
      const r0 = await roofAt(page, x, y);
      if (r0?.id) roofsSeen.add(r0.id);
      if (await roofRoute(page, s, x, y, target, kind)) {
        last = { roofRoute: [Math.round(x), Math.round(y)] };
        continue;
      }
      const d = await roofDetour(page, s, target, kind);
      if (d) {
        x = d.x;
        y = d.y;
        planned = true;
      }
    }
    // Inside a room (a walk-in or a built one), a tap whose ray meets the room's far wall or furniture stays
    // in the room (cycle 07 indoor clicks: player/indoorClick.ts), so it never leads out towards a target
    // beyond that wall. Tap instead where the plain walk applies (out through the door / a cut-away wall,
    // or the room's floor) and whose ground is nearest the target, as a player would aim for the door.
    let indoor = (await query(page, 'indoorClick', x, y).catch(() => null));
    if (indoor && indoor.kind !== 'walk' && typeof s.motion?.y === 'number') {
      // First the target as drawn on the floor the player stands on (a built floor stands above the ground).
      const f = await query(page, 'worldToScreen', target.x, target.z, s.motion.y);
      if (f && inside(f.x, f.y) && (await onCanvas(page, f.x, f.y)) && !(await query(page, 'pick', f.x, f.y, kind))) {
        const r = (await query(page, 'indoorClick', f.x, f.y).catch(() => null));
        if (!r || r.kind === 'walk') {
          x = f.x;
          y = f.y;
          indoor = null;
          planned = true;
        }
      }
    }
    if (indoor && indoor.kind !== 'walk') {
      const here = Math.hypot(s.local.x - target.x, s.local.z - target.z);
      let best = null;
      const step = Math.max(36, Math.round(vp.width / 24));
      for (let py = vp.height * m; py <= vp.height * (1 - m); py += step) {
        for (let px = vp.width * 0.08; px <= vp.width * 0.92; px += step) {
          // Where a tap there walks: the room's own resolution, else the storey / ground spot under it.
          const g = (await query(page, 'storeyFromScreen', px, py)) ?? (await query(page, 'groundFromScreen', px, py));
          if (!g) continue;
          const d0 = Math.hypot(g.x - target.x, g.z - target.z);
          if (d0 >= here - 0.05 || (best && d0 >= best.d)) continue;
          if ((await query(page, 'pick', px, py, kind)) || !(await onCanvas(page, px, py))) continue;
          const r = (await query(page, 'indoorClick', px, py).catch(() => null));
          if (r && r.kind !== 'walk') continue;
          const dest = r ? r.at : g;
          const d = Math.hypot(dest.x - target.x, dest.z - target.z);
          if (d >= here - 0.05 || (best && d >= best.d)) continue;
          if (!r && !g.level && !(await query(page, 'isWalkable', g.x, g.z))) continue;
          best = { x: px, y: py, d };
        }
      }
      if (best) {
        x = best.x;
        y = best.y;
        indoor = null;
        planned = true;
      }
    }
    // Brief TS: no tap within reach makes progress (not the nudge, not a way round a roof, not out of a room):
    // say so, instead of tapping the same spot until the timeout.
    if (!planned) throw new Error(`${hopGaveUp(s.local, target, roofsSeen)} (aim (${Math.round(x)}, ${Math.round(y)}); last ${JSON.stringify(last)})`);
    last = { tap: [Math.round(x), Math.round(y)], ground: await query(page, 'groundFromScreen', x, y), pick: await query(page, 'pick', x, y, kind), ...(indoor ? { indoor } : {}) };
    await tapOrClick(page, x, y);
    await sleep(300);
    await waitSnap(page, (q) => !q.motion?.path && q.local.speed < 0.05, 'hop finished', 40_000);
  }
  const s = await snap(page);
  throw new Error(`could not hop to (${target.x.toFixed(1)}, ${target.z.toFixed(1)}); at ${JSON.stringify(s?.local)} ${s?.connection} motion ${JSON.stringify(s?.motion)} zoom ${s?.view?.zoom?.toFixed(1)} build ${s?.build?.mode} panel ${JSON.stringify(s?.ui?.panel ?? null)}; last ${JSON.stringify(last)}`);
}

/**
 * Whether the closed roof `r` (roofFromScreen) is over the target: a town building's footprint (+0.3 m eaves)
 * holds it, or, for a built roof (whose pieces the page does not list), its door is within 4 m (the rooms
 * built in these suites are a few metres across). Otherwise the roof only hides the target from this view.
 */
export function roofCovers(r, target) {
  if (r.kind === 'town') {
    const b = BUILDINGS.find((q) => q.id === r.id);
    return !!b && zoneContains({ center: b.position, halfWidth: b.width / 2, halfDepth: b.depth / 2, yaw: b.yaw }, target, 0.3);
  }
  return !!r.approach && Math.hypot(r.approach.x - target.x, r.approach.z - target.z) < 4;
}

/**
 * Brief QL, a tap point (x, y) on a closed roof: a target under that roof is reached through its door
 * (roofDoorway); one the roof only hides is walked round — via the free point roofDetour finds, else with
 * the keys. True when it moved the player itself (the caller re-plans); false when the caller should tap
 * roofDetour's point.
 */
export async function roofRoute(page, s, x, y, target, kind) {
  const r = await roofAt(page, x, y);
  if (!r) return false;
  if (roofCovers(r, target)) return roofDoorway(page, s, x, y, target);
  if (await roofDetour(page, s, target, kind)) return false;
  if (process.env.E2E_DIAG) console.log(`[diag] hop: (${target.x.toFixed(1)}, ${target.z.toFixed(1)}) is behind the ${r.kind} roof ${r.id} and no free point is nearer it; walking with the keys`);
  await keyboardRoute(page, [target], { timeout: 90_000 }).catch(() => undefined);
  return true;
}

/**
 * Brief QL: with the target hidden behind a closed roof (a tap there would walk to that building's door),
 * the screen point, on a coarse grid, that is on the canvas, off any roof, picks nothing and whose ground
 * is walkable and nearest the target — if that is at least 0.5 m nearer than the player is now. Else null.
 */
export async function roofDetour(page, s, target, kind = page.__touch ? 'touch' : 'mouse') {
  const vp = page.viewportSize();
  const here = Math.hypot(s.local.x - target.x, s.local.z - target.z);
  const step = Math.max(32, Math.round(vp.width / 24));
  let best = null;
  for (let py = vp.height * 0.15; py <= vp.height * 0.85; py += step) {
    for (let px = vp.width * 0.08; px <= vp.width * 0.92; px += step) {
      const sg = await query(page, 'storeyFromScreen', px, py);
      const g = sg && !sg.level ? sg : await query(page, 'groundFromScreen', px, py);
      if (!g) continue;
      const d = Math.hypot(g.x - target.x, g.z - target.z);
      if (d > here - 0.5 || (best && d >= best.d)) continue;
      if (!(await query(page, 'isWalkable', g.x, g.z))) continue;
      if ((await roofAt(page, px, py)) || (await query(page, 'pick', px, py, kind)) || !(await onCanvas(page, px, py))) continue;
      best = { x: px, y: py, d };
    }
  }
  if (best && process.env.E2E_DIAG) console.log(`[diag] hop: (${target.x.toFixed(1)}, ${target.z.toFixed(1)}) is behind a roof from here; round it via (${best.x.toFixed(0)}, ${best.y.toFixed(0)}), ${best.d.toFixed(1)} m from it`);
  return best;
}

/**
 * Brief QL: a target under a closed roof (a spot inside a built room seen from outside) has no screen point
 * nearby that walks to it: a tap there meets the roof and walks to that building's door. So tap the roof
 * (the product's own walk to the door) until the player stands at its door, then walk in with the keys.
 * True when it moved the player this way (the caller re-plans), false when (x, y) is not on a roof.
 */
export async function roofDoorway(page, s, x, y, target) {
  const r = await roofAt(page, x, y);
  if (!r?.approach) return false;
  if (Math.hypot(s.local.x - r.approach.x, s.local.z - r.approach.z) > 0.8) {
    if (process.env.E2E_DIAG) console.log(`[diag] hop: (${target.x.toFixed(1)}, ${target.z.toFixed(1)}) is under the ${r.kind} roof ${r.id}: tapping it walks to its door (${r.approach.x.toFixed(1)}, ${r.approach.z.toFixed(1)})`);
    await tapOrClick(page, x, y);
    await sleep(300);
    await waitSnap(page, (q) => !q.motion?.path && q.local.speed < 0.05, 'hop finished', 40_000);
    // still not at the door (a tap elsewhere took it, or no path): in through the door with the keys
    const q = await snap(page);
    if (Math.hypot(q.local.x - r.approach.x, q.local.z - r.approach.z) <= 0.8) return true;
    await keyboardRoute(page, [r.approach], { timeout: 90_000 }).catch(() => undefined);
    return true;
  }
  if (process.env.E2E_DIAG) console.log(`[diag] hop: at the door of ${r.id}; walking in to (${target.x.toFixed(1)}, ${target.z.toFixed(1)}) with the keys`);
  await keyboardRoute(page, [target], { timeout: 90_000 }).catch(() => undefined);
  return true;
}

/** A* on a 0.25 m grid over the shared collision (+ optional extra blockers), string-pulled. */
export function route(from, to, blocked = () => false) {
  const G = 0.25;
  const r = CONFIG.movement.playerRadius + 0.06;
  const key = (i, j) => `${i},${j}`;
  const pt = (i, j) => ({ x: i * G, z: j * G });
  const walk = new Map();
  const free = (p, rr) => isWalkable(p, rr) && !blocked(p, rr);
  const ok = (i, j) => {
    const k = key(i, j);
    if (!walk.has(k)) walk.set(k, free(pt(i, j), r));
    return walk.get(k);
  };
  const si = Math.round(from.x / G);
  const sj = Math.round(from.z / G);
  const ti = Math.round(to.x / G);
  const tj = Math.round(to.z / G);
  const h = (i, j) => Math.hypot(i - ti, j - tj) * G;
  const open = [[h(si, sj), 0, si, sj]];
  const came = new Map([[key(si, sj), null]]);
  const cost = new Map([[key(si, sj), 0]]);
  for (let iter = 0; open.length && iter < 60_000; iter++) {
    let bi = 0;
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
    const [, g, i, j] = open.splice(bi, 1)[0];
    if (i === ti && j === tj) {
      const out = [];
      for (let k = key(i, j); k; k = came.get(k)) {
        const [a, b] = k.split(',').map(Number);
        out.unshift(pt(a, b));
      }
      out.push(to);
      const clear = (p, q) => {
        const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.1);
        for (let k = 1; k < n; k++) if (!free({ x: p.x + ((q.x - p.x) * k) / n, z: p.z + ((q.z - p.z) * k) / n }, r + 0.05)) return false;
        return true;
      };
      const pulled = [];
      let at = 0;
      while (at < out.length - 1) {
        let j2 = out.length - 1;
        while (j2 > at + 1 && !clear(out[at], out[j2])) j2--;
        pulled.push(out[j2]);
        at = j2;
      }
      return pulled;
    }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (!ok(ni, nj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      const ng = g + Math.hypot(di, dj) * G;
      const k = key(ni, nj);
      if (ng < (cost.get(k) ?? Infinity)) {
        cost.set(k, ng);
        came.set(k, key(i, j));
        open.push([ng + h(ni, nj), ng, ni, nj]);
      }
    }
  }
  return [to];
}

/** Distance from p to the segment a–b (ground plane). */
function segmentDistance(p, a, b) {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const l2 = vx * vx + vz * vz;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / l2)) : 0;
  return Math.hypot(a.x + vx * t - p.x, a.z + vz * t - p.z);
}

/**
 * Keyboard walking towards waypoints: every step pick the camera-relative
 * W/A/S/D combination closest to the direction of the next waypoint.
 */
export async function keyboardWalk(page, waypoints, { reach = 0.45, timeout = 40_000 } = {}) {
  const held = new Set();
  const press = async (keys) => {
    for (const k of [...held])
      if (!keys.has(k)) {
        await page.keyboard.up(k);
        held.delete(k);
      }
    for (const k of keys)
      if (!held.has(k)) {
        await page.keyboard.down(k);
        held.add(k);
      }
  };
  const t0 = Date.now();
  try {
    for (const [wi, wp] of waypoints.entries()) {
      let last = null;
      let stall = 0;
      let nudge = 0;
      const via = wi < waypoints.length - 1;
      for (;;) {
        const s = await snap(page);
        if (Date.now() - t0 > timeout) {
          const focus = await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`);
          throw new Error(`keyboard walk timed out before (${wp.x.toFixed(1)}, ${wp.z.toFixed(1)}); at (${s.local.x.toFixed(2)}, ${s.local.z.toFixed(2)}) anim ${s.local.anim}, connection ${s.connection}, build ${s.build?.mode}, focus ${focus}, ui ${JSON.stringify(s.ui ?? null).slice(0, 160)}`);
        }
        const dx = wp.x - s.local.x;
        const dz = wp.z - s.local.z;
        if (Math.hypot(dx, dz) < reach) break;
        // A via point walked straight through counts as passed. At ~2 fps one key press moves the player
        // ~4 m (the key is held for whole ~0.5 s frames), more than twice `reach`, so a step can jump
        // over a via point and the next one back again, forever (seen at the Town Hall door).
        if (via && last && segmentDistance(wp, last, s.local) < reach) break;
        const yaw = s.view.yaw;
        const mx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const my = -(dx * Math.sin(yaw) + dz * Math.cos(yaw));
        const a = Math.atan2(my, mx);
        const dist = Math.hypot(dx, dz);
        const moved = last ? Math.hypot(s.local.x - last.x, s.local.z - last.z) : 1;
        last = { x: s.local.x, z: s.local.z };
        if (moved > 0.05) {
          stall = 0;
          if (nudge && moved > 0.4) nudge = 0;
        } else if (++stall >= 4) {
          nudge = nudge === 0 ? 1 : nudge > 0 ? -nudge : -nudge + 1;
          if (Math.abs(nudge) > 2) nudge = 1;
          stall = 0;
        }
        let sector = Math.round(a / (Math.PI / 4)) + nudge;
        if (sector > 4) sector -= 8;
        if (sector < -4) sector += 8;
        const combos = { 0: ['KeyD'], 1: ['KeyD', 'KeyW'], 2: ['KeyW'], 3: ['KeyA', 'KeyW'], 4: ['KeyA'], [-4]: ['KeyA'], [-3]: ['KeyA', 'KeyS'], [-2]: ['KeyS'], [-1]: ['KeyD', 'KeyS'] };
        await press(new Set(combos[sector] ?? ['KeyW']));
        // At least ~250 ms: headless software rendering runs at a few fps and a shorter press can fall between frames.
        await sleep(Math.max(250, Math.min(450, (dist / CONFIG.movement.walkSpeed) * 1000 * 0.5)));
        await press(new Set());
      }
    }
  } finally {
    await press(new Set());
  }
}

/** Keyboard walk along an A* route through `via` points. */
export async function keyboardRoute(page, via, opts = {}) {
  let from = (await snap(page)).local;
  const wps = [];
  for (const v of via) {
    wps.push(...route(from, v, opts.blocked));
    from = v;
  }
  await keyboardWalk(page, wps, { reach: 0.9, ...opts });
}

// ---------------------------------------------------------------------------
// Build UI
// ---------------------------------------------------------------------------

export const buildState = async (page) => (await snap(page))?.build ?? null;

/** Open build mode through the nav button (or the B key) and wait for the dock + snapshot. */
export async function openBuild(page, { key = false } = {}) {
  if (!(await page.$('[data-testid=build-dock]'))) {
    if (key) await page.keyboard.press('KeyB');
    else await page.click('[data-testid=nav-build]');
  }
  await page.waitForSelector('[data-testid=build-dock]', { timeout: 20_000 });
  await waitSnap(page, (s) => s.build?.synced && s.build.mode !== 'off', 'build mode on + synced', 30_000);
}

export async function closeBuild(page) {
  if (await page.$('[data-testid=build-done]')) await page.click('[data-testid=build-done]');
  await waitSnap(page, (s) => s.build?.mode === 'off', 'build mode off', 15_000);
}

/** Pick a piece (category tab → tile) and optionally a style, through the palette. */
export async function choosePiece(page, kind, { variant, category } = {}) {
  const st = await buildState(page);
  const tap = (sel) => (page.__touch ? page.locator(sel).tap() : page.click(sel));
  if (st.mode === 'remove') await tap('[data-testid=build-tool-remove]');
  if (st.mode === 'clear') await tap('[data-testid=build-tool-clear]');
  if (category) await tap(`[data-testid=build-tab-${category}]`);
  await tap(`[data-testid=build-piece-${kind}]`);
  if (variant) await tap(`[data-testid=build-variant-${variant}]`);
  await waitSnap(page, (s) => s.build?.kind === kind && s.build.mode === 'place', `piece ${kind} chosen`, 10_000);
}

/** Turn the piece with the on-screen Rotate button (or R) until it has `rot` quarter turns. */
export async function rotateTo(page, rot, { key = false } = {}) {
  for (let i = 0; i < 4; i++) {
    const st = await buildState(page);
    if (st.rot === rot) return;
    if (key) await page.keyboard.press('KeyR');
    else await press(page, '[data-testid=build-rotate]');
    await waitSnap(page, (s) => s.build?.rot !== st.rot, 'rotated', 10_000);
  }
  throw new Error(`could not rotate to ${rot}`);
}

/**
 * Aim the ghost at world (x, z) — hover (mouse) or tap (touch) the screen
 * point of (x, y, z) — and wait until the ghost sits on that grid cell.
 */
/**
 * Where a player points for a piece at (x, z) when the caller gives no height: the boards of a
 * ground-storey floor there (since cycle 03 a house on sloping ground stands propped level, up to
 * 1.5 m above the ground: the bare ground under its boards is not what anyone points at), else the
 * ground. A point on a floor's edge (a wall line) is aimed 0.3 m inside the boards.
 */
export async function boardsAim(page, x, z, aim) {
  const ax = aim?.x ?? x;
  const az = aim?.z ?? z;
  const floors = ((await buildState(page))?.pieces ?? []).filter((p) => p.kind === 'floor' && p.level === 0 && Math.abs(p.x - ax) <= 1 + 1e-6 && Math.abs(p.z - az) <= 1 + 1e-6);
  if (!floors.length) return { y: undefined, aim };
  const f = floors[0];
  const edge = (d) => Math.abs(Math.abs(d) - 1) < 0.05;
  const inX = edge(ax - f.x) ? ax + Math.sign(f.x - ax) * 0.3 : ax;
  const inZ = edge(az - f.z) ? az + Math.sign(f.z - az) * 0.3 : az;
  return { y: Math.max(...floors.map((p) => p.y)) + PIECES.floor.h, aim: inX !== ax || inZ !== az || aim ? { x: inX, z: inZ } : undefined };
}

export async function aimGhost(page, x, z, y, { level, aim } = {}) {
  if (y === undefined && !(level > 0)) ({ y, aim } = await boardsAim(page, x, z, aim));
  await cameraSettled(page);
  const p = await screenOf(page, aim?.x ?? x, aim?.z ?? z, y);
  if (page.__touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.move(p.x, p.y, { steps: 2 });
  return waitSnap(page, (s) => s.build?.ghost && Math.abs(s.build.ghost.x - x) < 0.01 && Math.abs(s.build.ghost.z - z) < 0.01 && (level === undefined || s.build.ghost.level === level), `ghost at (${x}, ${z})${level !== undefined ? ` level ${level}` : ''}`, 20_000);
}

/**
 * Place the chosen piece at (x, z) through the real UI: aim, then click
 * (desktop) or tap Place (touch). Resolves with the new piece (as the build
 * debug section lists it) once the server has confirmed it.
 */
export async function placeHere(page, x, z, y, { level, aim } = {}) {
  if (y === undefined && !(level > 0)) ({ y, aim } = await boardsAim(page, x, z, aim));
  const s0 = await aimGhost(page, x, z, y, { level, aim });
  assert(s0.build.ghost.ok, `ghost refused at (${x}, ${z}): ${s0.build.ghost.message}`);
  const before = new Set(s0.build.pieces.map((p) => p.id));
  const okBefore = s0.build.stats.results.ok;
  if (page.__touch) await press(page, '[data-testid=build-place]');
  else {
    const p = await screenOf(page, aim?.x ?? x, aim?.z ?? z, y);
    await page.mouse.click(p.x, p.y);
  }
  const s1 = await waitSnap(page, (s) => s.build.stats.results.ok > okBefore || (s.build.refusal && Date.now() - s.build.refusal.at < 4000 && s.build.stats.results.refused > s0.build.stats.results.refused), 'server answer', 20_000);
  const added = s1.build.pieces.filter((p) => !before.has(p.id));
  assert(added.length === 1, `expected one new piece, got ${added.length}; refusal ${JSON.stringify(s1.build.refusal)}`);
  return added[0];
}

/** Zoom the camera out `steps` notches (the - key, or the on-screen Zoom out button on touch). */
export async function zoomOut(page, steps = 2) {
  for (let i = 0; i < steps; i++) {
    const z0 = (await snap(page)).view.zoom;
    if (page.__touch) await page.click('button[aria-label="Zoom out"]');
    else await page.keyboard.press('Minus');
    await waitSnap(page, (s) => s.view.zoom < z0 - 0.5, 'zoomed out', 10_000).catch(() => undefined);
  }
}
