import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import {
  climb, DEFAULT_LOOK, EMBLEMS, FEEDBACK_KINDS, levelOf, MAX_FRIENDS, MAX_XP, NAME_RULE, PASSWORD_MIN, reward, SHOWCASE_SLOTS,
  type Card, type Circle, type FeedbackKind, type Friend, type Look, type Me, type Notice, type PublicPage, type Reward, type Showcase, type SoloRace,
} from '../../shared/src/career/career.ts';
import { MAX_PLAYERS } from '../../shared/src/constants.ts';
import { clamp } from '../../shared/src/math.ts';
import type { ResultRow, RoomConfig } from '../../shared/src/net/protocol.ts';
import { loadTrack } from '../../shared/src/track/track.ts';
import { getTrackDef, isTrackId } from '../../shared/src/track/tracks.ts';
import { cleanBuild } from '../../shared/src/vehicle/build.ts';
import { CARS, getCar, GIFT, isCarId, isPaint } from '../../shared/src/vehicle/cars.ts';
import type { Store } from './store.ts';

export interface Player {
  id: string; name: string; salt: string; hash: string; sessions: { h: string; at: number }[];
  created: number; seen: number; playMs: number;
  xp: number; money: number; races: number; wins: number; podiums: number; onlineWins: number;
  look: Look; photo: number; showcase: (Showcase | null)[]; garage: Me['garage']; notices: Notice[]; banned: boolean;
  /** Ids of friends, of those who asked, and of those this player asked. Missing on accounts older than friends. */
  friends?: string[]; asks?: string[]; sent?: string[];
}
export interface Feedback { id: string; at: number; kind: FeedbackKind; text: string; player: string | null; guest: string; name: string; where: string; seenAt: number; reply: string; /** A guest has been told it was read. */ told: boolean }
interface Photo { id: string; type: string; data: string }
export interface Presence { key: string; player: string | null; guest: string; where: string; since: number; last: number; playMs: number }

/** An answer the player should read. */
export class Refusal extends Error { constructor(message: string, readonly status = 400) { super(message); } }

const SESSION_MS = 90 * 86_400_000;
const ONLINE_MS = 80_000;
const INVITE_MS = 5 * 60_000;
export const HERE = ['Menu', 'Race', 'Free ride', 'Online', 'Garage', 'Away'] as const;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const uid = () => randomBytes(9).toString('base64url');
export const nameKey = (n: string) => n.normalize('NFKC').toLowerCase();
export const plain = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[^\P{C}\n]/gu, '').trim().slice(0, max) : '');

let hashing: Promise<unknown> = Promise.resolve();
/** Slow on purpose, so one at a time: a burst of sign-ins must not take the race server's memory. */
function hashPassword(password: string, salt: string): Promise<Buffer> {
  const run = hashing.then(() => new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? no(e) : ok(k)))));
  hashing = run.catch(() => {});
  return run;
}

/** Counts tries per key in a sliding window. */
export class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {}
  blocked(key: string) { return this.recent(key).length >= this.max; }
  hit(key: string) { const l = this.recent(key); l.push(this.now()); this.hits.set(key, l); if (this.hits.size > 5000) for (const k of [...this.hits.keys()]) if (!this.recent(k).length) this.hits.delete(k); }
  clear(key: string) { this.hits.delete(key); }
  private recent(key: string) { const from = this.now() - this.windowMs; return (this.hits.get(key) ?? []).filter((t) => t > from); }
}

/** Players, their progress, who is here, and what they have written to the owner. */
export class Accounts {
  readonly here = new Map<string, Presence>();
  private readonly tokens = new Map<string, string>();
  private readonly tickets = new Map<string, { player: string; race: SoloRace; at: number }>();
  private readonly failsByIp: Limiter; private readonly failsByName: Limiter; private readonly signups: Limiter; private readonly letters: Limiter; private readonly asking: Limiter; private readonly calling: Limiter;
  private readonly invites = new Map<string, { id: string; from: string; code: string; at: number }[]>();
  /** The online room a player sits in. The race server knows. */
  roomOf: (id: string) => Friend['room'] = () => null;
  /** A player was banned or removed: whoever holds their connection should close it. */
  onShut: (id: string) => void = () => {};

