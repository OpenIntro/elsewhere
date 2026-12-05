/**
 * SQL driver abstraction. Same Postgres dialect for both backends:
 *  - DATABASE_URL set   → `pg` Pool against real Postgres / Supabase.
 *  - DATABASE_URL unset → embedded PGlite (Postgres compiled to WASM), data in
 *                         `${DATA_DIR}/pglite`; `memory://` for tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  readonly kind: 'pglite' | 'postgres';
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /**
   * Brief DW (PGlite only): a consistent gzip tarball of the whole data directory, made while PGlite holds
   * its query lock (queries wait; no statement runs, so the files on disk do not change while they are read).
   * On disk the files are streamed (async reads, gzip in libuv's thread pool) and only the compressed result
   * is kept in memory; PGlite's own `dumpDataDir('gzip')` (which holds the whole directory, the tar and the
   * gzip in memory at once, and reads synchronously) is used only for a `memory://` database.
   */
  dumpDataDir?(): Promise<Blob>;
}

export interface DbOptions {
  /** Postgres connection string (takes precedence). */
  databaseUrl?: string | undefined;
  /** Directory for PGlite files, or 'memory://' for an in-memory database. */
  dataDir?: string;
}

export async function openDb(opts: DbOptions): Promise<Db> {
  if (opts.databaseUrl) return openPostgres(opts.databaseUrl);
  return openPglite(opts.dataDir ?? 'memory://');
}

async function openPglite(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  let target: string | undefined;
  if (dir !== 'memory://') {
    target = path.join(dir, 'pglite');
    fs.mkdirSync(target, { recursive: true });
  }
  const pg = target ? await PGlite.create(target) : await PGlite.create();
  return {
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await pg.query<T>(sql, params)).rows;
    },
    async exec(sql) {
      await pg.exec(sql);
    },
    async transaction(fn) {
      return pg.transaction(async (tx) =>
        fn({
          async query<T>(sql: string, params: unknown[] = []) {
            return (await tx.query<T>(sql, params)).rows;
          },
        }),
      );
    },
    async close() {
      await pg.close();
    },
    async dumpDataDir() {
      if (!target) return pg.dumpDataDir('gzip');
      const dataDir = target;
      return pg._runExclusiveQuery(() => tarGzDir(dataDir));
    },
  };
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pgModule } = await import('pg');
  // int8 (bigint) → JS number: our bigints are unix-ms timestamps and counters, well within 2^53.
  pgModule.types.setTypeParser(20, (v: string) => Number(v));
  const ssl = /sslmode=require|supabase\.co|supabase\.com/.test(url) ? { rejectUnauthorized: false } : undefined;
  const pool = new pgModule.Pool({ connectionString: url, max: 8, ...(ssl ? { ssl } : {}) });
  pool.on('error', (err) => console.error('[db] idle client error', err));
  return {
    kind: 'postgres',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await pool.query(sql, params)).rows as T[];
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({
          async query<T>(sql: string, params: unknown[] = []) {
            return (await client.query(sql, params)).rows as T[];
          },
        });
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

// ---------------------------------------------------------------------------
// Brief DW: a streaming ustar + gzip of a directory (no tar dependency; entries relative, like `tar -C dir .`).
// ---------------------------------------------------------------------------

function tarHeader(name: string, size: number, mode: number, mtime: number, type: '0' | '5'): Buffer {
  const h = Buffer.alloc(512);
  let prefix = '';
  let base = name;
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', 155);
    if (cut <= 0 || Buffer.byteLength(name.slice(cut + 1)) > 100) throw new Error(`path too long for a tar entry: ${name}`);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
  }
  const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  h.write(base, 0, 100, 'utf8');
  h.write(oct(mode & 0o7777, 8), 100, 8, 'ascii');
  h.write(oct(0, 8), 108, 8, 'ascii');
  h.write(oct(0, 8), 116, 8, 'ascii');
  h.write(oct(size, 12), 124, 12, 'ascii');
  h.write(oct(Math.floor(mtime / 1000), 12), 136, 12, 'ascii');
  h.write('        ', 148, 8, 'ascii');
  h.write(type, 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return h;
}

async function* tarEntries(root: string): AsyncGenerator<Buffer> {
  const walk = async function* (rel: string): AsyncGenerator<Buffer> {
    const entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      const abs = path.join(root, relPath);
      const st = await fs.promises.lstat(abs);
      if (st.isDirectory()) {
        yield tarHeader(`${relPath}/`, 0, st.mode, st.mtimeMs, '5');
        yield* walk(relPath);
      } else if (st.isFile()) {
        yield tarHeader(relPath, st.size, st.mode, st.mtimeMs, '0');
        let left = st.size;
        if (left > 0) {
          for await (const chunk of fs.createReadStream(abs, { start: 0, end: st.size - 1, highWaterMark: 256 * 1024 })) {
            const b = chunk as Buffer;
            left -= b.length;
            yield b;
          }
        }
        if (left > 0) yield Buffer.alloc(left); // cannot happen under the lock; keeps the archive well-formed
        const pad = (512 - (st.size % 512)) % 512;
        if (pad) yield Buffer.alloc(pad);
      }
    }
  };
  yield* walk('');
  yield Buffer.alloc(1024);
}

/** The whole directory as a .tar.gz Blob (only the compressed bytes are held in memory). */
export async function tarGzDir(root: string): Promise<Blob> {
  const chunks: Buffer[] = [];
  await pipeline(
    Readable.from(tarEntries(root)),
    createGzip({ level: 6 }),
    new Writable({
      write(chunk: Buffer, _enc, cb) {
        chunks.push(chunk);
        cb();
      },
    }),
  );
  return new Blob(chunks, { type: 'application/gzip' });
}
