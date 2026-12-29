// Saves the small car pictures the menus show. Run this, then `await wetlineDev.pictures('http://localhost:8977')`
// in the console of the game running with `npm run dev`. Stops by itself after two minutes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const dir = new URL('../client/public/cars/pictures/', import.meta.url);
mkdirSync(dir, { recursive: true });
const s = createServer(async (req, res) => {
  const name = /^\/([a-z0-9-]+\.webp)$/.exec(req.url ?? '')?.[1], parts = [];
  for await (const p of req) parts.push(p);
  if (req.method === 'POST' && name) { writeFileSync(new URL(name, dir), Buffer.concat(parts)); console.log(name); }
  res.writeHead(name ? 200 : 404, { 'access-control-allow-origin': 'http://localhost:5180' }).end();
}).listen(8977, '127.0.0.1');
setTimeout(() => { s.closeAllConnections(); s.close(); }, 120_000);
