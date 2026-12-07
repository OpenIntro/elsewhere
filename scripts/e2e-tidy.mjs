#!/usr/bin/env node
/**
 * Cycle 09, Brief LO — cycle 08 leftovers on phones, end to end against the REAL production build:
 * label shields (client/src/game/WorldOverlay.tsx: the readings prompt hides the name labels under it) and a
 * second tap on a player card that has just opened (client/src/ui/ui.css `.sheet--player`; client/src/player/followUpClick.ts).
 *
 *   npm run build && npm run e2e:tidy
 *
 * Own production server (scripts/lib/server.mjs; port $TIDY_PORT or 2723, fresh temp DATA_DIR). Page A:
 * Pixel 7 emulation (touch), landscape 863x360, `?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=600000`
 * (the readings prompt after 20 s of play, left up), joined with a registered moderator account's session (one
 * server restart with MODERATOR_PROFILES, same data dir and session secret). Page B: desktop 1440x900 (mouse).
 * Both low graphics. A's page logs every pointer down / up (pointer id, time, `elementFromPoint` there, the
 * player card's animation state) and every click: where it arrived (window, capture, first listener) and
 * whether it got past the follow-up-click swallow (document, capture).
 *
 * Named checks (PASS/FAIL each; exit 0 only if all pass):
 *  1. 863x360 with the readings prompt showing and B standing where B's name label sits under it on A's
 *     screen (B's label rectangle, measured from the overlay, intersects the prompt's): no visible label
 *     rectangle intersects the prompt's rectangle; "No thanks" closes the prompt and B's label is back within 1 s
 *  2. A second tap on an opening card (portrait 393x851, A a registered moderator so A's card of B is tall, B
 *     1.3 m from A): finger 1 taps B (the card opens; its click is swallowed), finger 2 (another touch) taps the
 *     card's Wave 100 / 200 / 300 ms after finger 1 lifts, then twice with the page's animations slowed tenfold
 *     (CDP Animation.setPlaybackRate) so it meets the card mid-entry, and once at Wave's top edge mid-entry (the
 *     mechanism: down on the card's preview, up on the card, its click on the card's background: nothing). Each
 *     tap logged: pointer id, down / up times and elements, whether its click was swallowed, the card's
 *     animation state. The card's entry animation is ≤ 150 ms; a second finger's tap on Wave 200 ms after the
 *     card finished opening waves
 *  3. The finger that opened the card presses nothing on it: 6 finger taps on B at a point a card button covers
 *     once the card is open → the card opens every time, no click reaches a card button, A sends no card
 *     action (cycle 08 JB check 7 behaviour)
 *  4. Zero console errors on every page
 *
 * Env: TIDY_PORT, TIDY_CLIENT_DIST (or CLIENT_DIST: serve another client build; the static server refuses
 * paths containing `.claude/`), TIDY_SHOTS (screenshot dir, default none), TIDY_VERBOSE=1, E2E_RESULT.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { groundHeight } from '@elsewhere/shared';
import { assert, cameraSettled, hopToward, onCanvas, query, sleep, snap, waitSnap } from './lib/browser.mjs';
import { SWIFTSHADER_ARGS, launchBrowser } from './lib/gfx.mjs';
import { resultFile, shotsDir } from './lib/report.mjs';
import { ROOT, createServer } from './lib/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.TIDY_PORT ?? 2723);
const SHOTS = shotsDir(process.env.TIDY_SHOTS, null, ROOT);
const VERBOSE = !!process.env.TIDY_VERBOSE;
const DIST = process.env.TIDY_CLIENT_DIST ?? process.env.CLIENT_DIST;
const log = (...x) => console.log('[tidy]', ...x);
// One session secret for both server starts (the restart keeps sessions, as a real redeploy does).
const SECRET = randomBytes(32).toString('hex');
const serverOpts = (extra = {}, dataDir = undefined) => ({ port: PORT, label: 'tidy', verbose: VERBOSE, tmpPrefix: 'elsewhere-tidy-', logPrefix: '[tidy] server: ', ...(dataDir ? { dataDir } : {}), env: { SESSION_SECRET: SECRET, ...(DIST ? { CLIENT_DIST: path.resolve(DIST) } : {}), ...extra } });
let server = createServer(serverOpts());
const BASE = server.url;
const HEAD = 2.05; // WorldOverlay's label anchor above the feet (m)
const PHONE_QUERY = '?autojoin=1&gfx=test&perfPromptMs=20000&perfPromptCloseMs=600000';
const LANDSCAPE = { width: 863, height: 360 };

const pageErrors = [];
const out = resultFile('tidy', () => pageErrors);
const results = [];
let a = null;
let b = null;
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch((e) => log('screenshot failed', name, e.message));
}
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    out.add(name, true, detail ?? '');
    console.log(`[tidy] PASS ${name}${detail ? ` — ${detail}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (err) {
    results.push({ name, ok: false });
    out.add(name, false, String(err?.message ?? err));
    console.log(`[tidy] FAIL ${name} — ${String(err?.message ?? err)}`);
    const tag = name.split('.')[0];
    for (const [label, page] of [['A', a], ['B', b]]) if (page && !page.isClosed()) await shot(page, `fail-${tag}-${label}`);
  }
}

/**
 * A's tap log (installed before any page script, so these listeners run before the game's own). Each pointer
 * down / up: id, type, time, point, what `elementFromPoint` finds there, the card's animation state. Each
 * click: `arrived` (window, capture: the first listener of all) and `passed` (document, capture: after the
 * window-level follow-up swallow, which stops a swallowed click before it gets there).
 */
