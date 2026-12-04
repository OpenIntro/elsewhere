/**
 * Brief VR: the client build id the server serves (server/src/env.ts readBuildId → ENV.buildId → /api/health).
 * BUILD_ID beats client/dist/build-id.txt; invalid values are ignored; nothing valid → 'dev'.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readBuildId } from '../src/env.js';

const dirs: string[] = [];
function dist(contents?: string): string {
  const d = mkdtempSync(path.join(tmpdir(), 'elsewhere-buildid-'));
  dirs.push(d);
  if (contents !== undefined) writeFileSync(path.join(d, 'build-id.txt'), contents);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('readBuildId', () => {
  it('reads the trimmed build-id.txt written by vite build', () => {
    expect(readBuildId({}, dist('a1b2c3d4e5f6\n'))).toBe('a1b2c3d4e5f6');
  });

  it('BUILD_ID beats the file', () => {
    expect(readBuildId({ BUILD_ID: 'other' }, dist('a1b2c3d4e5f6'))).toBe('other');
    expect(readBuildId({ BUILD_ID: 'v1.2_rc-3' }, dist())).toBe('v1.2_rc-3');
  });

  it('a missing file (and no BUILD_ID) gives dev', () => {
    expect(readBuildId({}, dist())).toBe('dev');
    expect(readBuildId({}, path.join(tmpdir(), 'elsewhere-no-such-dist-dir'))).toBe('dev');
  });

  it('ignores invalid BUILD_ID values (falls back to the file, then dev)', () => {
    const file = dist('a1b2c3d4e5f6');
    for (const bad of ['', '../etc', 'has space', ' other', 'x'.repeat(41), 'a/b', 'é', '<script>']) {
      expect(readBuildId({ BUILD_ID: bad }, file)).toBe('a1b2c3d4e5f6');
      expect(readBuildId({ BUILD_ID: bad }, dist())).toBe('dev');
    }
    expect(readBuildId({ BUILD_ID: 'x'.repeat(40) }, file)).toBe('x'.repeat(40));
  });

  it('ignores an invalid file', () => {
    expect(readBuildId({}, dist(''))).toBe('dev');
    expect(readBuildId({}, dist('../../secret'))).toBe('dev');
    expect(readBuildId({}, dist('two words'))).toBe('dev');
    expect(readBuildId({}, dist('y'.repeat(200)))).toBe('dev');
  });

  it('logs the result once when asked', () => {
    const lines: string[] = [];
    readBuildId({ BUILD_ID: 'other' }, dist(), (m) => lines.push(m));
    expect(lines).toEqual(['[elsewhere] client build: other (BUILD_ID)']);
  });
});
