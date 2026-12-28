import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '../../shared/src/constants.ts';
import { decode, encodeSnapshot } from '../../shared/src/net/codec.ts';
import type { ClientMessage, Profile, ServerMessage } from '../../shared/src/net/protocol.ts';
import { cleanProfile, type Room } from '../../shared/src/race/room.ts';
import { Lobby } from './lobby.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.flac': 'audio/flac', '.md': 'text/plain; charset=utf-8',
};
const MAX_MESSAGES_PER_SECOND = 90;
/** Beyond this much unsent data a client is too slow; drop snapshots, which are replaceable. */
const MAX_BACKLOG = 64 * 1024;

export interface RunningServer { port: number; lobby: Lobby; close(): Promise<void> }

export function startServer(opts: { port: number; staticDir?: string }): Promise<RunningServer> {
  const lobby = new Lobby(() => Date.now());
  const http = createServer((req, res) => route(req, res, lobby, opts.staticDir));
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096 });
  wss.on('connection', (ws) => connect(ws, lobby));

  const ticker = setInterval(() => lobby.tick(), 1000 / 60);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients as Set<WebSocket & { alive?: boolean }>) {
      if (ws.alive === false) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 10_000);

  return new Promise((ok, fail) => {
    http.once('error', fail);
    http.listen(opts.port, () => {
      const addr = http.address();
      ok({
        port: typeof addr === 'object' && addr ? addr.port : opts.port,
        lobby,
        close: () => new Promise((done) => {
          clearInterval(ticker);
          clearInterval(heartbeat);
          for (const c of wss.clients) c.terminate();
          wss.close(() => http.close(() => done()));
        }),
      });
    });
  });
}

function connect(ws: WebSocket & { alive?: boolean }, lobby: Lobby) {
  let profile: Profile | null = null;
  let room: Room | null = null;
  let id = 0;
  let budget = MAX_MESSAGES_PER_SECOND, refilled = Date.now();
  ws.binaryType = 'arraybuffer';
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => ws.terminate());

  const send = (m: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  const leave = () => {
    if (room) lobby.leave(room, id);
    room = null;
  };
  const enter = (r: Room) => {
    leave();
    room = r;
    id = lobby.join(r, {
      control: send,
      snapshot: (s) => { if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_BACKLOG) ws.send(encodeSnapshot(s)); },
    }, profile);
  };

  ws.on('close', leave);
  ws.on('message', (data, binary) => {
    const now = Date.now();
    budget = Math.min(MAX_MESSAGES_PER_SECOND, budget + ((now - refilled) / 1000) * MAX_MESSAGES_PER_SECOND);
    refilled = now;
    if (--budget < 0) return ws.close(1008, 'Too many messages');

    if (binary) {
      const m = decode(data as ArrayBuffer);
      if (m && 'state' in m) room?.receiveState(id, m.state);
      return;
    }
    let msg: ClientMessage;
    try { msg = JSON.parse(data instanceof ArrayBuffer ? new TextDecoder().decode(data) : String(data)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') return send({ type: 'pong', t: Number(msg.t) || 0, now });
    if (msg.type === 'hello') {
      if (msg.version !== PROTOCOL_VERSION) {
        send({ type: 'error', message: 'This page is out of date. Reload to update it.' });
        return ws.close(1002);
      }
      profile = cleanProfile(msg.profile);
      return send({ type: 'welcome' });
    }
    if (!profile) return;
    switch (msg.type) {
      case 'create': {
        const r = lobby.create(msg.config);
        return r ? enter(r) : send({ type: 'error', message: 'This server is full. Try again in a few minutes.' });
      }
      case 'join': {
        const r = lobby.find(msg.code);
        if (!r) return send({ type: 'error', message: 'No room has that code. Check it and try again.' });
        if (r === room) return;
        if (r.full) return send({ type: 'error', message: 'That room is full.' });
        return enter(r);
      }
      case 'leave':
        leave();
        return send({ type: 'left' });
      case 'profile':
        profile = cleanProfile(msg.profile);
    }
    room?.handle(id, msg);
  });
}

function route(req: IncomingMessage, res: ServerResponse, lobby: Lobby, staticDir?: string) {
  const path = decodePath(req.url);
  if (path === '/api/rooms') return json(res, lobby.list());
  if (path === '/api/health') return json(res, { ok: true });
  if (path === null || !staticDir || (req.method !== 'GET' && req.method !== 'HEAD')) return void res.writeHead(404).end();
  const root = resolve(staticDir);
  let file = resolve(join(root, normalize(path)));
  if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  if (!existsSync(file)) return void res.writeHead(404).end('Client not built. Run: npm run build');
  // Sounds and textures are megabytes: a returning player only asks whether they changed.
  const { mtimeMs, size } = statSync(file), etag = `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
  if (req.headers['if-none-match']?.includes(etag)) return void res.writeHead(304, { etag }).end();
  res.writeHead(200, {
    etag,
    'content-length': size,
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : /[\\/](textures|audio)[\\/]/.test(file) ? 'public, max-age=86400' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

function decodePath(url = '/'): string | null {
  try { return decodeURIComponent(url.split('?')[0]!); } catch { return null; }
}
function json(res: ServerResponse, body: unknown) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}
