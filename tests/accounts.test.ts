import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { climb, FRAMES, frameOf, levelOf, levelXp, MAX_LEVEL, MAX_XP, reward } from '../shared/src/career/career.ts';
import { loadTrack } from '../shared/src/track/track.ts';
import { stockBuild } from '../shared/src/vehicle/build.ts';
import { Accounts, type Player } from '../server/src/accounts.ts';
import { startServer, type RunningServer } from '../server/src/server.ts';
import { type Backend, fileBackend, memoryBackend, postgresBackend, Store } from '../server/src/store.ts';

describe('levels and pay', () => {
  it('climbs from 1 to 100 and stops there', () => {
    expect(levelOf(0)).toBe(1);
    for (let n = 2; n <= MAX_LEVEL; n++) { expect(levelOf(levelXp(n))).toBe(n); expect(levelOf(levelXp(n) - 1)).toBe(n - 1); }
    expect(climb(MAX_XP * 5)).toMatchObject({ level: 100, share: 1 });
    expect(frameOf(9).id).toBe('plain'); expect(frameOf(10).id).toBe('bronze'); expect(frameOf(100).id).toBe('inferno');
    for (const f of FRAMES) expect(frameOf(f.level)).toBe(f);
  });
  it('pays better places, longer races and real rivals more', () => {
    const r = { place: 2, field: 4, humans: 1, laps: 3, lapM: 3000, botSkill: 0.5 };
    for (const better of [{ ...r, place: 1 }, { ...r, laps: 5 }, { ...r, humans: 2 }, { ...r, botSkill: 1 }]) { expect(reward(better).xp).toBeGreaterThan(reward(r).xp); expect(reward(better).money).toBeGreaterThan(reward(r).money); }
    expect(reward({ ...r, place: 4 }).xp).toBeGreaterThan(0);
    expect(reward({ ...r, field: 1, place: 1 }).xp).toBeLessThan(reward({ ...r, place: 3 }).xp);
  });
});

describe('storage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wetline-'));
  let db: PGlite;
  beforeAll(async () => { db = await PGlite.create(); }, 30_000);
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await db.close(); });
  const sql = { query: async (t: string, v?: unknown[]) => ({ rows: (await db.query(t, v)).rows as Record<string, unknown>[] }), end: async () => {} };
  it.each<[string, () => Backend]>([['a file', () => fileBackend(join(dir, 'a.json'))], ['a database', () => postgresBackend(sql)]])('keeps and forgets documents in %s', async (_, make) => {
    const a = new Store(make()); await a.open();
    a.put('player', { id: 'علي', note: `quote ' and "` } as never); a.put('player', { id: 'bo' }); a.put('photo', { id: 'bo' }); a.remove('player', 'bo');
    await a.close();
    const b = new Store(make()); await b.open();
    expect(b.all('player')).toEqual([{ id: 'علي', note: `quote ' and "` }]);
    expect(b.get('photo', 'bo')).toEqual({ id: 'bo' });
    await b.close();
  });
  it('tries again when the database drops out, and keeps the newest version', async () => {
    let down = true; const saved: unknown[] = [];
    const s = new Store({ ...memoryBackend(), save: async (c) => { if (down) throw new Error('gone'); saved.push(...c); } }); await s.open();
    s.put('x', { id: '1', v: 1 } as never);
    await expect(s.flush()).rejects.toThrow('gone');
    down = false; s.put('x', { id: '1', v: 2 } as never); await s.flush();
    expect(saved).toEqual([{ kind: 'x', id: '1', data: { id: '1', v: 2 } }]);
    await s.close();
  });
});