const TAP_LOG = `(() => {
  const log = (window.__tapLog = []);
  const name = (el) => {
    if (!el || !el.tagName) return null;
    const t = el.closest('[data-testid]');
    return el.tagName.toLowerCase() + (t ? '[' + t.getAttribute('data-testid') + ']' : '');
  };
  const card = () => {
    const el = document.querySelector('[data-testid=player-card]');
    if (!el) return 'none';
    const an = el.getAnimations ? el.getAnimations() : [];
    const run = an.filter((x) => x.playState === 'running');
    return run.length ? run.map((x) => (x.animationName || 'anim') + '@' + Math.round(x.currentTime) + 'ms').join(',') : 'settled';
  };
  const ptr = (kind) => (e) => log.push({ ev: kind, id: e.pointerId, type: e.pointerType, t: Math.round(performance.now()), x: Math.round(e.clientX), y: Math.round(e.clientY), at: name(document.elementFromPoint(e.clientX, e.clientY)), card: card() });
  addEventListener('pointerdown', ptr('down'), true);
  addEventListener('pointerup', ptr('up'), true);
  addEventListener('click', (e) => log.push({ ev: 'click', id: e.pointerId, t: Math.round(performance.now()), target: name(e.target), card: card() }), true);
  document.addEventListener('click', (e) => log.push({ ev: 'passed', id: e.pointerId, t: Math.round(performance.now()), target: name(e.target) }), true);
  // When the card appears (first frame it is in the DOM) and when its entry animation is over.
  new MutationObserver(() => {
    const el = document.querySelector('[data-testid=player-card]');
    if (el && !window.__cardAt) {
      window.__cardAt = performance.now();
      const an = el.getAnimations ? el.getAnimations() : [];
      Promise.all(an.map((x) => x.finished.catch(() => undefined))).then(() => { window.__cardSettledAt = performance.now(); });
    }
    if (!el) { window.__cardAt = 0; window.__cardSettledAt = 0; }
  }).observe(document, { childList: true, subtree: true });
})();`;

/** One finger tap through CDP (touch id `id`, held `hold` ms). */
async function fingerTap(page, x, y, id, hold = 90) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id }] });
    await sleep(hold);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

const tapLogSince = (page, t) => page.evaluate((t) => window.__tapLog.filter((e) => e.t >= t), t);
const pageNow = (page) => page.evaluate(() => performance.now());
const fmtLog = (rows, t0) => rows.map((r) => (r.ev === 'click' || r.ev === 'passed' ? `${r.ev}#${r.id}@${r.t - t0}→${r.target}${r.card ? ` card:${r.card}` : ''}` : `${r.ev}#${r.id}(${r.type})@${r.t - t0} (${r.x},${r.y}) on ${r.at} card:${r.card}`)).join(' | ');

