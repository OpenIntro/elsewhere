#!/usr/bin/env node
/**
 * Re-record the three movement fixtures (Brief MF, cycle 07). The procedure is in ARCHITECTURE.md,
 * "Movement fixtures":
 *
 *   node scripts/rerecord-movement-fixtures.mjs --dry      # replay and print every changed row
 *   node scripts/rerecord-movement-fixtures.mjs --reason "why"   # only if --dry passed: rewrite
 *
 * Each fixture's test file carries a `re-record` hook (run here with `vitest -t re-record` and
 * MOVES_FIXTURE_REPORT set). The hook replays the fixture's moves twice: on the island as the previous
 * recording saw it (the static colliders appended since then — COLLIDERS beyond the fixture's
 * `colliderCount`, 424 when absent — switched off) and on the current tree. The first replay must
 * reproduce the stored recording exactly ("reproduced"); otherwise the change is not a pure collider
 * addition and this script cannot vouch for the diff.
 *
 * The rule (shared/test/fixtureDiff.ts): every changed row — inputs, old output, new output — must lie
 * within 1.5 m of a new collider (its start, end, the swept segment, the segment to its target, and its
 * probe point when that answer changed). Any row further away: exit 1 and nothing is written.
 *
 * Without --dry and only if the rule holds, the hooks rewrite each fixture that changed, storing
 * { previousSha256, recordedAt: <commit>, reason, changedRows } beside the new recording. Commit the
 * fixtures and paste the printed diff into the PR description.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULE_METRES = 1.5;
const FILES = ['shared/test/levelEquivalence.test.ts', 'server/test/upstairs.test.ts', 'server/test/standUp.test.ts'];
const REPORTS = ['moves-level0.json', 'moves-level0-room.json', 'unseated-moves.json'];

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const ri = args.indexOf('--reason');
const reason = ri >= 0 ? args[ri + 1] ?? '' : '';
const limitArg = args.indexOf('--limit');
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;
if (!dry && !reason) {
  console.error('A re-record needs --reason "<why the moves changed>" (or run with --dry first).');
  process.exit(2);
}

function hooks(env) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-fixtures-'));
  const res = spawnSync('npx', ['vitest', 'run', ...FILES, '-t', 're-record'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, MOVES_FIXTURE_REPORT: out }, encoding: 'utf8' });
  if (res.status !== 0) {
    process.stderr.write(res.stdout + res.stderr);
    throw new Error('the re-record hooks failed (see above)');
  }
  return REPORTS.map((f) => {
    const p = path.join(out, f);
    if (!fs.existsSync(p)) throw new Error(`no report from the ${f} hook`);
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  });
}

const f3 = (v) => (typeof v === 'number' ? v.toFixed(3) : String(v));
const pt = (p) => (p ? `(${f3(p.x)}, ${f3(p.z)})` : '(none)');

function print(reports) {
  let bad = 0;
  for (const r of reports) {
    const far = r.changedRows.filter((c) => !(c.distance <= RULE_METRES));
    bad += far.length + (r.reproduced ? 0 : 1);
    console.log(`\n== ${r.fixture}`);
    console.log(`   previous recording reproduced with the new colliders off: ${r.reproduced ? 'yes' : 'NO'}`);
    console.log(`   new colliders: ${r.newColliders.join(', ') || '(none)'}`);
    console.log(`   sha256 ${r.previousSha256} -> ${r.sha256}`);
    console.log(`   changed rows: ${r.changedRows.length} (stored rows ${r.changedRows.filter((c) => c.set === 'rows').length}, hashed moves ${r.changedRows.filter((c) => c.set === 'hash').length}); beyond ${RULE_METRES} m: ${far.length}`);
    for (const c of r.changedRows.slice(0, limit)) {
      const tag = c.distance <= RULE_METRES ? 'ok ' : 'FAR';
      console.log(`   ${tag} ${c.set}#${c.index}  from ${pt(c.oldMove.from)}${JSON.stringify(c.oldMove.from) === JSON.stringify(c.newMove.from) ? '' : ` [new ${pt(c.newMove.from)}]`} to ${pt(c.newMove.to)}  end ${pt(c.oldMove.end)} -> ${pt(c.newMove.end)}  ${c.distance.toFixed(3)} m from ${c.collider}`);
      console.log(`       old ${JSON.stringify(c.old)}`);
      console.log(`       new ${JSON.stringify(c.new)}`);
    }
    if (r.changedRows.length > limit) console.log(`   … ${r.changedRows.length - limit} more (raise --limit)`);
  }
  return bad;
}

const reports = hooks({});
const bad = print(reports);
if (bad) {
  console.error(`\nRULE BROKEN: ${bad} changed row(s) more than ${RULE_METRES} m from every new collider (or a previous recording not reproduced). Nothing written.`);
  process.exit(1);
}
console.log(`\nRule holds: every changed row is within ${RULE_METRES} m of a new collider.`);
if (dry) process.exit(0);

let commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: ROOT, encoding: 'utf8' }).trim()) commit += ' + working tree';
hooks({ MOVES_FIXTURE_WRITE: '1', MOVES_FIXTURE_COMMIT: commit, MOVES_FIXTURE_REASON: reason });
for (const r of reports) console.log(`${r.changedRows.length ? 'rewrote' : 'unchanged'}: ${r.fixture}`);