  /** The username whose account opens the owner's page, set on the host and never by the game. */
  private readonly owner: string;
  isOwner(p: Player | null) { return !!p && !!this.owner && p.id === this.owner; }

  constructor(readonly store: Store, private readonly now: () => number = Date.now, owner = '') {
    this.owner = nameKey(owner.trim());
    this.failsByIp = new Limiter(20, 10 * 60_000, now); this.failsByName = new Limiter(10, 10 * 60_000, now);
    this.signups = new Limiter(10, 60 * 60_000, now); this.letters = new Limiter(6, 10 * 60_000, now);
    this.asking = new Limiter(30, 10 * 60_000, now); this.calling = new Limiter(40, 10 * 60_000, now);
    store.onLoad = (kind, id) => { if (kind === 'player') this.index(id); };
  }
  private index(id: string) { const p = this.player(id); for (const [h, who] of this.tokens) if (who === id) this.tokens.delete(h); for (const s of p?.sessions ?? []) this.tokens.set(s.h, id); }

  player(id: string) { return this.store.get<Player>('player', id); }
  players() { return this.store.all<Player>('player'); }
  save(p: Player, later = false) { this.store.put('player', p, later); }
  private open() { if (!this.store.ready) throw new Refusal('Accounts are still waking up. Try again in a few seconds.', 503); }

  // --- Signing in ------------------------------------------------------------

  async signUp(name: unknown, password: unknown, ip: string) {
    this.open();
    const n = typeof name === 'string' ? name.trim().normalize('NFKC') : '';
    if (!NAME_RULE.test(n)) throw new Refusal('A username has 3 to 16 letters or numbers, without spaces.');
    const pass = this.checkPassword(password), id = nameKey(n);
    if (this.player(id)) throw new Refusal('That username is taken. Pick another one.', 409);
    if (this.signups.blocked(ip)) throw new Refusal('Too many new accounts from here. Try again in an hour.', 429);
    this.signups.hit(ip);
    const salt = randomBytes(16).toString('hex'), hash = (await hashPassword(pass, salt)).toString('hex');
    // Someone may have taken it while we were hashing.
    if (this.player(id)) throw new Refusal('That username is taken. Pick another one.', 409);
    const now = this.now();
    const p: Player = { id, name: n, salt, hash, sessions: [], created: now, seen: now, playMs: 0, xp: 0, money: 0, races: 0, wins: 0, podiums: 0, onlineWins: 0, look: { ...DEFAULT_LOOK }, photo: 0, showcase: Array(SHOWCASE_SLOTS).fill(null), garage: null, notices: [{ id: uid(), at: now, title: `${getCar(GIFT).name} is yours`, text: 'A gift for joining. It is waiting for you in the garage.' }], banned: false };
    this.save(p);
    const token = this.begin(p);
    try { await this.store.flush(); } catch { this.store.remove('player', id); this.index(id); throw new Refusal('The account could not be saved. Try again in a moment.', 503); }
    return { player: p, token };
  }
  private checkPassword(v: unknown) {
    if (typeof v !== 'string' || v.length < PASSWORD_MIN) throw new Refusal(`A password needs at least ${PASSWORD_MIN} characters.`);
    if (v.length > 100) throw new Refusal('That password is too long.');
    return v;
  }
  private async matches(p: Player | undefined, password: string) {
    // Hash even when nobody has that name, so the time taken does not give it away.
    const got = await hashPassword(password, p?.salt ?? 'nobody');
    return !!p && timingSafeEqual(got, Buffer.from(p.hash, 'hex'));
  }
  async logIn(name: unknown, password: unknown, ip: string) {
    this.open();
    const id = typeof name === 'string' ? nameKey(name.trim()).slice(0, 40) : '';
    if (this.failsByIp.blocked(ip) || this.failsByName.blocked(id)) throw new Refusal('Too many tries. Wait ten minutes and try again.', 429);
    const p = this.player(id);
    if (!(await this.matches(p, typeof password === 'string' ? password.slice(0, 100) : ''))) {
      this.failsByIp.hit(ip); this.failsByName.hit(id);
      throw new Refusal('That username and password do not match.', 401);
    }
    if (p!.banned) throw new Refusal('This account has been closed.', 403);
    this.failsByName.clear(id);
    return { player: p!, token: this.begin(p!) };
  }
  private begin(p: Player) {
    const token = randomBytes(32).toString('base64url'), h = sha(token);
    p.sessions = [...p.sessions.filter((s) => s.at > this.now() - SESSION_MS), { h, at: this.now() }].slice(-6);
    this.save(p); this.index(p.id);
    return token;
  }
  who(token: string | undefined): Player | null {
    if (!token) return null;
    const h = sha(token), p = this.player(this.tokens.get(h) ?? ''), s = p?.sessions.find((x) => x.h === h);
    return p && s && !p.banned && s.at > this.now() - SESSION_MS ? p : null;
  }
  logOut(token: string | undefined) {
    const p = this.who(token);
    if (!p) return;
    p.sessions = p.sessions.filter((s) => s.h !== sha(token!));
    this.save(p); this.index(p.id);
  }
  async changePassword(p: Player, old: unknown, next: unknown) {
    const pass = this.checkPassword(next);
    if (this.failsByName.blocked(p.id)) throw new Refusal('Too many tries. Wait ten minutes and try again.', 429);
    if (!(await this.matches(p, typeof old === 'string' ? old.slice(0, 100) : ''))) { this.failsByName.hit(p.id); throw new Refusal('Your current password is not right.', 401); }
    return this.setPassword(p, pass);
  }
  /** Signs every device out and returns a fresh session. */
  async setPassword(p: Player, next: unknown) {
    const pass = this.checkPassword(next);
    p.salt = randomBytes(16).toString('hex');
    p.hash = (await hashPassword(pass, p.salt)).toString('hex');
    p.sessions = [];
    return this.begin(p);
  }

