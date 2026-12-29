import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { adminKey } from './admin.ts';
import { startServer } from './server.ts';
import { fileBackend, postgresBackend } from './store.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const built = /[\\/]dist[\\/]server[\\/]?$/.test(here);
// Hosting platforms set PORT for the one process they run. In development two
// processes run, and PORT belongs to the web client, so only the build reads it.
const port = Number(process.env.WETLINE_PORT ?? (built ? process.env.PORT : undefined) ?? 8790);
const staticDir = fileURLToPath(new URL(built ? '../client' : '../../dist/client', import.meta.url));

const home = process.env.WETLINE_DATA ?? fileURLToPath(new URL('../../data', import.meta.url));
/** With a database the accounts outlive this machine. Without one they are kept in a file beside the game. */
function storage() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) { if (process.env.RENDER) console.warn('No DATABASE_URL: accounts will be lost at the next restart.'); return fileBackend(join(home, 'wetline.json')); }
  const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 15_000 });
  // A sleeping database drops idle connections; the pool opens new ones by itself.
  pool.on('error', (e) => console.warn('Database connection closed:', e.message));
  return postgresBackend(pool);
}
const s = await startServer({ port, staticDir, storage: storage(), admin: adminKey(process.env, join(home, 'owner.json')), owner: process.env.ADMIN_USER });
console.log(`Wetline server on http://localhost:${s.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void s.close().then(() => process.exit(0)));
