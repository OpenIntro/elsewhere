/**
 * Temp directories the scripts make for themselves (a suite's fresh DATA_DIR,
 * perf-baseline's data dir, a legacy copy, report folders), removed again when
 * the process ends: a normal exit, a failure, an uncaught error, or Ctrl-C /
 * SIGTERM / SIGHUP. Only SIGKILL can leave one behind.
 *
 *   const dir = process.env.X_DATA_DIR ?? tempDir('elsewhere-x-');
 *
 * A directory the caller supplied (an env var, an option) is never made here,
 * so it is never removed. `E2E_KEEP_DATA=1` keeps every temp dir and prints
 * where each one is, for looking into a failed run.
 *
 * Removal runs on the process 'exit' event, so a server restarted on the same
 * dir mid-suite keeps its data; servers are stopped before that (lib/server.mjs
 * kills its children first in its own exit hook, and suites stop theirs).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const KEEP_DATA = /^(1|true|yes|on)$/i.test(process.env.E2E_KEEP_DATA ?? '');

const owned = new Set();
const before = new Set();
let hooked = false;

/**
 * Run `fn` (synchronously) before the dirs are removed at exit, whatever the
 * order the exit hooks were added in: lib/server.mjs stops its servers here.
 */
export function beforeTempDirRemoval(fn) {
  before.add(fn);
}

function hook() {
  if (hooked) return;
  hooked = true;
  process.on('exit', removeTempDirs);
  // With a listener on a signal Node no longer exits on it by default. When no
  // one else handles the signal, exit as the default would (so 'exit' runs);
  // when someone does (lib/server.mjs, a suite), they exit, and 'exit' runs.
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.on(sig, function onSignal() {
      if (process.listeners(sig).every((l) => l === onSignal)) process.exit(code);
    });
  }
}

/** Make a fresh temp dir under the OS temp dir; it is removed when this process exits. */
export function tempDir(prefix = 'elsewhere-tmp-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  owned.add(dir);
  hook();
  return dir;
}

/** True if `dir` was made by tempDir() in this process (and so will be removed). */
export function isOwnedTempDir(dir) {
  return owned.has(dir);
}

/** Remove every dir tempDir() made (unless E2E_KEEP_DATA is set). Safe to call more than once. */
export function removeTempDirs() {
  for (const fn of before) {
    try {
      fn();
    } catch {
      /* best effort */
    }
  }
  for (const dir of owned) {
    if (KEEP_DATA) {
      console.log(`[tempdir] kept ${dir} (E2E_KEEP_DATA)`);
      continue;
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (err) {
      console.error(`[tempdir] could not remove ${dir}: ${err.message}`);
    }
  }
  owned.clear();
}