  // --- What others see -------------------------------------------------------

  card(p: Player): Card { return { id: p.id, name: p.name, level: levelOf(p.xp), look: p.look, photo: p.photo }; }
  page(p: Player): PublicPage { return { ...this.card(p), xp: p.xp, races: p.races, wins: p.wins, podiums: p.podiums, onlineWins: p.onlineWins, playMs: p.playMs, since: p.created, showcase: p.showcase }; }
  me(p: Player): Me { return { ...this.page(p), money: p.money, garage: p.garage, ...(this.isOwner(p) && { office: '/office' }) }; }

  dress(p: Player, b: { look?: unknown; showcase?: unknown; garage?: unknown }) {
    if (b.look && typeof b.look === 'object') {
      const l = b.look as Partial<Look>;
      p.look = { emblem: EMBLEMS.find((e) => e === l.emblem) ?? p.look.emblem, color: isPaint(l.color) ? l.color.toLowerCase() : p.look.color };
    }
    if (Array.isArray(b.showcase)) p.showcase = Array.from({ length: SHOWCASE_SLOTS }, (_, i) => { const s = (b.showcase as unknown[])[i] as Partial<Showcase> | null; return s && isCarId(s.car) ? { car: s.car, build: cleanBuild(s.car, s.build) } : null; });
    if (b.garage && typeof b.garage === 'object') {
      const g = b.garage as { at?: unknown; car?: unknown; builds?: Record<string, unknown> }, builds: Record<string, unknown> = {};
      for (const c of CARS) if (g.builds?.[c.id]) builds[c.id] = cleanBuild(c.id, g.builds[c.id]);
      p.garage = { at: clamp(Number(g.at) || 0, 0, this.now()), car: isCarId(g.car) ? g.car : CARS[0]!.id, builds };
    }
    this.save(p);
  }

  /** A small JPEG, PNG or WebP. Checked by its first bytes, never by what it claims to be. */
  setPhoto(p: Player, data: unknown) {
    if (data === null) { p.photo = 0; this.store.remove('photo', p.id); return this.save(p); }
    const raw = Buffer.from(typeof data === 'string' && data.length < 90_000 ? data.replace(/^data:[^,]*,/, '') : '', 'base64');
    const type = raw.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : raw.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png' : raw.subarray(0, 4).toString() === 'RIFF' && raw.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
    if (!type || raw.length > 60_000) throw new Refusal('That picture could not be used. Try a JPEG or PNG.');
    this.store.put('photo', { id: p.id, type, data: raw.toString('base64') } as Photo);
    p.photo = Math.max(this.now(), p.photo + 1);
    this.save(p);
  }
  photo(id: string) { const f = this.store.get<Photo>('photo', id); return f && this.player(id)?.photo ? { type: f.type, data: Buffer.from(f.data, 'base64') } : null; }

