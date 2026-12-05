/**
 * The one production-server harness for the browser suites: spawn
 * `server/dist/index.js` on a port with a fresh (or given) DATA_DIR and a
 * random SESSION_SECRET, wait for /api/health, pipe its logs, stop / restart
 * it, and never leave it running behind us.
 *
 *   const server = await startServer({ port, env, dataDir, label, verbose });
 *   server.url / server.port / server.dataDir / server.proc
 *   await server.stop(); await server.start(); await server.restart();
 *
 * `createServer(opts)` gives the same handle without starting it.
 *
 * Stale ports: every server we start is recorded in a small pid file
 * (`<os tmpdir>/elsewhere-e2e-servers/<port>.json`, our pid + the server's).
 * If the port is busy when we start, and that file says the server was left
 * behind by a run that is no longer alive (killed uncleanly: SIGKILL, a closed
 * terminal, a container restart), that one server is stopped and we go on;
 * anything else on the port fails fast with a message saying what holds it.
 *
 * Data dirs: a dir this harness makes (no `dataDir` option, no DATA_DIR in
 * `env`) is removed when the process exits, after the servers are stopped,
 * on success, failure or Ctrl-C (see lib/tempdir.mjs). A dir the caller gave
 * is left alone, and `E2E_KEEP_DATA=1` keeps the made ones too.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeTempDirRemoval, tempDir } from './tempdir.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENTRY = path.join(ROOT, 'server/dist/index.js');
const PID_DIR = path.join(tmpdir(), 'elsewhere-e2e-servers');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every handle that may still own a child; killed when this process exits. */
const live = new Set();
let hooked = false;
function hookExit() {
  if (hooked) return;
  hooked = true;
  const killLive = () => {
    const pids = [...live].map((h) => h.proc?.pid).filter(Boolean);
    for (const h of live) h.kill('SIGKILL');
    // Wait (synchronously: this runs in the 'exit' hook) until they are gone,
    // so a data dir is not removed under a server that is still writing.
    const t0 = Date.now();
    const pause = new Int32Array(new SharedArrayBuffer(4));
    while (pids.some(alive) && Date.now() - t0 < 3000) Atomics.wait(pause, 0, 0, 50);
  };
  process.on('exit', killLive);
  beforeTempDirRemoval(killLive);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, async () => {
      const exits = [...live].map((h) => h.exit);
      for (const h of live) h.kill('SIGTERM');
      await Promise.race([Promise.all(exits), sleep(5000)]);
      process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGTERM' ? 143 : 129);
    });
  }
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function cmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ');
  } catch {
    return null;
  }
}

/** True if something accepts TCP connections on localhost:port. */
export function portTaken(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    const done = (v) => {
      sock.destroy();
      resolve(v);
    };
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
    sock.setTimeout(1500, () => done(false));
  });
}

