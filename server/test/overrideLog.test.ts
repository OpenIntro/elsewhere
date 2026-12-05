/**
 * Cycle 10 (Brief MQ): the weather override log (server/src/weather/overrideLog.ts) on in-memory PGlite, and the
 * admin weather route over a real Express app (initServices with env forces set, so the boot entry is written).
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, type WeatherOverride } from '@elsewhere/shared';
import { createPersistence, type PersistenceService } from '../src/persistence/index.js';
import { OVERRIDE_LOG_KEY, OVERRIDE_LOG_MAX, appendOverride, envForces, logEnvOverrideAtBoot, readOverrides, type OverrideLogEntry } from '../src/weather/overrideLog.js';

const ADMIN = 'test-admin-token-weather-log-0123456789';
process.env.ADMIN_TOKEN = ADMIN;
// Env forces at boot (ENV is read once at module load: set before importing the server).
process.env.WEATHER_FORCE = 'overcast:0.5';
process.env.SEASON_PHASE_FORCE = '';
for (const k of ['WEATHER_FORCE_COVER', 'SEASON_FORCE', 'FESTIVE_FORCE']) delete process.env[k];

const NONE: WeatherOverride = { weather: null, cover: null, season: null, festive: null };

async function fresh(): Promise<PersistenceService> {
  const p = createPersistence({ dataDir: 'memory://' });
  await p.init();
  return p;
}

describe('override log (module)', { timeout: 60_000 }, () => {
  it('appends in order, records a reset, keeps only the parsed fields', async () => {
    const p = await fresh();
    await appendOverride(p, { ts: 1, source: 'admin', override: { weather: { kind: 'snow', intensity: 0.6 } } });
    await appendOverride(p, { ts: 2, source: 'admin', override: { reset: true } });
    await appendOverride(p, { ts: 3, source: 'env', override: { cover: 0.4, phase: 'deep_winter', junk: 'x'.repeat(50) } as Partial<WeatherOverride> });
    const log = await readOverrides(p, 20);
    expect(log).toEqual([
      { ts: 1, source: 'admin', override: { weather: { kind: 'snow', intensity: 0.6 } } },
      { ts: 2, source: 'admin', override: { reset: true } },
      { ts: 3, source: 'env', override: { cover: 0.4, phase: 'deep_winter' } },
    ]);
    expect(await readOverrides(p, 2)).toEqual(log.slice(1));
    expect(await readOverrides(p, 0)).toEqual([]);
    await p.close();
  });

  it('600 overrides: the log keeps the newest 500 (oldest dropped), concurrent appends all land in order', async () => {
    const p = await fresh();
    await Promise.all(Array.from({ length: 600 }, (_, i) => appendOverride(p, { ts: i, source: 'admin', override: { cover: i / 600 } })));
    const stored = (await p.worldState.getKv<OverrideLogEntry[]>(OVERRIDE_LOG_KEY))!;
    expect(stored).toHaveLength(OVERRIDE_LOG_MAX);
    expect(stored[0]!.ts).toBe(100);
    expect(stored[OVERRIDE_LOG_MAX - 1]!.ts).toBe(599);
    expect(stored.map((e) => e.ts)).toEqual(Array.from({ length: 500 }, (_, i) => 100 + i));
    expect((await readOverrides(p, 20)).map((e) => e.ts)).toEqual(Array.from({ length: 20 }, (_, i) => 580 + i));
    await p.close();
  });

  it('boot entry only when an env force is set', async () => {
    const p = await fresh();
    expect(envForces(NONE)).toBeNull();
    expect(envForces({ ...NONE, phase: null })).toBeNull();
    expect(await logEnvOverrideAtBoot(p, NONE, () => 5)).toBe(false);
    expect(await logEnvOverrideAtBoot(p, { ...NONE, phase: null }, () => 6)).toBe(false);
    expect(await p.worldState.getKv(OVERRIDE_LOG_KEY)).toBeNull();
    expect(await logEnvOverrideAtBoot(p, { ...NONE, weather: { kind: 'overcast', intensity: 0.5 }, festive: false }, () => 7)).toBe(true);
    expect(await readOverrides(p, 20)).toEqual([{ ts: 7, source: 'env', override: { weather: { kind: 'overcast', intensity: 0.5 }, festive: false } }]);
    await p.close();
  });

  it('a failing write is logged, never thrown; the next append still works; junk in the row is skipped', async () => {
    const p = await fresh();
    const errors: string[] = [];
    const setKv = p.worldState.setKv.bind(p.worldState);
    p.worldState.setKv = async () => {
      throw new Error('disk full');
    };
    await expect(appendOverride(p, { ts: 1, source: 'admin', override: { reset: true } }, (m) => void errors.push(m))).resolves.toBeUndefined();
    expect(errors).toEqual(['[weather] override log write failed']);
    p.worldState.setKv = setKv;
    await setKv(OVERRIDE_LOG_KEY, [null, 'x', { ts: 'no' }, { ts: 0, source: 'admin', override: { reset: true } }]);
    await appendOverride(p, { ts: 2, source: 'admin', override: { reset: true } });
    expect((await readOverrides(p, 20)).map((e) => e.ts)).toEqual([0, 2]);
    await p.close();
  });
});

describe('admin weather route and the log', { timeout: 60_000 }, () => {
  let base = '';
  let svc: Awaited<ReturnType<typeof import('../src/services.js')['initServices']>>;
  let server: Server;

  beforeAll(async () => {
    const express = (await import('express')).default;
    const { createApiRouter } = await import('../src/http/api.js');
    const { initServices } = await import('../src/services.js');
    svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
    const app = express();
    app.use(createApiRouter());
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    svc.gazette.stop();
    svc.housekeeping.stop?.();
    await svc.persistence.close();
  }, 60_000);

  async function rest(method: string, body?: unknown, token: string | null = ADMIN, raw?: string) {
    // Under the per-address `rest` bucket (30, 5/s): this file makes about 60 requests from one address.
    await new Promise((r) => setTimeout(r, 1000 / CONFIG.rateLimits.rest.refillPerSecond));
    const res = await fetch(`${base}/api/admin/weather`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> };
  }

  it('the boot entry (env forces set), then every successful admin POST, newest last; GET shows at most 20', async () => {
    const first = await rest('GET');
    expect(first.status).toBe(200);
    expect(first.body.log).toEqual([{ ts: expect.any(Number), source: 'env', override: { weather: { kind: 'overcast', intensity: 0.5 } } }]);
    expect((await rest('POST', { weather: 'snow:0.6' })).status).toBe(200);
    expect((await rest('POST', { reset: true })).status).toBe(200);
    const log = (await rest('GET')).body.log as OverrideLogEntry[];
    expect(log.slice(-2)).toEqual([
      { ts: expect.any(Number), source: 'admin', override: { weather: { kind: 'snow', intensity: 0.6 } } },
      { ts: expect.any(Number), source: 'admin', override: { reset: true } },
    ]);
    for (let i = 0; i < 25; i++) expect((await rest('POST', { cover: i / 100 })).status).toBe(200);
    const shown = (await rest('GET')).body.log as OverrideLogEntry[];
    expect(shown).toHaveLength(20);
    expect(shown[19]!.override).toEqual({ cover: 0.24 });
    await rest('POST', { reset: true });
  });

  it('refused bodies log nothing: bad values, a 10 KB junk weather string, a body over the size limit; a 10 KB body with junk keys logs only the parsed fields', async () => {
    const count = async () => ((await svc.persistence.worldState.getKv<unknown[]>(OVERRIDE_LOG_KEY)) ?? []).length;
    const before = await count();
    expect((await rest('POST', { weather: 'hail' })).status).toBe(400);
    expect((await rest('POST', [1, 2])).status).toBe(400);
    expect((await rest('POST', { weather: 'snow'.repeat(2560) })).status).toBe(400);
    expect((await rest('POST', undefined, ADMIN, JSON.stringify({ weather: 'snow', pad: 'x'.repeat(20_000) }))).status).toBe(413);
    expect(await count()).toBe(before);
    // A 10 KB body under the 16 KB JSON limit with a valid field: the override is applied, the log holds only it.
    expect((await rest('POST', { cover: 0.3, pad: 'x'.repeat(10_000) })).status).toBe(200);
    const stored = (await svc.persistence.worldState.getKv<OverrideLogEntry[]>(OVERRIDE_LOG_KEY))!;
    expect(stored).toHaveLength(before + 1);
    expect(stored[stored.length - 1]!.override).toEqual({ cover: 0.3 });
    expect(JSON.stringify(stored).length).toBeLessThan(200 * stored.length);
    await rest('POST', { reset: true });
  });

  it('admin token only (401 without or with a wrong one, nothing logged); the stored log never holds the token', async () => {
    const before = (await svc.persistence.worldState.getKv<unknown[]>(OVERRIDE_LOG_KEY))!.length;
    expect((await rest('GET', undefined, null)).status).toBe(401);
    expect((await rest('GET', undefined, 'wrong')).status).toBe(401);
    expect((await rest('POST', { weather: 'snow' }, null)).status).toBe(401);
    expect((await rest('POST', { weather: 'snow' }, 'wrong')).status).toBe(401);
    expect((await svc.persistence.worldState.getKv<unknown[]>(OVERRIDE_LOG_KEY))!.length).toBe(before);
    expect(JSON.stringify(await svc.persistence.worldState.getKv(OVERRIDE_LOG_KEY))).not.toContain(ADMIN);
  });

  it('a failing log write does not fail the admin request (the override still applies)', async () => {
    const ws = svc.persistence.worldState;
    const setKv = ws.setKv.bind(ws);
    ws.setKv = async (key: string, value: unknown) => {
      if (key === OVERRIDE_LOG_KEY) throw new Error('disk full');
      return setKv(key, value);
    };
    try {
      const r = await rest('POST', { weather: 'snow:0.7' });
      expect(r.status).toBe(200);
      expect(r.body.admin.weather).toEqual({ kind: 'snow', intensity: 0.7 });
    } finally {
      ws.setKv = setKv;
    }
    await rest('POST', { reset: true });
  });
});
