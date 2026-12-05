/**
 * The browser suites' temp data dirs (scripts/lib/tempdir.mjs, used by
 * scripts/lib/server.mjs and every suite that makes its own DATA_DIR) are
 * removed when the script ends — normally, on a failure, or on Ctrl-C — unless
 * E2E_KEEP_DATA is set; a dir the caller supplied is never touched.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPDIR = pathToFileURL(path.join(ROOT, 'scripts/lib/tempdir.mjs')).href;
const SERVER = pathToFileURL(path.join(ROOT, 'scripts/lib/server.mjs')).href;

const leftovers: string[] = [];
afterAll(() => {
  for (const d of leftovers) rmSync(d, { recursive: true, force: true });
});

/** Run an ES module snippet in a fresh node; it prints the dir it made on the first line. */
function run(code: string, env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, E2E_KEEP_DATA: '', ...env }, encoding: 'utf8' });
  const dir = res.stdout.split('\n')[0].trim();
  leftovers.push(dir);
  return { dir, status: res.status, out: res.stdout + res.stderr };
}

const make = `import { tempDir } from '${TEMPDIR}'; import { writeFileSync } from 'node:fs';
const d = tempDir('elsewhere-tdtest-'); writeFileSync(d + '/x', 'y'); console.log(d);`;

describe('scripts temp dirs', () => {
  it('are removed on a normal exit', () => {
    const r = run(make);
    expect(r.status).toBe(0);
    expect(r.dir).toContain('elsewhere-tdtest-');
    expect(existsSync(r.dir)).toBe(false);
  });

  it('are removed when the script fails (uncaught error, process.exit(1))', () => {
    const thrown = run(`${make} throw new Error('boom');`);
    expect(thrown.status).not.toBe(0);
    expect(existsSync(thrown.dir)).toBe(false);
    const exited = run(`${make} process.exit(1);`);
    expect(exited.status).toBe(1);
    expect(existsSync(exited.dir)).toBe(false);
  });

  it('are kept with E2E_KEEP_DATA=1', () => {
    const r = run(make, { E2E_KEEP_DATA: '1' });
    expect(r.status).toBe(0);
    expect(existsSync(r.dir)).toBe(true);
    expect(r.out).toContain('E2E_KEEP_DATA');
  });

  it('are removed on Ctrl-C (SIGINT), with and without another SIGINT handler', async () => {
    for (const extra of ['', `process.once('SIGINT', () => setTimeout(() => process.exit(130), 50));`]) {
      const child = spawn(process.execPath, ['--input-type=module', '-e', `${make} ${extra} setInterval(() => {}, 1000);`], { env: { ...process.env, E2E_KEEP_DATA: '' } });
      const dir = await new Promise<string>((resolve) => child.stdout.once('data', (d) => resolve(String(d).split('\n')[0].trim())));
      leftovers.push(dir);
      expect(existsSync(dir)).toBe(true);
      const code = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
      child.kill('SIGINT');
      expect(await code).toBe(130);
      expect(existsSync(dir)).toBe(false);
    }
  });

  it('lib/server.mjs removes a dir it made, but never one the caller gave', () => {
    const given = mkdtempSync(path.join(tmpdir(), 'elsewhere-tdgiven-'));
    leftovers.push(given);
    const r = run(`import { createServer } from '${SERVER}';
const made = createServer({ port: 1, tmpPrefix: 'elsewhere-tdtest-' });
createServer({ port: 2, dataDir: ${JSON.stringify(given)} });
createServer({ port: 3, env: { DATA_DIR: ${JSON.stringify(given)} } });
console.log(made.dataDir);`);
    expect(r.status).toBe(0);
    expect(r.dir).toContain('elsewhere-tdtest-');
    expect(existsSync(r.dir)).toBe(false);
    expect(existsSync(given)).toBe(true);
  });
});