const pidFile = (port) => path.join(PID_DIR, `${port}.json`);
function readPidFile(port) {
  try {
    return JSON.parse(readFileSync(pidFile(port), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Make sure `port` is free before spawning. Stops a server WE left behind
 * (recorded owner process gone, recorded server pid still running our entry);
 * otherwise throws a clear message.
 */
export async function ensurePortFree(port, label = 'e2e') {
  if (!(await portTaken(port))) return;
  const rec = readPidFile(port);
  const cmd = rec ? cmdline(rec.serverPid) : null;
  const ours = rec && cmd && cmd.includes('server/dist/index.js');
  if (ours && !alive(rec.ownerPid)) {
    console.log(`[${label}] port ${port}: stopping a stale server (pid ${rec.serverPid}) left behind by an earlier run (pid ${rec.ownerPid}, no longer running)`);
    try {
      process.kill(rec.serverPid, 'SIGTERM');
    } catch {
      /* already gone */
    }
    const t0 = Date.now();
    while (alive(rec.serverPid) && Date.now() - t0 < 10_000) await sleep(200);
    if (alive(rec.serverPid)) process.kill(rec.serverPid, 'SIGKILL');
    while (Date.now() - t0 < 15_000 && (await portTaken(port))) await sleep(200);
    if (!(await portTaken(port))) return;
  }
  const who = ours
    ? `a server started by another run that is still going (pid ${rec.ownerPid}, server pid ${rec.serverPid})`
    : 'another process (not a server this harness started)';
  throw new Error(`port ${port} is already in use by ${who}; stop it, or pick another port with this suite's *_PORT variable`);
}

/**
 * Cycle 08w (Brief WS): every suite's server runs with the weather off and the winter-lights period off
 * (WEATHER_ENABLED=0, FESTIVE_FORCE=off), so existing suites stay deterministic in December, unless the
 * caller's `env` sets that variable itself or the run has E2E_WEATHER=on (then the harness's own environment,
 * e.g. WEATHER_FORCE=snow:0.8 FESTIVE_FORCE=on, reaches every server unchanged).
 * @param {Record<string,string>} env the caller's env
 * @param {Record<string,string|undefined>} [outer] this process's environment
 */
export function weatherDefaults(env, outer = process.env) {
  const out = { ...env };
  // Cycle 10 (Brief TS, R12): a suite that names a season is immune to an outer phase force. The server reads
  // SEASON_PHASE_FORCE before SEASON_FORCE, so an outer `SEASON_PHASE_FORCE=deep_winter` would otherwise win over
  // the suite's own season (rain, snow, resync, build, festive-build). A suite that names neither still follows
  // the outer forces, so a forced-look run keeps its meaning. Before the E2E_WEATHER early return on purpose.
  if ('SEASON_FORCE' in out && !('SEASON_PHASE_FORCE' in out)) out.SEASON_PHASE_FORCE = '';
  if (outer.E2E_WEATHER === 'on') return out;
  if (!('WEATHER_ENABLED' in out)) out.WEATHER_ENABLED = '0';
  if (!('FESTIVE_FORCE' in out)) out.FESTIVE_FORCE = 'off';
  // Cycle 09 (Brief TW, R8): the land's look is pinned to summer unless the suite sets a phase or a season. A key
  // the suite sets, even to '' (e2e:weather, e2e:resync: "the date, no pin"), is its own choice, as for the two above.
  if (!('SEASON_PHASE_FORCE' in out) && !('SEASON_FORCE' in out)) out.SEASON_PHASE_FORCE = 'summer';
  return out;
}

/**
 * @param {{ port: number, env?: Record<string,string>, dataDir?: string, label?: string,
 *           verbose?: boolean, logPrefix?: string, healthTimeout?: number, tmpPrefix?: string }} opts
 */
export function createServer(opts) {
  const { port, label = 'e2e', verbose = false, healthTimeout = 30_000 } = opts;
  const env = weatherDefaults(opts.env ?? {});
  const dataDir = opts.dataDir ?? env.DATA_DIR ?? tempDir(opts.tmpPrefix ?? 'elsewhere-e2e-');
  const secret = env.SESSION_SECRET ?? randomBytes(32).toString('hex');
  const prefix = opts.logPrefix ?? '[server] ';
  const tail = [];
  const keep = (d) => {
    for (const line of String(d).split('\n')) if (line) tail.push(line);
    if (tail.length > 400) tail.splice(0, tail.length - 400);
  };

  const h = {
    port,
    url: `http://localhost:${port}`,
    dataDir,
    proc: null,
    exit: null,
    /** Last ~400 server log lines (stdout + stderr). */
    logs: () => tail.slice(),
    kill(sig) {
      if (h.proc && h.proc.exitCode === null && h.proc.signalCode === null) h.proc.kill(sig);
    },
    async start() {
      if (!existsSync(ENTRY) || !existsSync(path.join(ROOT, 'client/dist/index.html'))) throw new Error('production build missing: run `npm run build` first');
      await ensurePortFree(port, label);
      hookExit();
      h.proc = spawn(process.execPath, [ENTRY], {
        cwd: ROOT,
        env: { ...process.env, NODE_ENV: 'production', ...env, PORT: String(port), DATA_DIR: dataDir, SESSION_SECRET: secret },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      live.add(h);
      const proc = h.proc;
      h.exit = new Promise((r) => proc.once('exit', r));
      h.exit.then(() => {
        live.delete(h);
        const rec = readPidFile(port);
        if (rec && rec.serverPid === proc.pid) rmSync(pidFile(port), { force: true });
      });
      try {
        mkdirSync(PID_DIR, { recursive: true });
        writeFileSync(pidFile(port), JSON.stringify({ ownerPid: process.pid, serverPid: proc.pid, root: ROOT, at: new Date().toISOString() }));
      } catch {
        /* best effort */
      }
      proc.stdout.on('data', (d) => {
        keep(d);
        if (verbose) process.stdout.write(`${prefix}${d}`);
      });
      proc.stderr.on('data', (d) => {
        keep(d);
        process.stderr.write(`${prefix}${d}`);
      });
      const t0 = Date.now();
      while (Date.now() - t0 < healthTimeout) {
        if (proc.exitCode !== null) throw new Error(`server on ${port} exited with ${proc.exitCode}`);
        try {
          if ((await fetch(`${h.url}/api/health`)).ok) return h;
        } catch {
          /* not yet */
        }
        await sleep(200);
      }
      throw new Error(`server on ${port} did not become healthy`);
    },
    async stop() {
      const proc = h.proc;
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
      proc.kill('SIGTERM');
      const done = await Promise.race([h.exit.then(() => true), sleep(15_000).then(() => false)]);
      if (!done) {
        proc.kill('SIGKILL');
        await h.exit;
      }
    },
    async restart() {
      await h.stop();
      return h.start();
    },
  };
  return h;
}

/** Create and start; resolves with the running handle. */
export async function startServer(opts) {
  const h = createServer(opts);
  await h.start();
  return h;
}
