import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, defaultClientConditions, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const serverPort = Number(process.env.VITE_SERVER_PORT ?? process.env.PORT ?? 2567);

/**
 * Brief VR (R5): the client's build id, a content hash of the client and shared sources (the Docker build has
 * no .git): sha256 over the sorted repo-relative paths and contents of client/src/**, client/index.html,
 * client/public/**, client/package.json, client/vite.config.ts and shared/src/**; the first 12 hex characters.
 * The same sources always give the same id; a server-only change never changes it.
 */
function computeBuildId(): string {
  const clientDir = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(clientDir, '..');
  const files: string[] = [];
  const walk = (abs: string): void => {
    if (!existsSync(abs)) return;
    if (statSync(abs).isDirectory()) {
      for (const name of readdirSync(abs)) walk(path.join(abs, name));
    } else files.push(abs);
  };
  for (const rel of ['client/src', 'client/index.html', 'client/public', 'client/package.json', 'client/vite.config.ts', 'shared/src'])
    walk(path.join(root, rel));
  const entries = files
    .map((abs) => ({ rel: path.relative(root, abs).split(path.sep).join('/'), abs }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const hash = createHash('sha256');
  for (const e of entries) {
    hash.update(e.rel);
    hash.update('\0');
    hash.update(readFileSync(e.abs));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/** Emits `build-id.txt` (the id, nothing else) next to index.html; the server reads it at boot. */
function buildIdFile(id: string): Plugin {
  return {
    name: 'elsewhere-build-id',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'build-id.txt', source: id });
    },
  };
}

export default defineConfig(({ command }) => {
  const buildId = command === 'build' ? computeBuildId() : 'dev';
  return {
    plugins: [react(), buildIdFile(buildId)],
    resolve: {
      // Use @elsewhere/shared TypeScript sources directly (no prebuild needed, HMR works).
      conditions: ['source', ...defaultClientConditions],
    },
    server: {
      port: 5173,
      proxy: {
        // REST goes through the dev proxy; Colyseus connects straight to the server port (see net/connection.ts).
        '/api': { target: `http://localhost:${serverPort}`, changeOrigin: true },
      },
    },
    define: {
      __SERVER_PORT__: JSON.stringify(serverPort),
      /** Brief VR: this client's build id (`'dev'` under `vite` dev/serve). */
      __BUILD_ID__: JSON.stringify(buildId),
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      chunkSizeWarningLimit: 2000,
      // CSS for older phone browsers too (Safari 14 / Chrome 90 have no dvh): the minifier otherwise drops
      // the `height: …vh` fallback written before each `…dvh` line, and the avatar maker's stage collapses
      // to zero height there. JS keeps Vite's default target.
      cssTarget: ['chrome90', 'safari14', 'firefox90', 'edge90'],
    },
  };
});
