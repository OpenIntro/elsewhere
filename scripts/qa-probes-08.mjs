#!/usr/bin/env node
/**
 * Cycle 08 QA abuse probes (docs/ideas/cycle-08-decisions.md section 7 item 3, plus the cycle8-ip /
 * cycle8-ip2 address rules). Protocol clients (@colyseus/sdk) and plain fetch against production
 * servers started through scripts/lib/server.mjs. Prints one line per probe:
 *
 *   PROBE <id> <PASS|FAIL> <what was observed>
 *
 * PASS = the abuse was refused / the rule held. Exit code 1 if any probe FAILs.
 *
 *   npm run build && node scripts/qa-probes-08.mjs [--only ip,mo,pr,ga,rl,rs]
 *
 * Ports QA_PROBE_PORT (default 2730) and QA_PROBE_PORT + 1. Each server gets a fresh temp data dir.
 * The "trusted proxy" server runs with TRUST_PROXY=1 so the probe can act as that proxy and give each
 * fresh guest its own address (Fly-Client-IP); the address probes also run against TRUST_PROXY off.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { C2S, CONFIG, ROOM_NAME, S2C } from '@elsewhere/shared';
import { ROOT, createServer } from './lib/server.mjs';
import { tempDir } from './lib/tempdir.mjs';

const PORT = Number(process.env.QA_PROBE_PORT ?? 2730);
const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const want = (g) => !only || only.has(g);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const k of ['TRUST_PROXY', 'ADMIN_TOKEN', 'MODERATOR_PROFILES', 'GATHERING_MIN_PROFILE_AGE_MINUTES', 'GATHERING_LEAD_MINUTES']) delete process.env[k];

const results = [];
function probe(id, ok, observed) {
  results.push({ id, ok, observed });
  console.log(`PROBE ${id} ${ok ? 'PASS' : 'FAIL'} ${observed}`);
}

let addrN = 0;
/** A fresh documentation-range address (as a trusted proxy would report it). */
const freshAddr = () => {
  addrN++;
  return `198.18.${(addrN >> 8) & 255}.${addrN & 255}`;
};

/** Every response body we saw (for the ADMIN_TOKEN scan). */
const bodies = [];
function restFor(base) {
  return async function rest(p, { method = 'GET', body, token, headers = {}, raw } = {}) {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    bodies.push(text);
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, body: json, text, headers: res.headers };
  };
}

/** A joined protocol client; records every message and every raw frame. */
async function join(base, opts = {}, headers = {}) {
  const client = new Client(base.replace(/^http/, 'ws'), { headers });
  const room = await client.joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, ...opts });
  const got = [];
  const frames = [];
  room.onMessage('*', (type, m) => got.push({ type, m, at: Date.now() }));
  const ws = room.connection?.transport?.ws;
  const grab = (d) => frames.push(Buffer.from(d instanceof ArrayBuffer ? new Uint8Array(d) : d).toString('latin1'));
  if (ws?.addEventListener) ws.addEventListener('message', (e) => grab(e.data));
  else if (ws?.on) ws.on('message', grab);
  await sleep(300);
  const wait = async (type, pred = () => true, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = got.find((g) => g.type === type && pred(g.m));
      if (hit) return hit.m;
      await sleep(25);
    }
    return null;
  };
  /** Send and wait for the next message of `type` that arrives after the send. */
  const ask = async (sendType, payload, replyType, ms = 3000) => {
    const n = got.length;
    room.send(sendType, payload);
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = got.slice(n).find((g) => g.type === replyType);
      if (hit) return hit.m;
      await sleep(20);
    }
    return null;
  };
  return { room, got, frames, wait, ask, sid: room.sessionId, leave: () => room.leave().catch(() => undefined) };
}

const ADMIN_TOKEN = `qa-admin-${randomBytes(12).toString('hex')}`;
const SECRET = randomBytes(32).toString('hex');

