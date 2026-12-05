/** Brief VR: the server's client build id (ENV.buildId) — index.html parse, BUILD_ID override, missing dist. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseEntryChunk, readBuildId } from '../src/env.js';

const dirs: string[] = [];
function dist(html: string | null): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-buildid-'));
  dirs.push(d);
  if (html !== null) fs.writeFileSync(path.join(d, 'index.html'), html);
  return d;
}
afterAll(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

const VITE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script>window.__boot = 1;</script>
    <script type="module" crossorigin src="/assets/index-CEWyWu1y.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/store-Cxch9TNd.js">
    <link rel="stylesheet" crossorigin href="/assets/index-C8_HbmYC.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

describe('parseEntryChunk', () => {
  it('reads the entry chunk file name from a Vite index.html', () => {
    expect(parseEntryChunk(VITE_HTML)).toBe('index-CEWyWu1y.js');
  });
  it('accepts any attribute order and quote style', () => {
    expect(parseEntryChunk(`<script src='/assets/index-a_b-C.js' type='module'></script>`)).toBe('index-a_b-C.js');
  });
  it('ignores non-module scripts, other chunks, other directories and the dev entry', () => {
    expect(parseEntryChunk('<script src="/assets/index-abc.js"></script>')).toBeUndefined();
    expect(parseEntryChunk('<script type="module" src="/assets/store-abc.js"></script>')).toBeUndefined();
    expect(parseEntryChunk('<script type="module" src="/elsewhere/index-abc.js"></script>')).toBeUndefined();
    expect(parseEntryChunk('<script type="module" src="/src/main.tsx"></script>')).toBeUndefined();
    expect(parseEntryChunk('<script type="module" src="/assets/index-../../etc.js"></script>')).toBeUndefined();
    expect(parseEntryChunk('')).toBeUndefined();
  });
  it('the first module entry wins', () => {
    expect(parseEntryChunk('<script type="module" src="/assets/index-one.js"></script><script type="module" src="/assets/index-two.js"></script>')).toBe(
      'index-one.js',
    );
  });
});

describe('readBuildId', () => {
  it('reads client/dist/index.html', () => {
    expect(readBuildId({}, dist(VITE_HTML))).toBe('index-CEWyWu1y.js');
  });
  it('BUILD_ID overrides it', () => {
    expect(readBuildId({ BUILD_ID: 'other-build' }, dist(VITE_HTML))).toBe('other-build');
    expect(readBuildId({ BUILD_ID: ' other-build ' }, dist(null))).toBe('other-build');
  });
  it('an empty BUILD_ID is unset; a malformed one is ignored with a warning', () => {
    expect(readBuildId({ BUILD_ID: '' }, dist(VITE_HTML))).toBe('index-CEWyWu1y.js');
    const warnings: string[] = [];
    expect(readBuildId({ BUILD_ID: '<script>' }, dist(VITE_HTML), (m) => warnings.push(m))).toBe('index-CEWyWu1y.js');
    expect(readBuildId({ BUILD_ID: 'x'.repeat(129) }, dist(null), (m) => warnings.push(m))).toBeUndefined();
    expect(warnings).toHaveLength(2);
  });
  it('a missing dist (dev) or an index.html without an entry chunk → undefined', () => {
    expect(readBuildId({}, path.join(os.tmpdir(), 'elsewhere-no-such-dist-vr'))).toBeUndefined();
    expect(readBuildId({}, dist(null))).toBeUndefined();
    expect(readBuildId({}, dist('<html><body>not built</body></html>'))).toBeUndefined();
  });
  it('only ever a file name, never a path', () => {
    const id = readBuildId({}, dist(VITE_HTML))!;
    expect(id).not.toMatch(/[/\\]/);
  });
});