describe('accounts', () => {
  let t = 1_000_000_000, a: Accounts, ada: Player;
  beforeAll(async () => { const s = new Store(memoryBackend()); a = new Accounts(s, () => t); await s.open(); ada = (await a.signUp('Ada', 'test-pass-1', 'ip')).player; });
  it('lets one person have a name, in any alphabet', async () => {
    await expect(a.signUp('ADA', 'other-pass', 'ip')).rejects.toThrow('taken');
    await expect(a.signUp('a b', 'other-pass', 'ip')).rejects.toThrow('letters');
    await expect(a.signUp('<b>x</b>', 'other-pass', 'ip')).rejects.toThrow('letters');
    await expect(a.signUp('Bo_1', '123', 'ip')).rejects.toThrow('at least');
    expect((await a.signUp('عزيز', 'test-pass-2', 'ip')).player.name).toBe('عزيز');
  });
  it('signs in, out, and slows down guessing', async () => {
    const { token } = await a.logIn('aDa', 'test-pass-1', 'ip');
    expect(a.who(token)?.id).toBe('ada'); expect(a.who(`${token}x`)).toBeNull();
    a.logOut(token); expect(a.who(token)).toBeNull();
    for (let i = 0; i < 10; i++) await expect(a.logIn('ada', 'wrong', `ip${i}`)).rejects.toThrow('do not match');
    await expect(a.logIn('ada', 'test-pass-1', 'elsewhere')).rejects.toThrow('Too many');
    t += 11 * 60_000;
    const again = await a.logIn('ada', 'test-pass-1', 'elsewhere');
    await a.setPassword(ada, 'fresh-pass');
    expect(a.who(again.token)).toBeNull();
    expect(JSON.stringify(ada)).not.toContain('fresh-pass');
  });
  it('pays a solo race once, and only a believable one', () => {
    const race = { track: 'foundry', laps: 1, bots: 3, botSkill: 0.5 }, lap = loadTrack('foundry').length, fair = (lap / 45) * 1000;
    let ticket = a.startSolo(ada, race);
    expect(() => a.finishSolo(ada, { ticket, place: 1, timeMs: fair })).toThrow('add up'); // no time has passed
    ticket = a.startSolo(ada, race); t += fair + 5000;
    const r = a.finishSolo(ada, { ticket, place: 1, timeMs: fair });
    expect(r.xp).toBeGreaterThan(0); expect(ada).toMatchObject({ races: 1, wins: 1, podiums: 1, xp: r.xp, money: r.money });
    expect(() => a.finishSolo(ada, { ticket, place: 1, timeMs: fair })).toThrow('already');
    ticket = a.startSolo(ada, race); t += 600_000;
    expect(() => a.finishSolo(ada, { ticket, place: 1, timeMs: 1000 })).toThrow('add up');
    ticket = a.startSolo(ada, race);
    expect(() => a.startSolo(ada, { track: 'longway' })).toThrow();
  });
  it('counts time only while playing', () => {
    const was = ada.playMs;
    a.beat(ada, 'g', 'Race', true); t += 30_000; a.beat(ada, 'g', 'Race', true); t += 30_000; a.beat(ada, 'g', 'Race', false);
    expect(ada.playMs - was).toBe(30_000); expect(a.online()).toHaveLength(1);
    t += 600_000; expect(a.online()).toHaveLength(0);
  });
  it('tells players and guests their feedback was read', () => {
    const f = a.write(ada, '', { kind: 'idea', text: 'More snow' }, 'ip'), g = a.write(null, 'guest-one', { kind: 'nonsense', text: 'Hello there' }, 'ip');
    expect(g.kind).toBe('idea'); expect(a.notices(ada, '').map((n) => n.title)).toEqual(['Larkspur S6 is yours']); a.got(ada, '', [a.notices(ada, '')[0]!.id]);
    a.read(f.id, 'Soon'); a.read(g.id, '');
    expect(a.notices(ada, '')[0]!.text).toContain('Soon'); expect(a.notices(null, 'guest-one')).toHaveLength(1); expect(a.notices(null, 'guest-two')).toHaveLength(0);
    a.got(ada, '', [a.notices(ada, '')[0]!.id]); a.got(null, 'guest-one', [g.id]);
    expect(a.notices(ada, '')).toHaveLength(0); expect(a.notices(null, 'guest-one')).toHaveLength(0);
  });
  it('makes friends only when both want it, and forgets them fully', async () => {
    const bo = (await a.signUp('Boo', 'test-pass-5', 'ip')).player, cy = (await a.signUp('Cyd', 'test-pass-5', 'ip')).player;
    a.befriend(bo, ' CYD ');
    expect(a.circle(bo)).toMatchObject({ friends: [], sent: [{ id: 'cyd' }] }); expect(a.circle(cy)).toMatchObject({ friends: [], asks: [{ id: 'boo' }] });
    expect(() => a.befriend(bo, 'cyd')).toThrow('not answered'); expect(() => a.befriend(bo, 'boo')).toThrow('you'); expect(() => a.befriend(bo, 'nobody')).toThrow('no driver');
    a.unfriend(cy, 'boo'); expect(a.circle(bo).sent).toHaveLength(0);
    a.befriend(bo, 'cyd'); a.befriend(cy, 'boo'); a.beat(cy, '', 'Garage', true);
    expect(a.circle(bo)).toMatchObject({ friends: [{ id: 'cyd', here: 'Garage', room: null }], asks: [], sent: [] }); expect(a.circle(cy)).toMatchObject({ friends: [{ id: 'boo', here: '' }], asks: [], sent: [] });
    expect(JSON.stringify(a.circle(bo))).not.toMatch(/salt|hash|sessions|money/);
    expect(() => a.befriend(cy, 'boo')).toThrow('already'); expect(() => a.invite(bo, 'cyd')).toThrow('Open a room');
    a.befriend(ada, 'boo'); a.erase(bo);
    expect(cy.friends).toEqual([]); expect(ada.sent).toEqual([]);
    await a.signUp('Boo', 'test-pass-6', 'ip'); expect(a.circle(cy).friends).toHaveLength(0);
  });
  it('accepts only real pictures and known cars', () => {
    expect(() => a.setPhoto(ada, Buffer.from('<svg onload=x>').toString('base64'))).toThrow();
    a.setPhoto(ada, `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64')}`);
    expect(a.photo('ada')?.type).toBe('image/png');
    a.dress(ada, { showcase: [{ car: 'zephyr-lm', build: { ...stockBuild('zephyr-lm'), plate: '<HI>' } }, { car: 'nope' }, null, null], look: { emblem: 'bad', color: 'red' } });
    expect(ada.showcase.map((s) => s?.car ?? null)).toEqual(['zephyr-lm', null, null]); expect(ada.showcase[0]!.build.plate).toBe('HI'); expect(ada.look.emblem).toBe('helmet');
  });
});

