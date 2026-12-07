/**
 * How the browser suites launch Chromium: the render profile, one browser process per client,
 * and the frame meter readings that go into each suite's result file.
 *
 *   const browser = await launchBrowser(chromium, { args: SWIFTSHADER_ARGS, shots: SHOTS, suite: 'build' });
 *   const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });   // as before
 *   ...
 *   await browser.close();
 *
 * Render profile (`E2E_GFX`):
 *   test (default)  every game page is opened with `?gfx=test` (client/src/game/gfxProfile.ts): no
 *                   shadow-map pass, no MSAA, no vignette, the canvas drawn at a 0.25 pixel ratio.
 *                   Viewport, CSS layout, input, picking and the scene content are unchanged.
 *   full            the pages exactly as a player gets them (the graphics setting alone decides).
 *   Unset, a suite whose screenshots go into docs/ (its own default when run standalone, or a
 *   *_SHOTS dir under docs/) runs `full`, so committed images keep full quality.
 *
 * Browser processes (`E2E_BROWSERS`):
 *   split (default) every `newContext()` gets its own Chromium. Headless Chromium rasterises WebGL
 *                   in SwiftShader on ONE thread per GPU process ("swsf-queue"), so two clients in
 *                   one browser render one after the other; in two browsers they render in parallel.
 *                   Contexts were already isolated (own storage, cookies, viewport, touch).
 *   shared          all contexts in one browser (the old way).
 *
 * Frame meter: every game page's snapshot().frame is read every FRAME_SAMPLE_MS and the result
 * file gets `gfx` and `frames: [{ client, viewport, samples, p50Ms, p95Ms, pixelRatio }]` (medians of
 * the samples). Pure helpers are unit tested in client/test/e2eGfx.test.ts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addResultExtra } from './report.mjs';

/** The launch flags most suites pass (WebGL through ANGLE on SwiftShader). */
export const SWIFTSHADER_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
export const FRAME_SAMPLE_MS = 15_000;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * 'test' or 'full'. `value` is $E2E_GFX; `shots` the suite's resolved screenshot directory (or null).
 * Unknown values throw (a typo must not silently measure the wrong thing).
 */
export function gfxMode(value, shots = null, root = ROOT) {
  const v = value === undefined || value === null ? '' : String(value).trim().toLowerCase();
  if (v === 'test' || v === 'full') return v;
  if (v !== '') throw new Error(`E2E_GFX=${value}: expected "test" or "full"`);
  if (shots) {
    const rel = path.relative(path.join(root, 'docs'), path.resolve(root, shots));
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return 'full';
  }
  return 'test';
}

/** 'split' or 'shared' from $E2E_BROWSERS. */
export function browsersMode(value) {
  const v = value === undefined || value === null ? '' : String(value).trim().toLowerCase();
  if (v === '' || v === 'split') return 'split';
  if (v === 'shared') return 'shared';
  throw new Error(`E2E_BROWSERS=${value}: expected "split" or "shared"`);
}

/** A game URL with the profile's query parameter (http(s) only; an explicit gfx= is kept). */
export function withGfx(url, mode) {
  if (mode !== 'test' || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return url;
  const u = new URL(url);
  if (u.searchParams.has('gfx')) return url;
  u.searchParams.set('gfx', 'test');
  return u.toString();
}

/** Median of the finite numbers in `xs` (null if none). */
export function median(xs) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** One client's frame summary from its samples ({ p50Ms, p95Ms, n, pixelRatio }). */
export function frameSummary(client, viewport, samples) {
  const ok = samples.filter((s) => s && s.n > 0);
  const r = (x) => (x == null ? null : Math.round(x));
  return { client, viewport, samples: ok.length, p50Ms: r(median(ok.map((s) => s.p50Ms))), p95Ms: r(median(ok.map((s) => s.p95Ms))), pixelRatio: ok.length ? ok[ok.length - 1].pixelRatio ?? null : null };
}

/**
 * Launch for a suite. Returns a small stand-in for a Playwright Browser: newContext(), contexts(),
 * close(). Pages from its contexts open game URLs with the profile's parameter.
 */
export async function launchBrowser(chromium, { args = [], shots = null, suite = 'e2e', env = process.env, launchOptions = {} } = {}) {
  const gfx = gfxMode(env.E2E_GFX, shots);
  const split = browsersMode(env.E2E_BROWSERS) === 'split';
  const launch = () => chromium.launch({ ...launchOptions, args });
  const browsers = [];
  const owned = new Map(); // context -> its own browser (split)
  const clients = [];
  let shared = null;
  console.log(`[${suite}] render profile ${gfx}${gfx === 'test' ? ' (?gfx=test; E2E_GFX=full for full quality)' : ''}; ${split ? 'one browser per client' : 'one shared browser'}`);

  const samplePage = (page, client) => {
    const samples = [];
    clients.push({ client, viewport: page.viewportSize(), samples });
    const take = async () => {
      try {
        const f = await page.evaluate(() => {
          const s = window.__ELSEWHERE__?.snapshot?.();
          return s?.frame ? { n: s.frame.window ?? s.frame.n, p50Ms: s.frame.p50Ms, p95Ms: s.frame.p95Ms, pixelRatio: s.gfx?.pixelRatio ?? null } : null;
        });
        if (f) samples.push(f);
      } catch {
        /* navigating, closed, or not a game page */
      }
    };
    const t = setInterval(take, FRAME_SAMPLE_MS);
    t.unref();
    page.on('close', () => clearInterval(t));
  };

  const wrapContext = (ctx) => {
    const newPage = ctx.newPage.bind(ctx);
    ctx.newPage = async (...a) => {
      const page = await newPage(...a);
      const goto = page.goto.bind(page);
      page.goto = (url, o) => goto(withGfx(url, gfx), o);
      samplePage(page, String.fromCharCode(65 + clients.length));
      return page;
    };
    return ctx;
  };

  const facade = {
    gfx,
    split,
    async newContext(options) {
      let b;
      if (split) {
        b = await launch();
        browsers.push(b);
      } else {
        if (!shared) browsers.push((shared = await launch()));
        b = shared;
      }
      const ctx = await b.newContext(options);
      if (split) {
        owned.set(ctx, b);
        const close = ctx.close.bind(ctx);
        ctx.close = async (...a) => {
          await close(...a).catch(() => undefined);
          owned.delete(ctx);
          await b.close().catch(() => undefined);
        };
      }
      return wrapContext(ctx);
    },
    contexts() {
      return browsers.flatMap((b) => b.contexts());
    },
    async close() {
      await Promise.all(browsers.map((b) => b.close().catch(() => undefined)));
    },
  };
  addResultExtra('gfx', () => ({ profile: gfx, browsers: split ? 'split' : 'shared' }));
  addResultExtra('frames', () => clients.map((c) => frameSummary(c.client, c.viewport, c.samples)));
  return facade;
}