  // --- Races -----------------------------------------------------------------

  private pay(p: Player, r: Reward, place: number, field: number, online: boolean) {
    const before = levelOf(p.xp);
    p.xp = Math.min(MAX_XP, p.xp + r.xp); p.money += r.money; p.races++;
    if (field > 1 && place === 1) { p.wins++; if (online) p.onlineWins++; }
    if (field > 3 && place <= 3) p.podiums++;
    this.save(p);
    return { ...r, before, me: this.me(p) };
  }
  /** An online race the server refereed itself. Returns what each player at the table earned. */
  finishOnline(rows: readonly ResultRow[], config: RoomConfig, who: (id: number) => string | undefined) {
    const humans = new Set(rows.filter((r) => !r.bot).map((r) => who(r.id) ?? r.id)).size, lapM = loadTrack(config.track).length, paid = new Map<number, ReturnType<Accounts['pay']>>(), once = new Set<string>();
    rows.forEach((r, i) => {
      const id = r.bot ? undefined : who(r.id), p = id ? this.player(id) : undefined;
      if (!p || !r.timeMs || once.has(p.id)) return;
      once.add(p.id);
      paid.set(r.id, this.pay(p, reward({ place: i + 1, field: rows.length, humans, laps: config.laps, lapM, botSkill: config.botSkill }), i + 1, rows.length, humans > 1));
    });
    return paid;
  }
  /** Solo races run on the player's own computer. A ticket ties the result to a real start and a believable time. */
  startSolo(p: Player, c: Partial<SoloRace>) {
    if (!isTrackId(c.track) || getTrackDef(c.track).free) throw new Refusal('There is no such race.');
    for (const [k, t] of this.tickets) if (t.player === p.id || t.at < this.now() - 3 * 3_600_000) this.tickets.delete(k);
    const int = (v: unknown, lo: number, hi: number) => clamp(Math.round(Number(v) || 0), lo, hi), ticket = uid();
    this.tickets.set(ticket, { player: p.id, at: this.now(), race: { track: c.track, laps: int(c.laps, 1, 20), bots: int(c.bots, 0, MAX_PLAYERS - 1), botSkill: clamp(Number(c.botSkill) || 0, 0, 1) } });
    return ticket;
  }
  finishSolo(p: Player, b: { ticket?: unknown; place?: unknown; timeMs?: unknown }) {
    const t = typeof b.ticket === 'string' ? this.tickets.get(b.ticket) : undefined;
    if (!t || t.player !== p.id) throw new Refusal('This race was already counted.', 409);
    this.tickets.delete(b.ticket as string);
    const lapM = loadTrack(t.race.track).length, time = Number(b.timeMs), field = t.race.bots + 1, place = Number(b.place);
    // No car here averages 72 m/s over a lap, and a race cannot take less time than has passed.
    if (!(time >= (t.race.laps * lapM) / 0.072) || this.now() - t.at < time - 3000 || !Number.isInteger(place) || place < 1 || place > field) throw new Refusal('That result does not add up, so it was not counted.', 422);
    return this.pay(p, reward({ place, field, humans: 1, laps: t.race.laps, lapM, botSkill: t.race.botSkill }), place, field, false);
  }

  // --- Who is here -----------------------------------------------------------

  beat(p: Player | null, guest: string, where: unknown, active: boolean) {
    const now = this.now(), key = p ? p.id : `?${guest}`, was = this.here.get(key), gap = was ? now - was.last : 0;
    const add = active && was ? Math.min(gap, 45_000) : 0;
    this.here.set(key, { key, player: p?.id ?? null, guest, where: HERE.find((h) => h === where) ?? 'Menu', since: was && gap < ONLINE_MS ? was.since : now, last: now, playMs: (was && gap < ONLINE_MS ? was.playMs : 0) + add });
    if (p) { this.here.delete(`?${guest}`); p.playMs += add; p.seen = now; if (this.store.ready) this.save(p, true); }
  }
  online() { const from = this.now() - ONLINE_MS; for (const [k, v] of this.here) if (v.last < from) this.here.delete(k); return [...this.here.values()].sort((a, b) => a.since - b.since); }
  leave(p: Player | null, guest: string) { this.here.delete(p ? p.id : `?${guest}`); }