describe('the owner page', () => {
  const key = { path: 'k'.repeat(24), password: 'only-for-tests-1234' };
  let s: RunningServer, url: string, jar = '';
  beforeAll(async () => { s = await startServer({ port: 0, admin: key }); url = `http://localhost:${s.port}`; });
  afterAll(() => s.close());
  const post = (path: string, body: unknown, cookie = jar) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  it('cannot be told apart from any other address without the key', async () => {
    const wrong = await fetch(`${url}/admin`), other = await fetch(`${url}/${'x'.repeat(24)}`);
    expect([wrong.status, await wrong.text()]).toEqual([other.status, await other.text()]);
    const page = await fetch(`${url}/${key.path}`);
    expect(page.status).toBe(200); expect(page.headers.get('x-robots-tag')).toContain('noindex'); expect(await page.text()).not.toContain('__');
    expect((await post(`/${key.path}/data`, {})).status).toBe(401); expect((await post(`/${key.path}/do`, { do: 'everyone', text: 'x' })).status).toBe(401);
    expect((await post(`/${key.path}/in`, { password: 'wrong' })).status).toBe(401);
  });
  it('gives, takes and shows', async () => {
    const up = await post('/api/signup', { name: 'Cleo', password: 'test-pass-3', guest: 'guest-cleo' }), mine = up.headers.get('set-cookie')!.split(';')[0]!;
    expect(up.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/);
    await post('/api/beat', { guest: 'guest-cleo', where: 'Garage', active: true }, mine);
    await post('/api/feedback', { kind: 'bug', text: 'It broke' }, mine);
    jar = (await post(`/${key.path}/in`, { password: key.password })).headers.get('set-cookie')!.split(';')[0]!;
    const act = async (b: object) => (await (await post(`/${key.path}/do`, b)).json()) as { players: { id: string; level: number; money: number }[]; feedback: { id: string }[]; online: object[]; error?: string };
    let d = await act({ do: 'give', id: 'cleo', value: 5000, tell: true });
    expect(d.online).toMatchObject([{ player: 'cleo', where: 'Garage' }]); expect(JSON.stringify(d)).not.toMatch(/salt|hash|sessions/);
    d = await act({ do: 'give', id: 'cleo', value: -9000 }); expect(d.players[0]!.money).toBe(0);
    d = await act({ do: 'level', id: 'cleo', value: 30 }); expect(d.players[0]!.level).toBe(30);
    expect((await act({ do: 'money', id: 'cleo', value: 'abc' })).error).toBeTruthy();
    await act({ do: 'read', id: d.feedback[0]!.id, text: '' });
    const beat = (await (await post('/api/beat', { where: 'Menu' }, mine)).json()) as { me: { level: number }; notices: { title: string }[] };
    expect(beat.me.level).toBe(30); expect(beat.notices.map((n) => n.title)).toEqual(['Larkspur S6 is yours', 'You received prize money', 'Your feedback was read']);
    await act({ do: 'ban', id: 'cleo' });
    expect((await (await post('/api/beat', {}, mine)).json() as { me: unknown }).me).toBeNull();
    d = await act({ do: 'erase', id: 'cleo' }); expect(d.players).toHaveLength(0);
  });
  it('opens for the owner account alone', async () => {
    const t = await startServer({ port: 0, owner: 'Boss' }), at = `http://localhost:${t.port}`;
    const send = (path: string, body: object, cookie = '') => fetch(at + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const join = async (name: string) => { const r = await send('/api/signup', { name, password: 'test-pass-4' }); return { jar: r.headers.get('set-cookie')!.split(';')[0]!, me: ((await r.json()) as { me: { office?: string } }).me }; };
    const other = await join('Other'), boss = await join('boss'), get = async (jar: string) => (await fetch(`${at}/office`, { headers: { cookie: jar } })).text();
    expect(boss.me.office).toBe('/office'); expect(other.me).not.toHaveProperty('office');
    expect(await (await fetch(`${at}/api/player/boss`)).text()).not.toContain('office');
    expect(await get(boss.jar)).toContain('Office'); expect(await get(other.jar)).not.toContain('Office'); expect(await get('')).not.toContain('Office');
    for (const jar of ['', other.jar]) for (const what of ['data', 'do', 'in']) expect((await send(`/office/${what}`, { do: 'give', id: 'other', value: 9, password: '' }, jar)).status).toBe(404);
    expect((await send('/office/do', { do: 'give', id: 'other', value: 9 }, boss.jar)).status).toBe(200); expect(t.accounts.player('other')!.money).toBe(9);
    for (const what of ['erase', 'ban']) expect((await send('/office/do', { do: what, id: 'boss' }, boss.jar)).status).toBe(400);
    await send('/api/logout', {}, boss.jar); expect((await send('/office/data', {}, boss.jar)).status).toBe(404);
    await t.close();
    const none = await startServer({ port: 0 }); const r = await fetch(`http://localhost:${none.port}/office`); expect(await r.text()).not.toContain('Office'); await none.close();
  });
  it('refuses requests from other sites', async () => {
    expect((await fetch(`${url}/api/logout`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status).toBe(403);
    expect((await fetch(`${url}/api/logout`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: '{}' })).status).toBe(403);
  });
});
