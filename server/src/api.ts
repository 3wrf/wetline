import type { IncomingMessage, ServerResponse } from 'node:http';
import { nameKey, Refusal, type Accounts, type Player } from './accounts.ts';

export const COOKIE = 'wetline_session';
const MAX_BODY = 120_000;

/** The visitor's address. Behind the host's proxy only the header it sets itself can be believed. */
export function ipOf(req: IncomingMessage) {
  const h = process.env.RENDER ? req.headers['cf-connecting-ip'] : undefined;
  return (Array.isArray(h) ? h[0] : h) ?? req.socket.remoteAddress ?? '';
}
export function cookie(req: IncomingMessage, name: string) {
  for (const c of (req.headers.cookie ?? '').split(';')) { const i = c.indexOf('='); if (c.slice(0, i).trim() === name) return c.slice(i + 1).trim(); }
  return undefined;
}
export const secure = (req: IncomingMessage) => (req.headers['x-forwarded-proto'] ?? '').toString().startsWith('https') ? '; Secure' : '';
export function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }).end(JSON.stringify(body));
}
/** Read a JSON request. Only our own pages can send one: other sites cannot set this content type without asking first. */
export async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json') || req.headers['sec-fetch-site'] === 'cross-site') throw new Refusal('Not allowed.', 403);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) { size += c.length; if (size > MAX_BODY) throw new Refusal('That is too large.', 413); parts.push(c); }
  try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* falls through */ }
  throw new Refusal('That request could not be read.');
}
export function fail(res: ServerResponse, e: unknown) {
  if (res.headersSent) return void res.destroy();
  if (e instanceof Refusal) return reply(res, e.status, { error: e.message }, e.status === 413 ? { connection: 'close' } : {});
  console.error(e);
  reply(res, 500, { error: 'Something went wrong on the server. Try again.' });
}
const guestId = (v: unknown) => (typeof v === 'string' && /^[\w-]{8,40}$/.test(v) ? v : 'unknown');

/** Everything a signed-in driver, or a guest, asks for over plain HTTP. True when it answered. */
export async function playerApi(req: IncomingMessage, res: ServerResponse, path: string, a: Accounts): Promise<boolean> {
  if (!path.startsWith('/api/')) return false;
  const token = cookie(req, COOKIE), p = a.who(token), get = req.method === 'GET', what = path.slice(5);
  const session = (t: string, days = 90) => ({ 'set-cookie': `${COOKIE}=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${days * 86400}${secure(req)}` });
  const mine = (): Player => { if (!p) throw new Refusal('Log in first.', 401); return p; };

  if (get) {
    if (what === 'me') return reply(res, 200, { me: p && a.me(p), ready: a.store.ready }), true;
    if (what === 'friends') return reply(res, 200, a.circle(mine())), true;
    if (what.startsWith('player/')) {
      const q = a.player(nameKey(what.slice(7)));
      if (!q || q.banned) throw new Refusal('There is no driver with that name.', 404);
      return reply(res, 200, a.page(q)), true;
    }
    if (what.startsWith('photo/')) {
      const f = a.photo(what.slice(6));
      if (!f) throw new Refusal('No picture.', 404);
      res.writeHead(200, { 'content-type': f.type, 'content-length': f.data.length, 'cache-control': 'public, max-age=604800', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" }).end(f.data);
      return true;
    }
    return false;
  }
  if (req.method !== 'POST') return false;
  const b = await body(req), ip = ipOf(req), guest = guestId(b.guest);
  switch (what) {
    case 'signup': case 'login': {
      const r = what === 'signup' ? await a.signUp(b.name, b.password, ip) : await a.logIn(b.name, b.password, ip);
      a.leave(null, guest);
      reply(res, 200, { me: a.me(r.player) }, session(r.token));
      return true;
    }
    case 'logout': if (p) { a.leave(p, guest); a.logOut(token); } reply(res, 200, { me: null }, session('', 0)); return true;
    case 'password': { const t = await a.changePassword(mine(), b.old, b.next); reply(res, 200, { ok: true }, session(t)); return true; }
    case 'dress': a.dress(mine(), b); if ('picture' in b) a.setPhoto(mine(), b.picture); reply(res, 200, { me: a.me(mine()) }); return true;
    case 'beat':
      a.got(p, guest, b.got);
      a.beat(p, guest, b.where, b.active === true);
      reply(res, 200, { me: p && a.me(p), notices: a.notices(p, guest), ready: a.store.ready });
      return true;
    case 'bye': a.leave(p, guest); reply(res, 200, {}); return true;
    case 'friends/add': a.befriend(mine(), b.name); reply(res, 200, a.circle(mine())); return true;
    case 'friends/remove': a.unfriend(mine(), b.id); reply(res, 200, a.circle(mine())); return true;
    case 'friends/invite': a.invite(mine(), b.id); reply(res, 200, {}); return true;
    case 'race/start': reply(res, 200, { ticket: a.startSolo(mine(), b) }); return true;
    case 'race/finish': reply(res, 200, a.finishSolo(mine(), b)); return true;
    case 'feedback': a.write(p, guest, b, ip); reply(res, 200, { ok: true }); return true;
  }
  return false;
}
