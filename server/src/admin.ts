import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { climb, levelXp, MAX_LEVEL } from '../../shared/src/career/career.ts';
import { clamp } from '../../shared/src/math.ts';
import { Limiter, plain, Refusal, type Accounts, type Player } from './accounts.ts';
import { ADMIN_PAGE } from './adminPage.ts';
import { body, cookie, COOKIE as PLAYER, fail, ipOf, reply, secure } from './api.ts';
import type { Lobby } from './lobby.ts';

export interface AdminKey { path: string; password: string }
const COOKIE = 'wl_office';
const SESSION_MS = 12 * 3_600_000;
const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** The owner's address and password: from the host's settings, or from a private file when playing at home. */
export function adminKey(env: NodeJS.ProcessEnv, file: string): AdminKey | null {
  let k: Partial<AdminKey> = { path: env.ADMIN_PATH, password: env.ADMIN_PASSWORD };
  if (!k.path && !k.password) try { k = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  const path = (k.path ?? '').trim().replace(/^\/+|\/+$/g, ''), password = (k.password ?? '').trim();
  if (/^[\w-]{16,}$/.test(path) && password.length >= 12) return { path, password };
  console.warn('The owner page is off: its address needs 16 or more letters and digits, and its password 12 or more characters.');
  return null;
}

/** Where the owner's own account finds the page. */
export const OFFICE = 'office';

/**
 * The owner's page. The owner's game account opens it at /office; to everyone else that address, like any other
 * wrong one, gives the ordinary game page. The secret address with its own password is a second way in, if one is set.
 */
export class Admin {
  private readonly sessions = new Map<string, number>();
  private readonly tries: Limiter; private readonly triesAll: Limiter;
  constructor(private readonly key: AdminKey | null, private readonly a: Accounts, private readonly lobby: Lobby, private readonly now: () => number = Date.now) {
    this.tries = new Limiter(6, 15 * 60_000, now); this.triesAll = new Limiter(60, 60 * 60_000, now);
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    const [first = '', ...rest] = path.slice(1).split('/'), what = rest.join('/');
    const owner = first === OFFICE && this.a.isOwner(this.a.who(cookie(req, PLAYER)));
    if (!owner && (!this.key || !same(first, this.key.path))) return false;
    try {
      if (req.method === 'GET' && what === '') {
        const nonce = randomBytes(12).toString('base64');
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff',
          'content-security-policy': `default-src 'none'; img-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        }).end(ADMIN_PAGE.replaceAll('__NONCE__', nonce).replaceAll('__BASE__', `/${first}`));
        return true;
      }
      if (req.method !== 'POST') return false;
      const b = await body(req);
      if (what === 'in' && !owner) this.enter(req, res, b);
      else {
        const t = cookie(req, COOKIE) ?? '', until = this.sessions.get(t) ?? 0;
        if (!owner && until < this.now()) { this.sessions.delete(t); throw new Refusal('Enter the password again.', 401); }
        if (what === 'out') { this.sessions.delete(t); reply(res, 200, {}); }
        else if (what === 'data') reply(res, 200, this.data());
        else if (what === 'do') reply(res, 200, await this.act(b));
        else throw new Refusal('Unknown request.', 404);
      }
    } catch (e) { fail(res, e); }
    return true;
  }

  private enter(req: IncomingMessage, res: ServerResponse, b: Record<string, unknown>) {
    const ip = ipOf(req);
    if (this.tries.blocked(ip) || this.triesAll.blocked('all')) throw new Refusal('Too many tries. Wait fifteen minutes.', 429);
    if (typeof b.password !== 'string' || !same(b.password, this.key!.password)) { this.tries.hit(ip); this.triesAll.hit('all'); throw new Refusal('Wrong password.', 401); }
    for (const [t, until] of this.sessions) if (until < this.now()) this.sessions.delete(t);
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(token, this.now() + SESSION_MS);
    reply(res, 200, {}, { 'set-cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/${this.key!.path}; Max-Age=${SESSION_MS / 1000}${secure(req)}` });
  }

  private data() {
    const { a } = this, here = a.online(), on = new Set(here.map((h) => h.player));
    return {
      now: this.now(), storage: a.store.kind, ready: a.store.ready, trouble: a.store.trouble,
      online: here.map((h) => ({ player: h.player, guest: h.guest.slice(0, 6), where: h.where, since: h.since, playMs: h.playMs })),
      rooms: this.lobby.all().map((r) => ({ ...r.listing(), open: r.config.open })),
      players: a.players().map((p) => ({ id: p.id, name: p.name, ...climb(p.xp), xp: p.xp, money: p.money, races: p.races, wins: p.wins, podiums: p.podiums, onlineWins: p.onlineWins, playMs: p.playMs, created: p.created, seen: p.seen, photo: p.photo, banned: p.banned, online: on.has(p.id) })),
      feedback: a.feedback().map(({ guest: _, told: __, ...f }) => f).sort((x, y) => y.at - x.at),
    };
  }

  /** Deleting the owner's account would let anyone sign up under its name and get in. */
  private spare(p: Player) { if (this.a.isOwner(p)) throw new Refusal('This is your own account.'); }

  private async act(b: Record<string, unknown>) {
    const { a } = this, num = (v: unknown) => { const n = Number(v); if (v === '' || v === null || !Number.isFinite(n)) throw new Refusal('That needs a number.'); return n; };
    const p = typeof b.id === 'string' ? a.player(b.id) : undefined, who = () => { if (!p) throw new Refusal('That player no longer exists.', 404); return p; };
    switch (b.do) {
      case 'give': { const n = Math.round(num(b.value)); a.setMoney(who(), who().money + n); if (b.tell === true && n) a.notify(who(), n > 0 ? 'You received prize money' : 'Prize money was taken back', `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('en')} credits`); break; }
      case 'money': a.setMoney(who(), num(b.value)); break;
      case 'xp': a.setXp(who(), num(b.value)); break;
      case 'level': a.setXp(who(), levelXp(clamp(Math.round(num(b.value)), 1, MAX_LEVEL))); break;
      case 'races': who().races = clamp(Math.round(num(b.value)), 0, 1e9); a.save(who()); break;
      case 'wins': who().wins = clamp(Math.round(num(b.value)), 0, 1e9); a.save(who()); break;
      case 'message': { const t = plain(b.text, 500); if (!t) throw new Refusal('Write a message first.'); a.notify(who(), 'Message from the Wetline team', t); break; }
      case 'everyone': { const t = plain(b.text, 500); if (!t) throw new Refusal('Write a message first.'); for (const q of a.players()) a.notify(q, 'News from the Wetline team', t); break; }
      case 'password': await a.setPassword(who(), b.value); who().sessions = []; a.save(who()); break;
      case 'picture': a.setPhoto(who(), null); break;
      case 'ban': this.spare(who()); a.ban(who(), true); break;
      case 'unban': a.ban(who(), false); break;
      case 'erase': this.spare(who()); a.erase(who()); break;
      case 'read': a.read(String(b.id), plain(b.text, 500)); break;
      case 'drop': a.store.remove('feedback', String(b.id)); break;
      case 'close': this.lobby.shut(String(b.id)); break;
      default: throw new Refusal('Unknown action.');
    }
    await a.store.flush().catch(() => { throw new Refusal('Done, but it could not be saved yet. It will be tried again.', 503); });
    return this.data();
  }
}
