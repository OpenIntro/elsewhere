/**
 * Cycle 06 QA (Brief ST, hard constraint 8): the client learns BUILD_UPSTAIRS from `welcome`. A real
 * @colyseus/sdk client joins a live room with the switch on, then one with it off.
 */
import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { CONFIG, ROOM_NAME, setStairsEnabled } from '@elsewhere/shared';
import { ENV } from '../src/env.js';

async function welcomeWith(on: boolean): Promise<{ upstairs?: boolean }> {
  const { defineRoom, defineServer } = await import('@colyseus/core');
  const { WebSocketTransport } = await import('@colyseus/ws-transport');
  const { Client } = await import('@colyseus/sdk');
  const { WorldRoom } = await import('../src/rooms/WorldRoom.js');
  const { initServices } = await import('../src/services.js');
  const { createPersistence } = await import('../src/persistence/index.js');
  const env = ENV as { buildUpstairs: boolean };
  const was = env.buildUpstairs;
  env.buildUpstairs = on;
  const svc = await initServices({ persistence: createPersistence({ dataDir: 'memory://' }) });
  const transport = new WebSocketTransport();
  const server = defineServer({ rooms: { [ROOM_NAME]: defineRoom(WorldRoom) }, transport, greet: false, gracefullyShutdown: false });
  await server.listen(0);
  try {
    const base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
    const room = await new Client(base).joinOrCreate(ROOM_NAME, { protocolVersion: CONFIG.protocolVersion, name: 'Wire' });
    let welcome: { upstairs?: boolean } | null = null;
    room.onMessage('welcome', (m: { upstairs?: boolean }) => void (welcome = m));
    room.onMessage('*', () => undefined);
    const t0 = Date.now();
    while (!welcome && Date.now() - t0 < 5000) await new Promise((res) => setTimeout(res, 25));
    await room.leave();
    if (!welcome) throw new Error('no welcome');
    return welcome;
  } finally {
    await server.gracefullyShutdown(false);
    svc.gazette.stop();
    await svc.persistence.close();
    env.buildUpstairs = was;
    setStairsEnabled(was);
  }
}

describe('welcome carries the stairs switch', { timeout: 60_000 }, () => {
  it('upstairs: true with BUILD_UPSTAIRS on, false with it off', async () => {
    expect((await welcomeWith(true)).upstairs).toBe(true);
    expect((await welcomeWith(false)).upstairs).toBe(false);
  });
});