/** Every message A's page sends (its type), to see a card button's action reach the server. */
const sent = [];
const CARD_ACTIONS = new Set(['emote', 'reaction', 'whisper', 'block', 'unblock', 'mute', 'unmute', 'report', 'mod', 'letter_send', 'letter_recipients', 'chat']);
function recordSent(page) {
  page.on('websocket', (ws) =>
    ws.on('framesent', (f) => {
      const buf = typeof f.payload === 'string' ? Buffer.from(f.payload) : f.payload;
      // Colyseus room data: [ROOM_DATA, msgpack fixstr type, ...]
      if (buf.length > 2 && buf[0] === 13 && (buf[1] & 0xe0) === 0xa0) sent.push({ at: Date.now(), type: buf.subarray(2, 2 + (buf[1] & 0x1f)).toString() });
    }),
  );
}

async function closeCard(page) {
  for (let i = 0; i < 4 && (await snap(page)).ui?.panel; i++) {
    await page.locator('[data-testid=sheet-close]').first().tap().catch(() => undefined);
    await sleep(300);
  }
  await waitSnap(page, (s) => !s.ui?.panel, 'card closed', 10_000);
  await sleep(500);
}

/** Screen points on a player (touch pick) on A's canvas, around its feet. */
async function playerPoints(page, sid, at) {
  const feet = await query(page, 'worldToScreen', at.x, at.z);
  assert(feet, 'no screen point for B');
  const pts = [];
  for (let dy = 0; dy <= 90; dy += 6) {
    for (let dx = -16; dx <= 16; dx += 8) {
      const x = feet.x + dx;
      const y = feet.y - dy;
      const pk = await query(page, 'pick', x, y, 'touch');
      if (pk?.kind === 'player' && pk.id === sid && (await onCanvas(page, x, y))) pts.push({ x, y });
    }
  }
  return pts;
}