  // --- Friends ---------------------------------------------------------------

  private known(ids: string[] = []) { return ids.map((i) => this.player(i)).filter((q): q is Player => !!q && !q.banned); }
  circle(p: Player): Circle {
    const here = new Map(this.online().map((x) => [x.player, x.where])), room = new Map<string, Friend['room']>();
    const friends = this.known(p.friends).map((q): Friend => { const r = this.roomOf(q.id); room.set(q.id, r); return { ...this.card(q), here: r ? 'Online' : (here.get(q.id) ?? ''), seen: q.seen, room: r }; });
    // A call to a room lasts while the caller is still sitting in it.
    const calls = (this.invites.get(p.id) ?? []).filter((i) => i.at > this.now() - INVITE_MS && room.get(i.from)?.code === i.code);
    if (calls.length) this.invites.set(p.id, calls); else this.invites.delete(p.id);
    return {
      friends: friends.sort((a, b) => Number(!!b.here) - Number(!!a.here) || (a.here ? a.name.localeCompare(b.name) : b.seen - a.seen)),
      asks: this.known(p.asks).map((q) => this.card(q)), sent: this.known(p.sent).map((q) => this.card(q)),
      invites: calls.map((i) => ({ id: i.id, from: this.card(this.player(i.from)!), code: i.code, track: room.get(i.from)!.track })),
    };
  }
  /** Forget everything between two players. */
  private part(p: Player, q: Player) {
    const cut = (x: Player, id: string) => { for (const k of ['friends', 'asks', 'sent'] as const) if (x[k]?.includes(id)) x[k] = x[k].filter((i) => i !== id); };
    cut(p, q.id); cut(q, p.id);
  }
  /** Ask someone to be friends. If they asked first, that settles it. */
  befriend(p: Player, name: unknown) {
    this.open();
    const q = this.player(typeof name === 'string' ? nameKey(name.trim()).slice(0, 40) : '');
    if (this.asking.blocked(p.id)) throw new Refusal('That was a lot of requests. Try again in ten minutes.', 429);
    this.asking.hit(p.id);
    if (!q || q.banned) throw new Refusal('There is no driver with that name. Check the spelling.', 404);
    if (q === p) throw new Refusal('That is you.');
    if (p.friends?.includes(q.id)) throw new Refusal(`${q.name} is already your friend.`, 409);
    if (p.sent?.includes(q.id)) throw new Refusal(`${q.name} has not answered yet.`, 409);
    if ((p.friends?.length ?? 0) + (p.sent?.length ?? 0) >= MAX_FRIENDS) throw new Refusal('Your friend list is full.');
    if ((q.friends?.length ?? 0) >= MAX_FRIENDS || (!p.asks?.includes(q.id) && (q.asks?.length ?? 0) >= MAX_FRIENDS)) throw new Refusal(`${q.name} cannot take more friends right now.`);
    if (p.asks?.includes(q.id)) { this.part(p, q); (p.friends ??= []).push(q.id); (q.friends ??= []).push(p.id); } else { (p.sent ??= []).push(q.id); (q.asks ??= []).push(p.id); }
    this.save(p); this.save(q);
  }
  /** Turn down a request, take one back, or stop being friends. */
  unfriend(p: Player, id: unknown) {
    this.open();
    const q = typeof id === 'string' ? this.player(id) : undefined;
    if (!q || q === p) return;
    this.part(p, q); this.save(p); this.save(q);
  }
  /** They came: those calls are answered. */
  arrived(id: string, code: string) { this.invites.set(id, (this.invites.get(id) ?? []).filter((i) => i.code !== code)); }
  /** Call a friend into the room this player is in. */
  invite(p: Player, id: unknown) {
    const room = this.roomOf(p.id), q = typeof id === 'string' && p.friends?.includes(id) ? this.player(id) : undefined;
    if (!q) throw new Refusal('You can only invite friends.', 403);
    if (!room) throw new Refusal('Open a room first.');
    if (this.calling.blocked(p.id)) throw new Refusal('That was a lot of invites. Try again in ten minutes.', 429);
    this.calling.hit(p.id);
    this.invites.set(q.id, [...(this.invites.get(q.id) ?? []).filter((i) => i.from !== p.id), { id: uid(), from: p.id, code: room.code, at: this.now() }]);
  }

