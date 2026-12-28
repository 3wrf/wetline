import { fileURLToPath } from 'node:url';
import { startServer } from './server.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const built = /[\\/]dist[\\/]server[\\/]?$/.test(here);
// Hosting platforms set PORT for the one process they run. In development two
// processes run, and PORT belongs to the web client, so only the build reads it.
const port = Number(process.env.WETLINE_PORT ?? (built ? process.env.PORT : undefined) ?? 8790);
const staticDir = fileURLToPath(new URL(built ? '../client' : '../../dist/client', import.meta.url));

const s = await startServer({ port, staticDir });
console.log(`Wetline server on http://localhost:${s.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void s.close().then(() => process.exit(0)));
