#!/usr/bin/env node
/**
 * Brief DW: turn a world backup (GET /api/admin/backup → elsewhere-<date>.tar.gz) back into a data directory.
 *
 *   npm run restore-backup -- <file.tar.gz> <newDataDir>
 *   node scripts/restore-backup.mjs <file.tar.gz> <newDataDir>
 *
 * Refuses a target directory that exists and is not empty (it never overwrites a world). Creates
 * `<newDataDir>/pglite` from the backup (PGlite's own `loadDataDir`), opens it, counts the placed pieces to
 * prove it opens, and closes it. Then start a server on it with `DATA_DIR=<newDataDir>` (see docs/DEPLOY.md,
 * "Disk and backups", for the whole restore on Fly).
 *
 * Exit codes: 0 restored, 1 refused or failed (the message says why), 2 usage.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const [file, target] = process.argv.slice(2);
if (!file || !target || process.argv.length > 4) {
  console.error('usage: node scripts/restore-backup.mjs <file.tar.gz> <newDataDir>');
  process.exit(2);
}
const fail = (msg) => {
  console.error(`[restore] ${msg}`);
  process.exit(1);
};

const src = path.resolve(file);
const dir = path.resolve(target);
if (!existsSync(src) || !statSync(src).isFile()) fail(`no such backup file: ${src}`);
const bytes = readFileSync(src);
if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) fail(`${src} is not a gzip file (expected the elsewhere-<date>.tar.gz the backup route downloads)`);
let made = false;
if (existsSync(dir)) {
  if (!statSync(dir).isDirectory()) fail(`${dir} exists and is not a directory`);
  if (readdirSync(dir).length) fail(`${dir} is not empty: restore into a new, empty directory (nothing was changed)`);
} else made = true;

const pgliteDir = path.join(dir, 'pglite');
mkdirSync(pgliteDir, { recursive: true });
const t0 = Date.now();
let db;
try {
  db = await PGlite.create(pgliteDir, { loadDataDir: new Blob([bytes], { type: 'application/x-gzip' }) });
  const pieces = (await db.query('SELECT count(*)::int AS n FROM build_pieces')).rows[0].n;
  const profiles = (await db.query('SELECT count(*)::int AS n FROM profiles')).rows[0].n;
  const events = (await db.query('SELECT count(*)::int AS n FROM world_events')).rows[0].n;
  await db.close();
  db = null;
  console.log(`[restore] restored ${src} (${(bytes.length / 1048576).toFixed(1)} MB) into ${pgliteDir} in ${Date.now() - t0} ms`);
  console.log(`[restore] it opens: ${pieces} placed pieces, ${profiles} profiles, ${events} world events`);
  console.log(`[restore] start a server on it with DATA_DIR=${dir}`);
} catch (err) {
  await db?.close().catch(() => undefined);
  // Leave nothing half-made behind in a directory this script created or that was empty.
  if (made) rmSync(dir, { recursive: true, force: true });
  else rmSync(pgliteDir, { recursive: true, force: true });
  fail(`could not restore: ${err?.message ?? err}`);
}