let browser = null;
let sidA = null;
let sidB = null;
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  log(`data dir ${server.dataDir}; server ${BASE}${DIST ? `; client ${DIST}` : ''}`);
  await server.start();
  // A is a registered moderator (as cycle 08 JB check 7): the card A sees of B then has a Moderator row, tall
  // enough that a card button lands over B's body on a phone (check 3). Register, restart with MODERATOR_PROFILES.
  const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `tidy${Date.now().toString(36)}`, password: `pw-${randomBytes(6).toString('hex')}x9`, displayName: 'Rowan' }) });
  const regBody = await reg.json();
  assert(reg.status === 200 && regBody?.profile?.profileId && regBody.token, `register: ${reg.status} ${JSON.stringify(regBody)}`);
  const dataDir = server.dataDir;
  await server.stop();
  server = createServer(serverOpts({ MODERATOR_PROFILES: regBody.profile.profileId }, dataDir));
  await server.start();
  browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'tidy' });
  const LOW_GFX = `try { if (!localStorage.getItem('elsewhere.settings.v1')) localStorage.setItem('elsewhere.settings.v1', JSON.stringify({ state: { graphics: 'low' }, version: 1 })); } catch {}`;
  const ctxA = await browser.newContext({ ...devices['Pixel 7'], viewport: LANDSCAPE, screen: { width: LANDSCAPE.width, height: LANDSCAPE.height } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctxA.addInitScript(LOW_GFX);
  await ctxA.addInitScript(TAP_LOG);
  await ctxA.addInitScript(`try { localStorage.setItem('elsewhere.session.v1', ${JSON.stringify(regBody.token)}); } catch {}`);
  await ctxB.addInitScript(LOW_GFX);
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  a.__touch = true;
  b.__touch = false;
  watch(a, 'A(phone)');
  watch(b, 'B(desktop)');
  recordSent(a);
  await b.goto(`${BASE}/?autojoin=1&gfx=test`);
  await a.goto(`${BASE}/${PHONE_QUERY}`);
  const joined = (s) => s?.connection === 'connected' && s.local?.ready && s.navReady;
  await waitSnap(a, joined, 'A joined', 120_000);
  await waitSnap(b, joined, 'B joined', 120_000);
  sidA = (await snap(a)).sessionId;
  sidB = (await snap(b)).sessionId;

  await check('1. 863x360: the readings prompt hides the name label under it (B placed where its label meets the prompt); "No thanks" → the label is back within 1 s', async () => {
    await a.waitForSelector('[data-testid=perf-prompt]', { timeout: 180_000 });
    await cameraSettled(a);
    const prompt = await a.$eval('[data-testid=perf-prompt]', (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, r: r.right, b: r.bottom };
    });
    const me = (await snap(a)).local;
    // Where B's head must be on A's screen for B's label (its bottom at the head) to sit in the prompt's lower part.
    const goals = [];
    for (const fx of [0.85, 0.7, 0.55, 0.4]) for (const fy of [0.95, 0.8]) goals.push({ x: prompt.x + (prompt.r - prompt.x) * fx, y: prompt.y + (prompt.b - prompt.y) * fy });
    let spot = null;
    const tried = [];
    for (const goal of goals) {
      // Find the ground point whose head projection is the goal (a few corrections of the screen point).
      let sx = goal.x;
      let sy = goal.y + 50;
      let g = null;
      for (let k = 0; k < 8; k++) {
        g = await query(a, 'groundFromScreen', sx, sy);
        if (!g) break;
        const head = await query(a, 'worldToScreen', g.x, g.z, groundHeight(g.x, g.z) + HEAD);
        if (!head) {
          g = null;
          break;
        }
        const ex = goal.x - head.x;
        const ey = goal.y - head.y;
        if (Math.hypot(ex, ey) < 2) break;
        sx += ex;
        sy += ey;
      }
      const ok = g && (await query(a, 'isWalkable', g.x, g.z)) && !(await query(a, 'roofFromScreen', sx, sy));
      tried.push(`${Math.round(goal.x)},${Math.round(goal.y)}→${g ? `${g.x.toFixed(1)},${g.z.toFixed(1)}${ok ? '' : ' (not walkable)'}` : 'none'}`);
      if (ok) {
        spot = { x: g.x, z: g.z, goal };
        break;
      }
    }
    assert(spot, `no walkable ground under the prompt's lower part: ${tried.join('; ')}`);
    await hopToward(b, spot, 0.3, 240_000);
    await sleep(1500);
    // A has not moved (its camera too).
    const me2 = (await snap(a)).local;
    assert(Math.hypot(me2.x - me.x, me2.z - me.z) < 0.05, `A moved ${Math.hypot(me2.x - me.x, me2.z - me.z).toFixed(2)} m`);
    const look = () =>
      a.evaluate(
        ([sidB, prompt]) => {
          const meets = (r) => r.left < prompt.r && r.right > prompt.x && r.top < prompt.b && r.bottom > prompt.y;
          const labels = [...document.querySelectorAll('[data-testid=world-overlay] .ew-actor')].map((root) => {
            const label = root.querySelector('.ew-label');
            const r = label.getBoundingClientRect();
            const shown = !label.classList.contains('ew-off') && Number(getComputedStyle(root).opacity) > 0.02 && Number(getComputedStyle(label).opacity) > 0.02;
            return { actor: root.dataset.actor, shown, meets: meets(r), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], opacity: getComputedStyle(root).opacity, kind: label.dataset.kind };
          });
          return { labels, b: labels.find((l) => l.actor === sidB) ?? null, promptUp: !!document.querySelector('[data-testid=perf-prompt]') };
        },
        [sidB, prompt],
      );
    const under = await look();
    await shot(a, 'tidy-1-prompt-over-label');
    assert(under.promptUp, 'the prompt is gone');
    assert(under.b, `B has no overlay actor on A's screen: ${JSON.stringify(under.labels)}`);
    assert(under.b.meets, `B's label does not meet the prompt (placement): label ${JSON.stringify(under.b.rect)} vs prompt ${JSON.stringify(prompt)}`);
    const visibleOver = under.labels.filter((l) => l.shown && l.meets);
    assert(visibleOver.length === 0, `labels showing under the prompt: ${JSON.stringify(visibleOver)}`);
    // Close it ("No thanks", a real touch tap) and time the label's return in the page.
    await a.evaluate((sidB) => {
      window.__labelBack = null;
      const t0 = performance.now();
      const look = () => {
        const gone = !document.querySelector('[data-testid=perf-prompt]');
        if (gone && window.__promptGoneAt == null) window.__promptGoneAt = performance.now();
        const root = document.querySelector(`[data-testid=world-overlay] .ew-actor[data-actor="${sidB}"]`);
        const label = root?.querySelector('.ew-label');
        if (gone && label && !label.classList.contains('ew-off') && Number(getComputedStyle(root).opacity) > 0.02) {
          window.__labelBack = { at: performance.now(), opacity: getComputedStyle(root).opacity };
          return;
        }
        if (performance.now() - t0 < 5000) requestAnimationFrame(look);
      };
      window.__promptGoneAt = null;
      requestAnimationFrame(look);
    }, sidB);
    await a.locator('[data-testid=perf-prompt-no]').tap();
    await sleep(2500);
    const back = await a.evaluate(() => ({ gone: window.__promptGoneAt, back: window.__labelBack }));
    assert(back.gone != null, 'the prompt did not close on "No thanks"');
    assert(back.back, 'B\'s label did not come back within 5 s of the prompt closing');
    const ms = Math.round(back.back.at - back.gone);
    const after = await look();
    await shot(a, 'tidy-1-label-back');
    assert(ms <= 1000, `B's label came back ${ms} ms after the prompt closed`);
    assert(after.b?.shown, `B's label not showing after: ${JSON.stringify(after.b)}`);
    return `prompt ${Math.round(prompt.x)},${Math.round(prompt.y)}–${Math.round(prompt.r)},${Math.round(prompt.b)}; B at (${spot.x.toFixed(1)}, ${spot.z.toFixed(1)}), its label ${JSON.stringify(under.b.rect)} meets the prompt and is hidden (${under.labels.length} actor(s), none showing over it); label back ${ms} ms after the prompt closed (opacity ${back.back.opacity}, later ${after.b.opacity})`;
  });

  const waveSince = (t0) => sent.filter((m) => m.at >= t0 && m.type === 'emote').length;
  const actionsSince = (t0) => sent.filter((m) => m.at >= t0 && CARD_ACTIONS.has(m.type)).map((m) => m.type);
  const inside = (p, q) => p.x > q.x + 2 && p.x < q.r - 2 && p.y > q.y + 2 && p.y < q.b - 2;
  const PORTRAIT = { width: 393, height: 851 };

  /**
   * The card checks' stage (portrait 393x851, the size of QA's cycle 08 repro and JB check 7): B within the card's
   * reach (1.8 m) of A, standing where a button of A's (moderator) card of B covers a point on B once the card is
   * open. Returns that finger point, the card's buttons and its entry animation.
   */
  let stage = null;
  async function setStage() {
    await a.setViewportSize(PORTRAIT);
    await sleep(1200);
    const me = (await snap(a)).local;
    const tried = [];
    for (const [dx, dz] of [[1.3, 0], [0, 1.3], [-1.3, 0], [0, -1.3], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9]]) {
      await hopToward(b, { x: me.x + dx, z: me.z + dz }, 0.3, 240_000);
      await sleep(1000);
      await cameraSettled(a);
      const pb = (await snap(a)).players.find((p) => p.id === sidB);
      if (!pb || Math.hypot(pb.x - me.x, pb.z - me.z) > 1.75) {
        tried.push(`(${dx},${dz}): B ${pb ? Math.hypot(pb.x - me.x, pb.z - me.z).toFixed(2) : '?'} m`);
        continue;
      }
      const pts = await playerPoints(a, sidB, pb);
      if (!pts.length) {
        tried.push(`(${dx},${dz}): no point picks B`);
        continue;
      }
      // Open the card once (finger 1 on B) and measure its buttons and entry animation.
      await fingerTap(a, pts[0].x, pts[0].y, 1);
      await a.waitForSelector('[data-testid=pc-wave]', { timeout: 8000 });
      await a.waitForFunction(() => window.__cardSettledAt > 0, null, { timeout: 8000 });
      const card = await a.evaluate(() => {
        const el = document.querySelector('[data-testid=player-card]');
        const buttons = [...el.querySelectorAll('button')]
          .map((b) => {
            const q = b.getBoundingClientRect();
            return { id: b.getAttribute('data-testid') ?? b.getAttribute('aria-label') ?? b.textContent?.trim().slice(0, 24), x: q.left, y: q.top, r: q.right, b: q.bottom };
          })
          .filter((q) => q.r - q.x > 1 && q.b - q.y > 1);
        const cs = getComputedStyle(el);
        return { buttons, entryMs: Math.round(window.__cardSettledAt - window.__cardAt), animation: `${cs.animationName} ${cs.animationDuration}`, sheet: el.className, mod: !!el.querySelector('[data-testid=pc-mod]') };
      });
      await closeCard(a);
      // Dance together first (QA's case), then the other card buttons.
      const order = [...card.buttons].filter((q) => q.id !== 'sheet-close' && q.id !== 'sheet-handle').sort((p, q) => (/dance/i.test(p.id) ? 0 : 1) - (/dance/i.test(q.id) ? 0 : 1));
      let pick = null;
      for (const q of order) {
        const p = pts.find((p) => inside(p, q));
        if (p) {
          pick = { p, q };
          break;
        }
      }
      if (!pick) {
        tried.push(`(${dx},${dz}): no point on B under a card button`);
        continue;
      }
      const wave = card.buttons.find((q) => q.id === 'pc-wave');
      assert(wave, 'no Wave on the card');
      stage = { ...card, wave, pick, dist: Math.hypot(pb.x - me.x, pb.z - me.z) };
      log(`stage: B ${stage.dist.toFixed(2)} m from A; finger at (${Math.round(pick.p.x)}, ${Math.round(pick.p.y)}) under the card's "${pick.q.id}"; moderator row ${card.mod}; card ${card.sheet}, ${card.animation}, entry measured ${card.entryMs} ms`);
      return stage;
    }
    throw new Error(`no place for B where a card button covers B: ${tried.join('; ')}`);
  }

  await check('2. a second tap on an opening card (393x851): finger 2 taps Wave 100 / 200 / 300 ms after finger 1 lifts, and with the page\'s animations slowed tenfold while the card slides in, all logged; the card\'s entry animation ≤ 150 ms; 200 ms after the card finished opening a second finger\'s tap on Wave waves', async () => {
    const st = stage ?? (await setStage());
    const { pick, wave } = st;
    const waveAt = { x: (wave.x + wave.r) / 2, y: (wave.y + wave.b) / 2 };
    const rows = [];
    /**
     * Finger 1 taps B (the card opens); finger 2 (another touch) taps Wave `gapMs` after finger 1 lifts, or once
     * `waitFor` resolves. `slow`: every animation on A's page at a tenth of its speed (CDP Animation domain), so the
     * second tap meets the card mid-entry however slowly this machine draws frames.
     */
    const trial = async (label, gapMs, { waitFor = null, slow = false, at = waveAt } = {}) => {
      await sleep(1600); // the emote bucket and A's previous wave
      await cameraSettled(a);
      const t0 = Date.now();
      const p0 = await pageNow(a);
      // One CDP session for both fingers, so the gap is not stretched by session set-up.
      const cdp = await a.context().newCDPSession(a);
      const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
      try {
        if (slow) {
          await cdp.send('Animation.enable');
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
        }
        await touch('touchStart', [{ x: pick.p.x, y: pick.p.y, id: 1 }]);
        await sleep(90);
        await touch('touchEnd', []);
        if (waitFor) await waitFor();
        else await sleep(gapMs);
        await touch('touchStart', [{ x: at.x, y: at.y, id: 2 }]);
        await sleep(90);
        await touch('touchEnd', []);
        await sleep(1000);
      } finally {
        if (slow) await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 }).catch(() => undefined);
        await cdp.detach().catch(() => undefined);
      }
      const times = await a.evaluate(() => ({ cardAt: window.__cardAt, settledAt: window.__cardSettledAt }));
      const logRows = await tapLogSince(a, p0);
      const s = await snap(a);
      const downs = logRows.filter((r) => r.ev === 'down');
      const first = downs[0];
      const second = downs[1];
      const ups = (id) => logRows.find((r) => r.ev === 'up' && r.id === id);
      const clickOf = (id) => {
        const c = logRows.find((r) => r.ev === 'click' && r.id === id);
        if (!c) return 'none';
        return `${logRows.some((r) => r.ev === 'passed' && r.id === id) ? 'passed' : 'swallowed'} on ${c.target}`;
      };
      const firstUp = first ? ups(first.id) : null;
      rows.push({
        label,
        waved: waveSince(t0) > 0,
        acted: actionsSince(t0),
        panel: s.ui?.panel ?? null,
        first: first ? { id: first.id, click: clickOf(first.id) } : null,
        second: second
          ? { id: second.id, downAfterLiftMs: firstUp ? second.t - firstUp.t : null, downAfterCardMs: times.cardAt ? Math.round(second.t - times.cardAt) : null, downOn: second.at, upOn: ups(second.id)?.at ?? null, card: second.card, click: clickOf(second.id) }
          : null,
        log: fmtLog(logRows, firstUp ? firstUp.t : Math.round(p0)),
      });
      await closeCard(a);
    };
    for (const d of [100, 200, 300]) await trial(`${d} ms after finger 1 lifts`, d);
    for (const d of [0, 150]) await trial(`animations ×0.1, ${d} ms after finger 1 lifts`, d, { slow: true });
    // The mechanism, made visible: Wave's top edge while the card is still low (slowed), as a quick tap meets it.
    await trial('animations ×0.1, Wave\'s top edge, 0 ms after finger 1 lifts', 0, { slow: true, at: { x: waveAt.x, y: wave.y + 5 } });
    await trial('200 ms after the card finished opening', 0, {
      waitFor: async () => {
        await a.waitForFunction(() => window.__cardSettledAt > 0, null, { timeout: 8000, polling: 16 });
        const left = await a.evaluate(() => 200 - (performance.now() - window.__cardSettledAt));
        if (left > 0) await sleep(left);
      },
    });
    for (const r of rows) log(`  [2] ${r.label}: waved ${r.waved}, sent ${r.acted.join(',') || 'nothing'}, panel ${r.panel}; finger 1 ${JSON.stringify(r.first)}; finger 2 ${JSON.stringify(r.second)}\n        ${r.log}`);
    const settled = rows.at(-1);
    assert(rows.every((r) => !/^passed/.test(r.first?.click ?? '')), `finger 1's click got through: ${JSON.stringify(rows.map((r) => r.first))}`);
    const durMs = Number.parseFloat(st.animation.split(' ')[1]) * (/ms$/.test(st.animation) ? 1 : 1000);
    assert(durMs <= 150, `the card's entry animation is ${st.animation} (> 150 ms)`);
    assert(settled.waved && /^passed/.test(settled.second?.click ?? ''), `200 ms after the card finished opening a second finger's tap on Wave did not wave: ${JSON.stringify(settled)}`);
    const brief = (r) => `${r.label}: ${r.waved ? 'waved' : r.acted.length ? `sent ${r.acted.join(',')}` : 'nothing'} (pointer ${r.second?.id} down ${r.second?.downAfterLiftMs} ms after the lift / ${r.second?.downAfterCardMs} ms after the card appeared, down on ${r.second?.downOn}, up on ${r.second?.upOn}, card ${r.second?.card}, click ${r.second?.click})`;
    return `card ${st.animation} (entry measured ${st.entryMs} ms); ${rows.map(brief).join('; ')}`;
  });

  await check('3. the finger that opened the card presses nothing on it (a card button under the finger once open): the card opens every time, no click reaches a card button, no card action sent', async () => {
    const st = stage ?? (await setStage());
    const { pick } = st;
    const problems = [];
    let opened = 0;
    for (let i = 0; i < 6; i++) {
      await sleep(1200);
      const t0 = Date.now();
      const p0 = await pageNow(a);
      await fingerTap(a, pick.p.x, pick.p.y, 3, 120);
      await sleep(1000);
      const s = await snap(a);
      if (s.ui?.panel === 'profile') opened++;
      else problems.push(`tap ${i + 1}: panel ${s.ui?.panel}`);
      const rows = await tapLogSince(a, p0);
      const pressed = rows.filter((r) => r.ev === 'passed' && /player-card|sheet/.test(r.target ?? ''));
      if (pressed.length) problems.push(`tap ${i + 1}: its click reached ${pressed.map((r) => r.target).join(',')}`);
      const acted = actionsSince(t0);
      if (acted.length) problems.push(`tap ${i + 1}: A sent ${acted.join(',')}`);
      if (s.ui?.chatOpen) problems.push(`tap ${i + 1}: the chat opened`);
      if (VERBOSE) log(`  [3] tap ${i + 1}: ${fmtLog(rows, p0)}`);
      await closeCard(a);
    }
    assert(!problems.length, `${problems.join('; ')} (${opened}/6 opened)`);
    return `finger at (${Math.round(pick.p.x)}, ${Math.round(pick.p.y)}) under the card's "${pick.q.id}" (${Math.round(pick.q.x)},${Math.round(pick.q.y)}–${Math.round(pick.q.r)},${Math.round(pick.q.b)}) once open: ${opened}/6 opened, its click never reached a card button, no card action sent`;
  });

  await check('4. zero console errors on every page', async () => {
    assert(pageErrors.length === 0, `console / page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
    return `0 console errors (A phone, B desktop); A sent ${[...new Set(sent.map((m) => m.type))].join(',')}`;
  });
} catch (err) {
  console.error('[tidy] fatal', err);
  results.push({ name: 'fatal', ok: false });
  out.add('fatal', false, String(err?.message ?? err));
} finally {
  await browser?.close().catch(() => undefined);
  await server.stop().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok);
console.log(`[tidy] ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name.split('.')[0]).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