  // --- Letters to and from the owner -------------------------------------------

  notify(p: Player, title: string, text: string) { p.notices = [...p.notices, { id: uid(), at: this.now(), title, text }].slice(-20); this.save(p); }
  notices(p: Player | null, guest: string): Notice[] {
    if (p) return p.notices;
    return this.feedback().filter((f) => !f.player && f.guest === guest && f.seenAt && !f.told).map((f) => ({ id: f.id, at: f.seenAt, ...this.thanks(f) }));
  }
  got(p: Player | null, guest: string, ids: unknown) {
    if (!Array.isArray(ids) || !ids.length) return;
    if (p) { const left = p.notices.filter((n) => !ids.includes(n.id)); if (left.length !== p.notices.length) { p.notices = left; this.save(p); } } else for (const f of this.feedback()) if (f.guest === guest && !f.player && ids.includes(f.id)) { f.told = true; this.store.put('feedback', f); }
  }
  write(p: Player | null, guest: string, b: { kind?: unknown; text?: unknown; where?: unknown }, ip: string) {
    this.open();
    const text = plain(b.text, 2000);
    if (text.length < 3) throw new Refusal('Write a few words first.');
    if (this.letters.blocked(ip)) throw new Refusal('That was a lot of messages. Try again in ten minutes.', 429);
    this.letters.hit(ip);
    const f: Feedback = { id: uid(), at: this.now(), kind: typeof b.kind === 'string' && Object.hasOwn(FEEDBACK_KINDS, b.kind) ? (b.kind as FeedbackKind) : 'idea', text, player: p?.id ?? null, guest, name: p?.name ?? 'Guest', where: plain(b.where, 200), seenAt: 0, reply: '', told: false };
    this.store.put('feedback', f);
    // An open letterbox needs a limit: the oldest letters already read make room.
    const all = this.feedback();
    if (all.length > 2000) this.store.remove('feedback', (all.filter((x) => x.seenAt).sort((a, z) => a.at - z.at)[0] ?? all.sort((a, z) => a.at - z.at)[0]!).id);
    return f;
  }
  feedback() { return this.store.all<Feedback>('feedback'); }
  private thanks(f: Feedback) { const said = f.text.length > 90 ? `${f.text.slice(0, 90)}…` : f.text; return { title: 'Your feedback was read', text: f.reply ? `You wrote: “${said}”\nAnswer: ${f.reply}` : `You wrote: “${said}”\nThank you, it has been seen.` }; }
  /** The owner has read it: tell whoever wrote it. */
  read(id: string, reply: string) {
    const f = this.store.get<Feedback>('feedback', id);
    if (!f) throw new Refusal('That message is gone.', 404);
    f.seenAt = this.now(); f.reply = reply; f.told = false;
    this.store.put('feedback', f);
    const p = f.player ? this.player(f.player) : undefined;
    if (p) { const t = this.thanks(f); this.notify(p, t.title, t.text); }
  }

  // --- For the owner -----------------------------------------------------------

  setXp(p: Player, xp: number) { p.xp = clamp(Math.round(xp), 0, MAX_XP); this.save(p); return climb(p.xp); }
  setMoney(p: Player, money: number) { p.money = clamp(Math.round(money), 0, 1e12); this.save(p); }
  ban(p: Player, on: boolean) { p.banned = on; if (on) { p.sessions = []; this.index(p.id); this.here.delete(p.id); } this.save(p); if (on) this.onShut(p.id); }
  erase(p: Player) { for (const q of this.players()) if (q !== p && (q.friends?.includes(p.id) || q.asks?.includes(p.id) || q.sent?.includes(p.id))) { this.part(q, p); this.save(q); } this.invites.delete(p.id); this.store.remove('photo', p.id); this.store.remove('player', p.id); this.index(p.id); this.here.delete(p.id); this.onShut(p.id); }
}