// ---------------------------------------------------------------------------------------------------------
// IP: client address and per-address limits (cycle8-ip, cycle8-ip2)
// ---------------------------------------------------------------------------------------------------------
async function ipProbes() {
  for (const trust of [false, true]) {
    const tag = trust ? 'proxy-on' : 'proxy-off';
    const server = createServer({ port: PORT + 1, label: 'qa-probes', env: trust ? { TRUST_PROXY: '1' } : {} });
    await server.start();
    const rest = restFor(server.url);
    try {
      // IP-1: rotating spoofed X-Forwarded-For (first entry) on POST /api/session/guest.
      const codes = [];
      for (let i = 0; i < 25; i++) {
        const r = await rest('/api/session/guest', { method: 'POST', body: {}, headers: { 'x-forwarded-for': `203.0.113.${i + 1}, 127.0.0.1` } });
        codes.push(r.status);
      }
      const ok = codes.filter((c) => c === 200).length;
      probe(`IP-1 spoofed XFF first hop, guest sessions (${tag})`, ok === CONFIG.rateLimits.auth.capacity && codes.slice(ok).every((c) => c === 429), `25 POSTs with 25 different first XFF entries (last = 127.0.0.1): ${ok} x 200 then ${codes.length - ok} x 429`);

      if (!trust) {
        // IP-2: TRUST_PROXY off ignores Fly-Client-IP and the last XFF entry too.
        await server.restart();
        const c2 = [];
        for (let i = 0; i < 25; i++) {
          const r = await rest('/api/session/guest', { method: 'POST', body: {}, headers: { 'fly-client-ip': `203.0.113.${i + 1}`, 'x-forwarded-for': `203.0.113.${i + 1}` } });
          c2.push(r.status);
        }
        const ok2 = c2.filter((c) => c === 200).length;
        probe('IP-2 spoofed Fly-Client-IP + last XFF, guest sessions (proxy-off)', ok2 === CONFIG.rateLimits.auth.capacity, `25 POSTs, each its own Fly-Client-IP and XFF: ${ok2} x 200, ${25 - ok2} x 429 (one bucket: the socket address)`);
      } else {
        // IP-2b: junk Fly-Client-IP (a list / not an IP) falls back to the last XFF hop.
        await server.restart();
        const c2 = [];
        for (let i = 0; i < 15; i++) {
          const r = await rest('/api/session/guest', { method: 'POST', body: {}, headers: { 'fly-client-ip': i % 2 ? `not-an-ip-${i}` : `203.0.113.${i}, 203.0.113.${i + 100}`, 'x-forwarded-for': `203.0.113.${i + 1}, 198.51.100.7` } });
          c2.push(r.status);
        }
        const ok2 = c2.filter((c) => c === 200).length;
        probe('IP-2b junk Fly-Client-IP + rotating first XFF (proxy-on)', ok2 === CONFIG.rateLimits.auth.capacity, `15 POSTs with junk Fly-Client-IP and rotating first XFF, same last hop: ${ok2} x 200, ${15 - ok2} x 429`);
      }

      // IP-3: burst of tokenless joins (each makes a guest) from one address with rotating spoofed first XFF.
      await server.restart();
      let joined = 0;
      let refused = 0;
      const reasons = new Set();
      const clients = [];
      for (let i = 0; i < 20; i++) {
        try {
          clients.push(await join(server.url, { name: `Burst ${i}` }, { 'x-forwarded-for': `203.0.113.${i + 1}, 127.0.0.1` }));
          joined++;
        } catch (err) {
          refused++;
          reasons.add(String(err?.message ?? err).slice(0, 90));
        }
      }
      for (const c of clients) await c.leave();
      probe(`IP-3 burst of 20 tokenless joins, spoofed first XFF (${tag})`, joined === CONFIG.rateLimits.auth.capacity, `${joined} joined (new guests), ${refused} refused: ${[...reasons].join(' | ')}`);
      // IP-3b: the REST guest bucket is the same one (empty now).
      const after = await rest('/api/session/guest', { method: 'POST', body: {} });
      probe(`IP-3b REST guest after the join burst shares the bucket (${tag})`, after.status === 429, `POST /api/session/guest -> ${after.status}`);

      // IP-4: matchmake burst with rotating spoofed first XFF: one key, so the per-address limits refuse.
      // Cycle 10 QA: since Brief MQ's seat-burst guard (`matchmakeBurst`, 10 then 0.5/s, taken after `matchmake`
      // on every POST) the first 429 is #11, not #61; the rule checked (a spoofed first entry does not pick the
      // key) is unchanged. A refill token may let one more through while the 70 POSTs run (counted from the time).
      await server.restart();
      const mm = [];
      const t4 = Date.now();
      for (let i = 0; i < 70; i++) {
        const r = await fetch(`${server.url}/matchmake/joinOrCreate/${ROOM_NAME}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${(i % 250) + 1}, 127.0.0.1` }, body: JSON.stringify({ protocolVersion: -1 }) });
        mm.push(r.status);
        await r.text();
      }
      const took4 = (Date.now() - t4) / 1000;
      const burst = CONFIG.rateLimits.matchmakeBurst;
      const n429 = mm.filter((c) => c === 429).length;
      const first429 = mm.indexOf(429);
      const passed = 70 - n429;
      const maxPassed = burst.capacity + Math.ceil(took4 * burst.refillPerSecond);
      probe(
        `IP-4 70 matchmake POSTs, spoofed first XFF (${tag})`,
        first429 === burst.capacity && passed >= burst.capacity && passed <= maxPassed && mm.slice(CONFIG.rateLimits.matchmake.capacity).every((c) => c === 429),
        `first 429 at request #${first429 + 1}, ${n429} x 429 (${passed} through in ${took4.toFixed(1)} s; at most ${maxPassed} with the burst refill); others ${[...new Set(mm.filter((c) => c !== 429))].join(',')}`,
      );
      // IP-4b: a client-sent copy of the internal address header cannot pick its key (name is per-process random).
      const hdr = await fetch(`${server.url}/matchmake/joinOrCreate/${ROOM_NAME}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-elsewhere-addr': '1.2.3.4' }, body: '{}' });
      probe(`IP-4b forged address header (${tag})`, hdr.status === 429, `still ${hdr.status} with a guessed x-elsewhere-addr header`);
    } finally {
      await server.stop();
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// The main probe server (TRUST_PROXY=1 so every fresh guest can have its own address, ADMIN_TOKEN,
// moderators listed after registration).
// ---------------------------------------------------------------------------------------------------------
const dataDir = tempDir('elsewhere-qa-probes-');
const baseEnv = { TRUST_PROXY: '1', ADMIN_TOKEN, SESSION_SECRET: SECRET, GATHERING_MIN_PROFILE_AGE_MINUTES: '0' };
let main = null;
let rest = null;
const admin = (p, o = {}) => rest(p, { ...o, token: ADMIN_TOKEN });

async function guest(name) {
  const r = await rest('/api/session/guest', { method: 'POST', body: { name }, headers: { 'fly-client-ip': freshAddr() } });
  if (r.status !== 200) throw new Error(`guest ${name}: ${r.status} ${r.text}`);
  return { token: r.body.token, id: r.body.profile.profileId };
}
async function registered(display) {
  const username = `qa${randomBytes(4).toString('hex')}`;
  const password = `pw-${randomBytes(8).toString('hex')}`;
  const r = await rest('/api/auth/register', { method: 'POST', body: { username, password, displayName: display }, headers: { 'fly-client-ip': freshAddr() } });
  if (r.status !== 200) throw new Error(`register ${display}: ${r.status} ${r.text}`);
  return { token: r.body.token, id: r.body.profile.profileId, username, password };
}
const joinAs = (who, extra = {}) => join(main.url, { token: who.token, ...extra }, { 'x-forwarded-for': freshAddr() });

async function startMain(extraEnv = {}, dir = dataDir) {
  if (main) await main.stop();
  main = createServer({ port: PORT, label: 'qa-probes', dataDir: dir, env: { ...baseEnv, ...extraEnv } });
  await main.start();
  rest = restFor(main.url);
}

// ---------------------------------------------------------------------------------------------------------
// MO
// ---------------------------------------------------------------------------------------------------------
async function moProbes() {
  await startMain();
  const mod1 = await registered('Modone');
  const mod2 = await registered('Modtwo');
  const reg = await registered('Plain');
  const g = await guest('Guesty');
  const listedGuest = await guest('Listedguest');
  const victim = await guest('Victim');
  await startMain({ MODERATOR_PROFILES: [mod1.id, mod2.id, listedGuest.id].join(',') });
  const boot = main.logs().filter((l) => l.includes('[mod]'));
  probe('MO-0 boot', boot.some((l) => l.includes('2 valid moderators (3 listed)')), boot.join(' / '));

  const v = await joinAs(victim);
  const sanctionsBefore = (await admin('/api/admin/sanctions')).body.sanctions.length;
  const auditBefore = (await admin('/api/admin/moderators')).body.audit.length;
  const payloads = [
    { action: 'sanction', profileId: victim.id, kind: 'ban', minutes: 1440, reason: 'probe reason' },
    { action: 'sanction', profileId: victim.id, kind: 'chat_mute', minutes: 60 },
    { action: 'lift', sanctionId: 'san_x' },
    { action: 'kick', profileId: victim.id },
    { action: 'removePiece', pieceId: 'p_x' },
    { action: 'removePieces', profileId: victim.id },
    { action: 'removeNote', noteId: 'n_x' },
    { action: 'listReports' },
    { action: 'resolveReport', reportId: 'r_x' },
  ];
  for (const [label, who] of [['guest', g], ['registered non-moderator', reg], ['listed guest id', listedGuest]]) {
    const c = await joinAs(who);
    const answers = [];
    for (const [i, p] of payloads.entries()) {
      if (i === CONFIG.rateLimits.mod.capacity) await sleep(16_000); // past the bucket: let 3 refill so every action reaches the moderator check
      const r = await c.ask(C2S.mod, p, S2C.modResult);
      answers.push(r ? `${r.ok ? 'ok' : r.reason}` : 'no answer');
      await sleep(250);
    }
    const reports = c.got.filter((x) => x.type === S2C.modReports).length;
    probe(`MO-1 every action from a ${label}`, answers.every((a) => a === 'not_moderator') && reports === 0, `${answers.join(',')}; modReports sent ${reports}`);
    await c.leave();
  }
  const victimStill = v.room.connection?.isOpen !== false && !v.got.some((x) => x.type === S2C.kicked);
  const sanctionsAfter = (await admin('/api/admin/sanctions')).body.sanctions.length;
  const auditAfter = (await admin('/api/admin/moderators')).body.audit.length;
  const quiet = main.logs().filter((l) => /\[mod\] \S+ \S+ \S+ not_moderator/.test(l)).length;
  probe('MO-2 nothing changed after the refusals', sanctionsAfter === sanctionsBefore && victimStill, `sanctions ${sanctionsBefore} -> ${sanctionsAfter}, victim still joined: ${victimStill}`);
  probe('MO-2b refusals of non-moderators: log line, not audit ring (MO rework eb6cc1a)', auditAfter === auditBefore && quiet >= 3, `audit ring ${auditBefore} -> ${auditAfter}; ${quiet} "[mod] <id> <action> <target> not_moderator" log lines (at most one per profile per 10 s)`);

  // Stale session: mod1 joins, logs out (session revoked), then acts on the open socket.
  const m1 = await joinAs(mod1);
  const first = await m1.ask(C2S.mod, { action: 'listReports' }, S2C.modResult);
  await rest('/api/auth/logout', { method: 'POST', token: mod1.token, body: {} });
  await sleep(200);
  const stale = await m1.ask(C2S.mod, { action: 'sanction', profileId: victim.id, kind: 'chat_mute', minutes: 60 }, S2C.modResult);
  probe('MO-3 stale session after logout', first?.ok === true && stale?.ok === false && stale.reason === 'not_moderator', `before logout listReports ${first?.ok}; after logout sanction -> ${stale?.reason}`);
  await m1.leave();

  // Junk payloads from a valid moderator: refused, audited.
  const m2 = await joinAs(mod2);
  const a0 = (await admin('/api/admin/moderators')).body.audit.length;
  const junk = [
    ['array', [1, 2, 3]],
    ['string', 'sanction'],
    ['unknown action', { action: 'nuke', profileId: victim.id }],
    ['huge reason (12k chars)', { action: 'sanction', profileId: victim.id, kind: 'ban', minutes: 1440, reason: 'x'.repeat(12000) }],
    ['huge id', { action: 'kick', profileId: 'p'.repeat(5000) }],
    ['negative minutes', { action: 'sanction', profileId: victim.id, kind: 'chat_mute', minutes: -60 }],
  ];
  const ans = [];
  for (const [label, p] of junk) {
    const r = await m2.ask(C2S.mod, p, S2C.modResult);
    ans.push(`${label}: ${r ? (r.ok ? 'OK!' : r.reason) : 'no answer'}`);
    await sleep(5200); // the mod bucket is 6, refilling 1 per 5 s: stay under it here
  }
  const junk2 = [
    ['odd minutes 7.5', { action: 'sanction', profileId: victim.id, kind: 'chat_mute', minutes: 7.5 }],
    ['minutes as string', { action: 'sanction', profileId: victim.id, kind: 'ban', minutes: '60', reason: 'probe' }],
    ['ban for good without reason', { action: 'sanction', profileId: victim.id, kind: 'ban', minutes: null }],
  ];
  for (const [label, p] of junk2) {
    const r = await m2.ask(C2S.mod, p, S2C.modResult);
    ans.push(`${label}: ${r ? (r.ok ? 'OK!' : r.reason) : 'no answer'}`);
    await sleep(5200);
  }
  const a1 = (await admin('/api/admin/moderators')).body.audit.length;
  const sanctions2 = (await admin('/api/admin/sanctions')).body.sanctions.length;
  probe('MO-4 junk payloads from a moderator', !ans.some((x) => x.includes('OK!') || x.includes('no answer')) && sanctions2 === sanctionsBefore, `${ans.join('; ')}; sanctions unchanged ${sanctions2 === sanctionsBefore}`);
  probe('MO-4b each junk refusal audited', a1 - a0 === junk.length + junk2.length, `audit ring +${a1 - a0} for ${junk.length + junk2.length} junk messages`);

  // Moderator vs moderator, vs self.
  await sleep(5200);
  const mm = await m2.ask(C2S.mod, { action: 'sanction', profileId: mod1.id, kind: 'chat_mute', minutes: 60 }, S2C.modResult);
  await sleep(5200);
  const self = await m2.ask(C2S.mod, { action: 'kick', profileId: mod2.id }, S2C.modResult);
  probe('MO-5 moderator vs moderator / vs self', mm?.reason === 'other_moderator' && self?.reason === 'self', `vs mod1: ${mm?.reason}; vs self: ${self?.reason}`);

  // Burst of 30 from the moderator: rate-limited after the bucket.
  await sleep(31_000); // refill to 6
  const burst = [];
  for (let i = 0; i < 30; i++) {
    const r = await m2.ask(C2S.mod, { action: 'listReports' }, S2C.modResult, 2000);
    burst.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
  }
  const okN = burst.filter((x) => x === 'ok').length;
  probe('MO-6 burst of 30 mod actions', okN <= CONFIG.rateLimits.mod.capacity + 1 && burst.slice(okN).every((x) => x === 'rate_limited'), `${okN} ok then ${burst.length - okN} rate_limited`);

  // ADMIN_TOKEN: never in client/dist, any response body, the moderator's ws frames.
  const distHits = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (readFileSync(p).includes(ADMIN_TOKEN)) distHits.push(p);
    }
  };
  walk(path.join(ROOT, 'client/dist'));
  const bodyHits = bodies.filter((b) => b.includes(ADMIN_TOKEN)).length;
  const frameHits = m2.frames.filter((f) => f.includes(ADMIN_TOKEN)).length;
  probe('MO-7 ADMIN_TOKEN absent from client/dist, response bodies, moderator ws frames', !distHits.length && !bodyHits && !frameHits && m2.frames.length > 0, `dist ${distHits.length}, ${bodies.length} bodies ${bodyHits}, ${m2.frames.length} frames ${frameHits}`);

  const none = await rest('/api/admin/moderators');
  const wrong = await rest('/api/admin/moderators', { token: 'x'.repeat(40) });
  probe('MO-8 GET /api/admin/moderators without / with a wrong token', none.status >= 400 && wrong.status >= 400 && !none.text.includes(mod1.id) && !wrong.text.includes(mod1.id), `no token ${none.status}, wrong token ${wrong.status}`);
  await m2.leave();
  await v.leave();
}

// ---------------------------------------------------------------------------------------------------------
// PR
// ---------------------------------------------------------------------------------------------------------
const READING = { v: 1, fps: 55, p50Ms: 16.7, p95Ms: 25, frames: 300, calls: 120, triangles: 90000, tier: 'phone', tierReason: 'auto', quality: 'low', dpr: 1.5, deviceDpr: 2.6, canvasW: 600, canvasH: 1300, viewW: 390, viewH: 840, device: 'phone', browser: 'chrome', browserMajor: 131, webgl: 2, msaa: false, shadowMap: 0 };
async function prProbes() {
  await startMain();
  const post = (token, body, raw) => rest('/api/perf-reading', { method: 'POST', token, body, raw, headers: { 'fly-client-ip': freshAddr() } });
  await admin('/api/admin/perf', { method: 'DELETE' });
  const one = await guest('Reader');
  const codes = [];
  for (let i = 0; i < 100; i++) codes.push((await post(one.token, READING)).status);
  const stored1 = (await admin('/api/admin/perf?limit=2000')).body;
  const n1 = (stored1.readings ?? stored1.items ?? []).length;
  probe('PR-1 100 POSTs from one profile', codes.filter((c) => c === 200).length === 3 && n1 === 3, `${codes.filter((c) => c === 200).length} x 200, ${codes.filter((c) => c === 429).length} x 429; stored ${n1}`);

  // 200 fresh guests x 3: the global 300/day holds.
  let ok = 0;
  let capped = 0;
  for (let i = 0; i < 200; i++) {
    const gst = await guest(`Many ${i}`);
    for (let k = 0; k < 3; k++) {
      const r = await post(gst.token, { ...READING, fps: 30 + (i % 30) });
      if (r.status === 200) ok++;
      else if (r.status === 429) capped++;
    }
  }
  const stored2 = (await admin('/api/admin/perf?limit=2000')).body;
  const rows = stored2.readings ?? stored2.items ?? [];
  probe('PR-2 200 fresh guests x 3 readings', rows.length === 300 && ok === 297, `${ok} accepted, ${capped} x 429; stored ${rows.length} (global cap 300/day)`);

  // Malformed ones (a fresh guest each; the global cap is spent, so judge them by status before the cap check).
  await admin('/api/admin/perf', { method: 'DELETE' });
  await startMain(); // forget the in-memory daily counts
  const g2 = await guest('Malformed');
  const big = await post(g2.token, undefined, JSON.stringify({ ...READING, pad: 'x'.repeat(3000) }));
  let nested = '{"v":1,"a":';
  for (let i = 0; i < 400; i++) nested += '[';
  nested += '1';
  for (let i = 0; i < 400; i++) nested += ']';
  nested += '}';
  const deep = await post(g2.token, undefined, nested);
  const gpuCtl = await post(g2.token, { ...READING, gpu: 'ANGLE\u0000\u0007 (Mali\u202e-G78)\r\n\t' + 'z'.repeat(200) });
  const gpuHuge = await post(g2.token, { ...READING, gpu: 'g'.repeat(10 * 1024) });
  const unknownKeys = await post(g2.token, { ...READING, profileId: 'p_evil', ip: '1.2.3.4', userAgent: 'evil', __proto__x: 1 });
  const noSession = await post(undefined, READING);
  const badSession = await post('not-a-token', READING);
  const arr = await post(g2.token, undefined, '[1,2,3]');
  probe('PR-3 oversized 3 KB', big.status === 413, `${big.status}`);
  probe('PR-4 deeply nested (400 levels, under 2 KB)', deep.status === 400, `${deep.status} ${deep.body?.error?.code ?? deep.text.slice(0, 60)}`);
  probe('PR-5 gpu with 10 KB', gpuHuge.status === 413, `${gpuHuge.status}`);
  probe('PR-6 no session / bad session / array body', noSession.status === 401 && badSession.status === 401 && arr.status === 400, `no session ${noSession.status}, bad token ${badSession.status}, array ${arr.status}`);
  const stored3 = (await admin('/api/admin/perf?limit=2000')).body;
  const rows3 = stored3.readings ?? stored3.items ?? [];
  const gpuRow = rows3.find((r) => typeof r.gpu === 'string');
  // eslint-disable-next-line no-control-regex
  const ctlFree = gpuRow ? !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(gpuRow.gpu) && gpuRow.gpu.length <= 120 : false;
  probe('PR-7 gpu with control characters: stored clean and capped', gpuCtl.status === 200 && ctlFree, `${gpuCtl.status}; stored gpu ${JSON.stringify(gpuRow?.gpu?.slice(0, 40))}… (${gpuRow?.gpu?.length} chars)`);
  const allowed = new Set([...Object.keys(READING), 'gpu', 'hour', 'version']);
  const extraKeys = [...new Set(rows3.flatMap((r) => Object.keys(r)).filter((k) => !allowed.has(k)))];
  probe('PR-8 unknown keys dropped', unknownKeys.status === 200 && extraKeys.length === 0, `${unknownKeys.status}; keys outside the field list in stored rows: ${extraKeys.join(',') || 'none'}`);
  // Scan every stored row for ids, IPs and user agents.
  const dump = JSON.stringify(rows3) + JSON.stringify(rows);
  const leaks = [g2.id, one.id, '198.18.', '127.0.0.1', '::1', 'node', 'undici', 'Mozilla', 'p_evil', '1.2.3.4', 'evil'].filter((s) => dump.includes(s));
  const hourOk = rows3.every((r) => r.hour % 3_600_000 === 0);
  probe('PR-9 stored rows hold no ids, IPs, user agents; hour-rounded', leaks.length === 0 && hourOk, `scanned ${rows.length + rows3.length} rows: hits ${leaks.join(',') || 'none'}; hour multiple of 1 h: ${hourOk}`);
}

// ---------------------------------------------------------------------------------------------------------
// GA
// ---------------------------------------------------------------------------------------------------------
const STEP = 5 * 60_000;
const start = (minutesAhead) => Math.ceil((Date.now() + minutesAhead * 60_000) / STEP) * STEP;
async function gaProbes() {
  // GA-1: a fresh profile (0 minutes old) on the default 30-minute rule.
  await startMain({ GATHERING_MIN_PROFILE_AGE_MINUTES: '30' });
  {
    const young = await guest('Young');
    const c = await joinAs(young);
    const r = await c.ask(C2S.gathering, { action: 'post', title: 'Too soon', place: 'cafe', startsAt: start(30) }, S2C.gatheringResult);
    probe('GA-1 a fresh profile posts (30-minute rule)', r?.ok === false && r.reason === 'too_new', `${r?.reason}: ${r?.text}`);
    await c.leave();
  }
  await startMain(); // min age 0 from here
  const postAs = async (c, p) => c.ask(C2S.gathering, { action: 'post', ...p }, S2C.gatheringResult);

  // GA-2: muted / banned / build-banned posters.
  for (const kind of ['chat_mute', 'build_ban', 'ban']) {
    const who = await guest(`San ${kind}`);
    const c = await joinAs(who);
    const s = await admin('/api/admin/sanctions', { method: 'POST', body: { profileId: who.id, kind, minutes: 60, reason: 'probe sanction' } });
    await sleep(300);
    const r = await postAs(c, { title: 'Sanctioned', place: 'cafe', startsAt: start(30) });
    let rejoin = '';
    if (kind === 'ban') {
      try {
        const again = await joinAs(who);
        rejoin = 'rejoined!';
        await again.leave();
      } catch (err) {
        rejoin = `rejoin refused: ${String(err.message).slice(0, 50)}`;
      }
    }
    probe(`GA-2 ${kind} poster`, s.status === 200 && (r ? r.ok === false : kind === 'ban') && !rejoin.includes('rejoined!'), `sanction ${s.status}; post -> ${r ? `${r.ok ? 'OK!' : r.reason}` : 'no answer (kicked)'} ${rejoin}`);
    await c.leave();
  }

  // GA-3: titles and times.
  const poster = await guest('Poster');
  const pc = await joinAs(poster);
  const cases = [
    ['title 49 chars', { title: 'a'.repeat(49), place: 'cafe', startsAt: start(30) }, 'title'],
    ['only masked words', { title: 'shit fuck', place: 'cafe', startsAt: start(30) }, 'title'],
    ['only zero-width characters', { title: '\u200b\u200c\u200d\ufeff', place: 'cafe', startsAt: start(30) }, 'title'],
    ['startsAt in the past', { title: 'Past', place: 'cafe', startsAt: start(-60) }, 'time'],
    ['startsAt 14 min ahead', { title: 'Soon', place: 'cafe', startsAt: Math.floor((Date.now() + 14 * 60_000) / STEP) * STEP }, 'time'],
    ['startsAt 7 days + 1 min ahead (next whole 5 min)', { title: 'Far', place: 'cafe', startsAt: Math.ceil((Date.now() + 7 * 86_400_000 + 60_000) / STEP) * STEP }, 'time'],
    ['startsAt not a number', { title: 'NaN', place: 'cafe', startsAt: 'tomorrow' }, 'time'],
    ["place home, no pinned home, someone else's homeOwnerId", { title: 'Home', place: 'home', homeOwnerId: 'p_someone', startsAt: start(30) }, 'no_home'],
  ];
  const caseOut = [];
  for (const [label, p, expect] of cases) {
    const r = await postAs(pc, p);
    caseOut.push({ label, ok: r?.ok === false && r.reason === expect, got: r ? (r.ok ? 'POSTED' : r.reason) : 'none' });
    await sleep(10_500); // the gathering bucket: 4, then 1 per 10 s
  }
  for (const c of caseOut) probe(`GA-3 ${c.label}`, c.ok, `-> ${c.got}`);
  // A title with zero-width characters inside a real word is stored without them.
  const zwc = await joinAs(await guest('Zw'));
  const zw = await postAs(zwc, { title: 'Te\u200ba \u200dtime', place: 'cafe', startsAt: start(30) });
  const zl = await zwc.wait(S2C.gatherings, (m) => m.gatherings?.some((x) => x.mine));
  const zmine = zl?.gatherings?.find((x) => x.mine);
  probe('GA-3b zero-width characters inside a title are stripped', zw?.ok === true && zmine?.title === 'Tea time', `stored title ${JSON.stringify(zmine?.title)}`);
  await zwc.leave();
  const okPost = await postAs(pc, { title: 'Poster party', place: 'cafe', startsAt: start(45) });
  if (!okPost?.ok) throw new Error(`Poster's own gathering: ${okPost?.reason}`);
  const listed = await pc.wait(S2C.gatherings, (m) => m.gatherings?.some((x) => x.mine));
  const mine = listed?.gatherings?.find((x) => x.mine);

  // GA-4: 31st world gathering (29 more posters, then one more).
  const results31 = [];
  for (let i = 0; i < 30; i++) {
    const who = await guest(`P${i}`);
    const c = await joinAs(who);
    const r = await postAs(c, { title: `Meet ${i}`, place: 'town_square', startsAt: start(60 + i * 5) });
    results31.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
    await c.leave();
  }
  const okPosts = results31.filter((x) => x === 'ok').length;
  probe('GA-4 31st world gathering', okPosts === 28 && results31.slice(28).every((x) => x === 'full'), `2 already up + ${okPosts} posted, then: ${results31.slice(28).join(',')}`);

  // GA-5: 201st RSVP on Poster's gathering (each RSVPer joins, answers, leaves).
  const gid = mine?.id;
  const rs = [];
  for (let i = 0; i < 201; i++) {
    const who = await guest(`R${i}`);
    const c = await joinAs(who);
    const r = await c.ask(C2S.gathering, { action: 'rsvp', id: gid }, S2C.gatheringResult);
    rs.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
    await c.leave();
  }
  const okR = rs.filter((x) => x === 'ok').length;
  probe('GA-5 201st RSVP', okR === 200 && rs[200] === 'full', `${okR} ok, 201st: ${rs[200]}`);

  // GA-6: RSVP / report on a gathering hidden by a block.
  const blocker = await guest('Blocker');
  const bc = await joinAs(blocker);
  bc.room.send(C2S.block, { profileId: poster.id });
  await sleep(800);
  bc.room.send(C2S.gathering, { action: 'list' });
  const seen = await bc.wait(S2C.gatherings, () => true, 2000);
  await sleep(1100);
  const rr = await bc.ask(C2S.gathering, { action: 'rsvp', id: gid }, S2C.gatheringResult);
  const rep = await bc.ask(C2S.gathering, { action: 'report', id: gid, reason: 'spam' }, S2C.gatheringResult);
  const visible = (bc.got.filter((x) => x.type === S2C.gatherings).at(-1)?.m.gatherings ?? []).some((x) => x.id === gid);
  probe('GA-6 RSVP / report on a gathering hidden by a block', rr?.reason === 'not_found' && rep?.reason === 'not_found' && !visible, `in list: ${visible}; rsvp -> ${rr?.reason}; report -> ${rep?.reason} (seen list ${seen ? 'yes' : 'no'})`);
  await bc.leave();

  // GA-7: a forged S2C gatheringStarting from a client reaches nobody.
  const f1 = await joinAs(await guest('Forger'));
  const f2 = await joinAs(await guest('Watcher'));
  f1.room.send(S2C.gatheringStarting, { id: gid, title: 'FAKE', place: 'cafe', endsAt: Date.now() + 1e6 });
  f1.room.send('gathering_starting', { id: gid, title: 'FAKE', place: 'cafe', endsAt: Date.now() + 1e6 });
  await sleep(1500);
  const fake = f2.got.filter((x) => x.type === S2C.gatheringStarting).length + f1.got.filter((x) => x.type === S2C.gatheringStarting).length;
  const stillUp = f1.room.connection?.isOpen !== false;
  probe('GA-7 forged gatheringStarting from a client', fake === 0, `starting notes delivered: ${fake}; forger still connected: ${stillUp}`);
  await f1.leave();
  await f2.leave();
  await pc.leave();
}

// ---------------------------------------------------------------------------------------------------------
// Rate limits (new buckets and reused ones) + auto-mute; RS resync
// ---------------------------------------------------------------------------------------------------------
async function rlProbes() {
  // Cycle 10 QA: a fresh world (GA-4 leaves 30 gatherings up in the shared data dir: the host's post was "full",
  // so every RSVP and report below answered bad_request when the probes ran in one go).
  await startMain({}, tempDir('elsewhere-qa-probes-rl-'));
  // rest: /api/today and /api/perf-reading from one address.
  for (const [label, p, method, body] of [['/api/today', '/api/today', 'GET'], ['/api/perf-reading GET', '/api/perf-reading', 'GET']]) {
    const who = await guest(`Rest ${p.length}`);
    const addr = freshAddr();
    const codes = [];
    for (let i = 0; i < 40; i++) codes.push((await rest(p, { method, body, token: who.token, headers: { 'fly-client-ip': addr } })).status);
    const first429 = codes.indexOf(429);
    await sleep(1200);
    const after = (await rest(p, { method, token: who.token, headers: { 'fly-client-ip': addr } })).status;
    probe(`RL-1 rest bucket on ${label}`, first429 > 0 && first429 <= CONFIG.rateLimits.rest.capacity && after === 200, `first 429 at #${first429 + 1} of 40; after 1.2 s: ${after}`);
  }
  // gathering bucket: burst then recovery; auto-mute after repeated rate-limit refusals.
  const host = await guest('Host');
  const hc = await joinAs(host);
  const hp = await hc.ask(C2S.gathering, { action: 'post', title: 'Rate host', place: 'cafe', startsAt: start(40) }, S2C.gatheringResult);
  const gl = await hc.wait(S2C.gatherings, (m) => m.gatherings?.some((x) => x.mine));
  const gid = gl?.gatherings?.find((x) => x.mine)?.id;
  const spam = await guest('Spammer');
  const sc = await joinAs(spam);
  const outs = [];
  for (let i = 0; i < 14; i++) {
    const r = await sc.ask(C2S.gathering, { action: i % 2 ? 'unrsvp' : 'rsvp', id: gid }, S2C.gatheringResult, 1500);
    outs.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
  }
  const okN = outs.filter((x) => x === 'ok').length;
  await sleep(700);
  const muted = (await admin('/api/admin/sanctions?active=1')).body.sanctions.filter((s) => s.profileId === spam.id && s.kind === 'chat_mute');
  probe('RL-2 gathering bucket burst', hp?.ok && okN === CONFIG.rateLimits.gathering.capacity && outs.slice(okN).every((x) => x === 'rate_limited'), `host post ${hp?.ok ? 'ok' : JSON.stringify(hp)}; gathering ${gid}; ${outs.join(',')}`);
  probe('RL-3 auto-mute after repeated gathering rate-limit refusals', muted.length === 1 && /auto: repeated rate-limit abuse \(gathering\)/.test(muted[0].reason), `${muted.length} chat mute(s): ${muted.map((s) => `${s.reason} by ${s.createdBy}`).join('; ')}`);
  await sleep(10_500);
  const rec = await sc.ask(C2S.gathering, { action: 'rsvp', id: gid }, S2C.gatheringResult);
  const rec2 = rec?.ok ? 'ok' : rec?.reason;
  probe('RL-4 gathering bucket recovers after refill (10 s)', rec2 === 'ok' || rec2 === 'bad_request', `after 10.5 s -> ${rec2} (${rec?.text})`);
  // mod bucket + auto-mute for a non-moderator guest.
  const modSpam = await guest('ModSpam');
  const mc = await joinAs(modSpam);
  const mo = [];
  for (let i = 0; i < 16; i++) {
    const r = await mc.ask(C2S.mod, { action: 'listReports' }, S2C.modResult, 1500);
    mo.push(r ? r.reason : 'none');
  }
  await sleep(700);
  const muted2 = (await admin('/api/admin/sanctions?active=1')).body.sanctions.filter((s) => s.profileId === modSpam.id && s.kind === 'chat_mute');
  const rl = mo.filter((x) => x === 'rate_limited').length;
  probe('RL-5 mod bucket for a non-moderator + auto-mute', rl === 16 - CONFIG.rateLimits.mod.capacity && muted2.length === 1 && /\(mod\)/.test(muted2[0].reason), `${16 - rl} not_moderator then ${rl} rate_limited; ${muted2.map((s) => s.reason).join('; ') || 'no auto-mute'}`);
  await sleep(5300);
  const modRec = await mc.ask(C2S.mod, { action: 'listReports' }, S2C.modResult);
  probe('RL-6 mod bucket recovers after refill (5 s)', modRec?.reason === 'not_moderator', `after 5.3 s -> ${modRec?.reason}`);
  // report bucket on gathering reports (keyed per session).
  const rp = await guest('Reporter');
  const rc = await joinAs(rp);
  const reps = [];
  for (let i = 0; i < 6; i++) {
    const r = await rc.ask(C2S.gathering, { action: 'report', id: gid, reason: 'spam' }, S2C.gatheringResult);
    reps.push(r ? (r.ok ? 'ok' : r.reason) : 'none');
  }
  probe('RL-7 report bucket on gathering reports', reps.filter((x) => x === 'ok').length === CONFIG.rateLimits.report.capacity && reps.slice(3).every((x) => x === 'rate_limited'), `${reps.join(',')}`);
  for (const c of [hc, sc, mc, rc]) await c.leave();
}

async function rsProbes() {
  await startMain();
  const c = await joinAs(await guest('Resyncer'));
  await sleep(1500);
  const before = c.got.filter((x) => x.type === S2C.weather).length;
  const t0 = Date.now();
  for (let i = 0; i < 60; i++) {
    c.room.send(C2S.timeSync, { t: Date.now(), resync: true });
    await sleep(50);
  }
  await sleep(300);
  const secs = (Date.now() - t0) / 1000;
  const resends = c.got.filter((x) => x.type === S2C.weather).length - before;
  probe('RS-1 60 resync requests in ~3 s', resends <= Math.ceil(secs) + 1, `${resends} weather resends in ${secs.toFixed(1)} s (at most one per second)`);
  await c.leave();
}

// GA-8 (live): two tabs of one profile at a gathering count once. Needs ~6 min (next 5-minute step + 1-minute hour).
async function ga2Probes() {
  // Cycle 10 QA: a fresh world. In the shared data dir GA-4's 30 gatherings are still up, so this post was "full".
  await startMain({ GATHERING_LEAD_MINUTES: '0', GATHERING_DURATION_MINUTES: '1' }, tempDir('elsewhere-qa-probes-ga8-'));
  const a = await guest('Tabby');
  const b = await guest('Birch');
  const host = await guest('Hosty');
  const a1 = await joinAs(a);
  const a2 = await joinAs(a);
  const bc = await joinAs(b);
  const hc = await joinAs(host);
  await sleep(800);
  const loc = (c) => c.room.state.players?.get(c.sid)?.location;
  const place = loc(a1);
  const at = Math.ceil((Date.now() + 20_000) / STEP) * STEP;
  const r = await hc.ask(C2S.gathering, { action: 'post', title: 'Tab test', place, startsAt: at }, S2C.gatheringResult);
  await hc.leave(); // the host is not there: only A (two tabs) and B
  console.log(`[qa-probes] GA-8: place ${place} (B at ${loc(bc)}), starts ${new Date(at).toISOString()}, post ${r?.ok ? 'ok' : r?.reason}; waiting ${Math.round((at + 60_000 - Date.now()) / 1000) + 15} s`);
  while (Date.now() < at + 60_000 + 15_000) await sleep(5000);
  const ev = (await rest('/api/memory?kind=gathering_held')).body?.events ?? [];
  const counts = ev.map((e) => e.data?.count);
  probe('GA-8 two tabs of one profile + one other at a gathering', r?.ok && counts.length === 1 && counts[0] === 2, `gathering_held events: ${JSON.stringify(ev.map((e) => e.data))} (A in ${place} twice, B in ${loc(bc)})`);
  for (const c of [a1, a2, bc]) await c.leave();
}

let failed = false;
try {
  if (want('ip')) await ipProbes();
  if (want('mo')) await moProbes();
  if (want('pr')) await prProbes();
  if (want('ga')) await gaProbes();
  if (want('rl')) await rlProbes();
  if (want('rs')) await rsProbes();
  if (want('ga2')) await ga2Probes();
} catch (err) {
  console.error('[qa-probes] aborted:', err);
  failed = true;
} finally {
  if (main) await main.stop();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n[qa-probes] ${results.length - bad.length}/${results.length} probes held${bad.length ? `; FAILED: ${bad.map((r) => r.id).join(' | ')}` : ''}`);
process.exit(failed || bad.length ? 1 : 0);
