/**
 * Elsewhere server entry: one HTTP port serves the built client, the REST API
 * and the Colyseus websocket/matchmaking endpoints.
 */
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { defineRoom, defineServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ROOM_NAME } from '@elsewhere/shared';
import { ENV, assertProductionSafe } from './env.js';
import { guardClientAddresses } from './http/addressLimits.js';
import { createApiRouter } from './http/api.js';
import { WorldRoom } from './rooms/WorldRoom.js';
import { initServices } from './services.js';

async function main(): Promise<void> {
  assertProductionSafe();
  if (ENV.insecureSecret) console.warn('[elsewhere] SESSION_SECRET is not set — using an insecure development default');
  const svc = await initServices();
  console.log(`[elsewhere] persistence: ${svc.persistence.driver}${ENV.databaseUrl ? '' : ` (${ENV.dataDir})`}`);

  const transport = new WebSocketTransport({ maxPayload: 16 * 1024 });
  const server = defineServer({
    rooms: { [ROOM_NAME]: defineRoom(WorldRoom) },
    transport,
    greet: false,
    express: (app) => {
      app.disable('x-powered-by');
      // One trusted hop (never `true`, which makes req.ip the client-supplied first X-Forwarded-For
      // entry). Rate limits do not use req.ip; they use http/clientIp.ts.
      if (ENV.trustProxy) app.set('trust proxy', 1);
      app.use(createApiRouter());

      const indexHtml = path.join(ENV.clientDist, 'index.html');
      if (fs.existsSync(indexHtml)) {
        // Brief VR: index.html is always revalidated (it names the current entry chunk), wherever it is served from.
        const noCache = { headers: { 'Cache-Control': 'no-cache' } };
        app.use(
          express.static(ENV.clientDist, {
            index: false,
            maxAge: ENV.isProduction ? '1h' : 0,
            setHeaders: (res, file) => {
              if (path.basename(file) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
            },
          }),
        );
        // SPA fallback (explicit "/" so Colyseus does not register its own root route).
        app.get('/', (_req, res) => res.sendFile(indexHtml, noCache));
        app.get(/^\/(?!api\/|matchmake\/).*/, (_req, res) => res.sendFile(indexHtml, noCache));
      } else {
        app.get('/', (_req, res) => {
          res.type('text/plain').send('Elsewhere server is running. Client build not found — run `npm run build` (or use `npm run dev`).');
        });
      }
    },
  });

  await server.listen(ENV.port);
  // After listen(): Colyseus binds its matchmake routes then. Per-address join limits + join address.
  const guard = guardClientAddresses(transport.server!, ENV.trustProxy);
  console.log(`[address] matchmake guard installed (wrapped ${guard.wrapped})`);
  if (guard.wrapped === 0) console.error('[address] matchmake guard found no request listener — matchmaking is NOT rate-limited (check the Colyseus version)');
  console.log(`[elsewhere] listening on http://localhost:${ENV.port} (client: ${fs.existsSync(ENV.clientDist) ? ENV.clientDist : 'not built'})`);

  const shutdown = async () => {
    // Rooms have already been disposed (profiles saved in onLeave/onDispose).
    svc.gazette.stop();
    await svc.collective.save().catch((err) => console.error('[elsewhere] saving world facts failed', err));
    await svc.persistence.close();
    console.log('[elsewhere] state flushed, bye');
  };
  server.onShutdown(shutdown);
}

// A stray rejected promise must not take the whole world down (Colyseus treats uncaught errors as fatal).
process.on('unhandledRejection', (reason) => console.error('[elsewhere] unhandled rejection', reason));

main().catch((err) => {
  console.error('[elsewhere] failed to start', err);
  process.exit(1);
});
