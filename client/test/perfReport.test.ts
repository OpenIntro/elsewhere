/** Brief PR: browser family, the reading built from the existing collectors, and the one-time prompt rule. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanPerfReading } from '@elsewhere/shared';
import { EMPTY_DIAGNOSTICS, type GfxDiagnostics } from '../src/game/gfxDiagnostics.js';
import {
  PERF_PROMPT_KEY,
  PERF_PROMPT_AUTOCLOSE_MS,
  PERF_PROMPT_GUARD_MS,
  PERF_PROMPT_PLAY_MS,
  PromptSession,
  answerPrompt,
  browserOf,
  claimPrompt,
  promptCloseMs,
  promptAsked,
  promptDue,
  promptPlayMs,
  readingFrom,
  readingRows,
  type PromptFacts,
  type PromptStorage,
  type ReadingInputs,
} from '../src/ui/perfReport.js';
import { slotTurn } from '../src/ui/promptSlot.js';
import { promptMaxWidth, promptTurn, type PromptTurnState } from '../src/ui/PerfPrompt.js';

describe('browserOf (real user-agent strings)', () => {
  const table: [string, string, ReturnType<typeof browserOf>][] = [
    ['Chrome Android (Pixel 7)', 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36', { browser: 'chrome', browserMajor: 131 }],
    ['Samsung Internet', 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36', { browser: 'samsung', browserMajor: 26 }],
    ['Firefox Android', 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0', { browser: 'firefox', browserMajor: 133 }],
    ['Firefox desktop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0', { browser: 'firefox', browserMajor: 132 }],
    ['Safari iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', { browser: 'safari', browserMajor: 18 }],
    ['Safari macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15', { browser: 'safari', browserMajor: 17 }],
    ['Chrome iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1', { browser: 'chrome', browserMajor: 131 }],
    ['Edge desktop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86', { browser: 'edge', browserMajor: 131 }],
    ['Edge Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0', { browser: 'edge', browserMajor: 131 }],
    ['Chrome desktop', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', { browser: 'chrome', browserMajor: 130 }],
    ['Headless Chromium (the suites)', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.6778.33 Safari/537.36', { browser: 'chrome', browserMajor: 131 }],
    ['Opera', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0', { browser: 'other', browserMajor: 0 }],
    ['empty', '', { browser: 'other', browserMajor: 0 }],
  ];
  for (const [name, ua, want] of table) it(name, () => expect(browserOf(ua)).toEqual(want));
});

const diag: GfxDiagnostics = { ...EMPTY_DIAGNOSTICS, tier: 'phone', tierReason: 'auto', deviceDpr: 2.625, dpr: 2, canvas: { width: 824, height: 1828 }, shadowMap: 512, antialias: false, webgl: 2, renderer: 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)', maxTexture: 4096 };
const inputs = (over: Partial<ReadingInputs> = {}): ReadingInputs => ({
  frame: { n: 300, fps: 57.43, p50Ms: 16.66, p95Ms: 24.12, calls: 142, triangles: 81234 },
  tier: { tier: 'phone', reason: 'auto' },
  diag,
  quality: 'medium',
  phone: true,
  ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  view: { w: 412, h: 915 },
  ...over,
});

describe('readingFrom', () => {
  it('reads the collectors into exactly the payload; the server accepts it unchanged', () => {
    const r = readingFrom(inputs(), false)!;
    expect(r).toEqual({
      v: 1, fps: 57.4, p50Ms: 16.7, p95Ms: 24.1, frames: 300, calls: 142, triangles: 81234, tier: 'phone', tierReason: 'auto', quality: 'medium',
      dpr: 2, deviceDpr: 2.63, canvasW: 824, canvasH: 1828, viewW: 410, viewH: 920, device: 'phone', browser: 'chrome', browserMajor: 131, webgl: 2, msaa: false, shadowMap: 512,
    });
    expect(cleanPerfReading(r)).toEqual(r);
  });

  it('the chip name only when asked for', () => {
    expect('gpu' in readingFrom(inputs(), false)!).toBe(false);
    expect(readingFrom(inputs(), true)!.gpu).toBe(diag.renderer);
    expect('gpu' in readingFrom(inputs({ diag: { ...diag, renderer: null } }), true)!).toBe(false);
  });

  it('is null until frames are measured and the world context is known', () => {
    expect(readingFrom(inputs({ frame: { n: 0, fps: 0, p50Ms: 0, p95Ms: 0, calls: 0, triangles: 0 } }), false)).toBeNull();
    expect(readingFrom(inputs({ diag: { ...diag, webgl: null } }), false)).toBeNull();
    expect(readingFrom(inputs({ diag: { ...diag, canvas: null } }), false)).toBeNull();
    expect(readingFrom(inputs({ tier: null, diag: { ...diag, tier: null } }), false)).toBeNull();
  });

  it('the preview lists every field sent, with its value', () => {
    const r = readingFrom(inputs(), true)!;
    const rows = readingRows(r);
    expect(rows.map((x) => x.key).sort()).toEqual(Object.keys(r).sort());
    for (const row of rows) expect(row.value).not.toBe('');
  });
});

describe('the prompt rule', () => {
  const due: PromptFacts = { phone: true, playedMs: PERF_PROMPT_PLAY_MS, needMs: PERF_PROMPT_PLAY_MS, frames: 300, asked: false, busy: false };
  it('after five minutes of play and a full meter window, on a phone, once', () => {
    expect(promptDue(due)).toBe(true);
    expect(promptDue({ ...due, playedMs: PERF_PROMPT_PLAY_MS - 1 })).toBe(false);
    expect(promptDue({ ...due, frames: 299 })).toBe(false);
    expect(promptDue({ ...due, asked: true })).toBe(false);
    expect(promptDue({ ...due, busy: true })).toBe(false);
  });
  it('never on desktop', () => {
    expect(promptDue({ ...due, phone: false, playedMs: 1e9 })).toBe(false);
  });
  it('the 5 minutes are shortened only under ?gfx=test with perfPromptMs', () => {
    expect(promptPlayMs('?perfPromptMs=20000', false)).toBe(PERF_PROMPT_PLAY_MS);
    expect(promptPlayMs('?gfx=test&perfPromptMs=20000', true)).toBe(20000);
    expect(promptPlayMs('?gfx=test&perfPromptMs=1', true)).toBe(1000);
    expect(promptPlayMs('?gfx=test&perfPromptMs=abc', true)).toBe(PERF_PROMPT_PLAY_MS);
    expect(promptPlayMs('?gfx=test', true)).toBe(PERF_PROMPT_PLAY_MS);
  });

  const mem = (): PromptStorage & { m: Map<string, string> } => {
    const m = new Map<string, string>();
    return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
  };
  it('an offer is written when shown; two offers at most (no third)', () => {
    const s = mem();
    expect(promptAsked(s)).toBe(false);
    expect(claimPrompt(s, 5)).toBe(true);
    expect(s.m.get(PERF_PROMPT_KEY)).toBe('offered:1:5');
    expect(promptAsked(s)).toBe(false);
    expect(claimPrompt(s, 6)).toBe(true);
    expect(s.m.get(PERF_PROMPT_KEY)).toBe('offered:2:6');
    expect(promptAsked(s)).toBe(true);
    expect(claimPrompt(s)).toBe(false);
  });
  it('an answer is final', () => {
    const s = mem();
    expect(claimPrompt(s, 5)).toBe(true);
    answerPrompt(s, 7);
    expect(s.m.get(PERF_PROMPT_KEY)).toBe('answered:7');
    expect(promptAsked(s)).toBe(true);
    expect(claimPrompt(s)).toBe(false);
  });
  it('an older or unknown value counts as answered: never', () => {
    const s = mem();
    s.m.set(PERF_PROMPT_KEY, 'shown:123');
    expect(promptAsked(s)).toBe(true);
    expect(claimPrompt(s)).toBe(false);
    s.m.set(PERF_PROMPT_KEY, 'x');
    expect(promptAsked(s)).toBe(true);
    expect(claimPrompt(s)).toBe(false);
  });
  it('storage that throws, or silently keeps nothing: never prompt', () => {
    const throwing: PromptStorage = {
      get: () => {
        throw new Error('SecurityError');
      },
      set: () => {
        throw new Error('QuotaExceeded');
      },
    };
    expect(promptAsked(throwing)).toBe(true);
    expect(claimPrompt(throwing)).toBe(false);
    // safeStorage over a blocked localStorage: reads null, writes vanish.
    const blackHole: PromptStorage = { get: () => null, set: () => undefined };
    expect(claimPrompt(blackHole)).toBe(false);
  });
});

describe('the prompt in a page (fake timers)', () => {
  const mem = (): PromptStorage & { m: Map<string, string> } => {
    const m = new Map<string, string>();
    return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 4, 12));
  });
  afterEach(() => vi.useRealTimers());

  it('closes by itself after 30 s unanswered', () => {
    const phases: string[] = [];
    const p = new PromptSession(mem(), undefined, (ph) => phases.push(ph));
    expect(p.show()).toBe(true);
    vi.advanceTimersByTime(PERF_PROMPT_AUTOCLOSE_MS - 1);
    expect(p.phase).toBe('shown');
    vi.advanceTimersByTime(1);
    expect(p.phase).toBe('expired');
    expect(phases).toEqual(['shown', 'expired']);
    // Not again in this page, and no press counts any more.
    expect(p.show()).toBe(false);
    p.pointerDown();
    expect(p.answer()).toBe(false);
  });

  it('unanswered: offered once more in a later visit, never a third time', () => {
    const s = mem();
    const visit = () => {
      const p = new PromptSession(s);
      const shown = p.show();
      vi.advanceTimersByTime(PERF_PROMPT_AUTOCLOSE_MS);
      return shown && p.phase === 'expired';
    };
    expect(visit()).toBe(true);
    expect(promptAsked(s)).toBe(false);
    expect(visit()).toBe(true);
    expect(promptAsked(s)).toBe(true);
    expect(visit()).toBe(false);
    expect(new PromptSession(s).show()).toBe(false);
  });

  it('an explicit answer (either button) is final, and stops the auto-close', () => {
    for (const keyboard of [false, true]) {
      const s = mem();
      const p = new PromptSession(s);
      expect(p.show()).toBe(true);
      vi.advanceTimersByTime(PERF_PROMPT_GUARD_MS + 10);
      if (!keyboard) p.pointerDown();
      expect(p.answer(keyboard)).toBe(true);
      expect(p.phase).toBe('answered');
      vi.advanceTimersByTime(PERF_PROMPT_AUTOCLOSE_MS * 2);
      expect(p.phase).toBe('answered');
      expect(s.m.get(PERF_PROMPT_KEY)).toMatch(/^answered:/);
      expect(promptAsked(s)).toBe(true);
      expect(new PromptSession(s).show()).toBe(false);
    }
  });

  it('presses in the first 600 ms after it appears are ignored', () => {
    const p = new PromptSession(mem());
    p.show();
    vi.advanceTimersByTime(PERF_PROMPT_GUARD_MS - 1);
    p.pointerDown();
    expect(p.answer()).toBe(false);
    expect(p.answer(true)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(p.answer(true)).toBe(true);
  });

  it('a touch that began before it appeared cannot press it, however late it lifts', () => {
    const p = new PromptSession(mem());
    p.pointerDown(); // the finger went down on the world first
    vi.advanceTimersByTime(5);
    p.show();
    vi.advanceTimersByTime(2000);
    expect(p.answer()).toBe(false);
    // Hidden and shown again (a panel closed): the guard starts again.
    p.appeared();
    vi.advanceTimersByTime(100);
    p.pointerDown();
    expect(p.answer()).toBe(false);
    vi.advanceTimersByTime(PERF_PROMPT_GUARD_MS);
    p.pointerDown();
    expect(p.answer()).toBe(true);
  });

  it('perfPromptCloseMs only under the test profile', () => {
    expect(promptCloseMs('?perfPromptCloseMs=5000', false)).toBe(PERF_PROMPT_AUTOCLOSE_MS);
    expect(promptCloseMs('?gfx=test&perfPromptCloseMs=5000', true)).toBe(5000);
    expect(promptCloseMs('?gfx=test', true)).toBe(PERF_PROMPT_AUTOCLOSE_MS);
  });
});

describe('promptMaxWidth (placement)', () => {
  it('landscape: ends well left of the screen centre; portrait: before the camera column', () => {
    for (const [w, h] of [[800, 360], [844, 390], [863, 360], [915, 412]]) {
      const mw = promptMaxWidth({ w, h }, 12, { left: w - 60, top: 60 }, 56);
      expect(12 + mw, `${w}x${h}`).toBeLessThanOrEqual(w / 2 - 60);
    }
    expect(promptMaxWidth({ w: 360, h: 800 }, 12, { left: 302, top: 116 }, 56)).toBe(282);
    expect(promptMaxWidth({ w: 393, h: 851 }, 12, { left: 335, top: 116 }, 56)).toBe(315);
  });
});

describe('promptTurn (Brief PL: one corner at a time)', () => {
  const clear: PromptTurnState = { slotTurn: true, invite: false, letter: false, playing: true, busy: false, peek: false, hintShowing: false };
  it('its turn when its slot is free and nothing else is in its corner', () => {
    expect(promptTurn(clear)).toBe(true);
  });
  it('waits while the first-visit hint (with the today card) shows, then shows once it is gone', () => {
    expect(promptTurn({ ...clear, hintShowing: true })).toBe(false);
    expect(promptTurn({ ...clear, hintShowing: false })).toBe(true);
  });
  it('the hint does not take the slot: with the hint gone the other waits still hold', () => {
    expect(promptTurn({ ...clear, slotTurn: false })).toBe(false);
    expect(promptTurn({ ...clear, invite: true })).toBe(false);
    expect(promptTurn({ ...clear, letter: true })).toBe(false);
    expect(promptTurn({ ...clear, playing: false })).toBe(false);
    expect(promptTurn({ ...clear, busy: true })).toBe(false);
    expect(promptTurn({ ...clear, peek: true })).toBe(false);
    expect(promptTurn({ ...clear, peek: true, hintShowing: true })).toBe(false);
  });
});

describe('promptSlot', () => {
  it('one prompt at a time, gathering > keepPlace > perfReading', () => {
    expect(slotTurn(['perfReading'], 'perfReading')).toBe(true);
    expect(slotTurn(['perfReading', 'keepPlace'], 'perfReading')).toBe(false);
    expect(slotTurn(['perfReading', 'keepPlace'], 'keepPlace')).toBe(true);
    expect(slotTurn(['gathering', 'keepPlace'], 'gathering')).toBe(true);
    expect(slotTurn([], 'perfReading')).toBe(false);
  });
});
