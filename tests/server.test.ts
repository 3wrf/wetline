import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, type RunningServer } from '../server/src/server.ts';
import { PROTOCOL_VERSION } from '../shared/src/constants.ts';
import { stockBuild } from '../shared/src/vehicle/build.ts';
import { decode, encodeState } from '../shared/src/net/codec.ts';
import type { ClientMessage, NetCar, ServerMessage, Snapshot } from '../shared/src/net/protocol.ts';
import type { Circle } from '../shared/src/career/career.ts';
import { loadTrack } from '../shared/src/track/track.ts';

let server: RunningServer;
beforeAll(async () => { server = await startServer({ port: 0 }); });
afterAll(() => server.close());

class Client {
  log: ServerMessage[] = []; snaps: Snapshot[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.binaryType = 'arraybuffer';
    ws.on('message', (d, bin) => {
      if (!bin) return void this.log.push(JSON.parse(new TextDecoder().decode(d as ArrayBuffer)));
      const m = decode(d as ArrayBuffer);
      if (m && 'snapshot' in m) this.snaps.push(m.snapshot);
    });
  }
  static async open(name: string, car: string, guest = false) {
    const up = guest ? null : await fetch(`http://localhost:${server.port}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password: 'test-pass' }) });
    const c = new Client(new WebSocket(`ws://localhost:${server.port}/ws`, { headers: up ? { cookie: up.headers.get('set-cookie')!.split(';')[0]! } : {} }));
    await new Promise((ok, no) => { c.ws.once('open', ok); c.ws.once('error', no); });
    c.send({ type: 'hello', version: PROTOCOL_VERSION, profile: { name, car, build: { ...stockBuild(car), paint: '#334455' } } });
    await c.wait('welcome');
    return c;
  }
  send(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }
  async wait<T extends ServerMessage['type']>(type: T, ok: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
    for (let i = 0; i < 400; i++) {
      const m = this.log.find((x) => x.type === type && ok(x as never));
      if (m) return m as Extract<ServerMessage, { type: T }>;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`no ${type}`);
  }
}

it('lets two players meet in a room, race, and see each other move', async () => {
  const a = await Client.open('Ada', 'zephyr-lm'), b = await Client.open('Bob', 'kestrel-r');
  a.send({ type: 'create', config: { track: 'foundry', laps: 1, bots: 0 } });
  const code = (await a.wait('room')).room.code;
  const listed = (await (await fetch(`http://localhost:${server.port}/api/rooms`)).json()) as { code: string }[];
  expect(listed.map((r) => r.code)).toContain(code);
  b.send({ type: 'join', code: code.toLowerCase() });
  const you = (await b.wait('joined')).you;
  const full = await a.wait('room', (m) => m.room.entrants.length === 2);
  expect(full.room.entrants.map((e) => [e.name, e.car])).toEqual([['Ada', 'zephyr-lm'], ['Bob', 'kestrel-r']]);

  a.send({ type: 'start' });
  const race = (await b.wait('room', (m) => m.room.phase === 'racing')).room;
  await new Promise((r) => setTimeout(r, race.startAt - Date.now() + 60));
  const t = loadTrack('foundry'), slot = race.entrants.find((e) => e.id === you)!.slot, s0 = 130 - 6 - slot * 7.5;
  for (let i = 1; i <= 10; i++) {
    const p = t.at(s0 + i), n: NetCar = { id: 99, t: Date.now(), x: p.x, z: p.z, yaw: p.yaw, vf: 30, vl: 0, yawRate: 0, steer: 0, slip: 0, flags: 2, distance: 0 };
    b.ws.send(encodeState(n));
    await new Promise((r) => setTimeout(r, 33));
  }
  await new Promise((r) => setTimeout(r, 80));
  const seen = a.snaps.at(-1)!.cars.find((c) => c.id === you)!; // the forged id 99 is ignored
  const want = t.at(s0 + 10);
  expect(Math.hypot(seen.x - want.x, seen.z - want.z)).toBeLessThan(0.1);
  expect(seen.flags & 2).toBe(2);
  expect(a.snaps.at(-1)!.cars.some((c) => c.id === 99)).toBe(false);

  b.ws.close();
  await a.wait('room', (m) => m.room.phase === 'racing' && m.room.entrants.length === 1);
  a.ws.close();
  await new Promise((r) => setTimeout(r, 100));
  expect(server.lobby.list()).toHaveLength(0);
}, 15_000);

it('answers bad input without falling over', async () => {
  const c = await Client.open('Cyd', 'nope');
  c.ws.send('not json'); c.ws.send('null'); c.ws.send(new Uint8Array(500));
  c.send({ type: 'join', code: 'ZZZZ' });
  expect((await c.wait('error')).message).toMatch(/No room/);
  const base = `http://localhost:${server.port}`;
  expect((await fetch(`${base}/..%2f..%2fpackage.json`)).status).toBe(404);
  expect((await fetch(`${base}/api/health`)).status).toBe(200);
  c.ws.close();
});

it('keeps guests out of online rooms and pays those who race there', async () => {
  const g = await Client.open('Ada', 'kestrel-r', true);
  g.send({ type: 'create', config: {} });
  expect((await g.wait('error')).message).toMatch(/Log in/);
  const a = await Client.open('Dina', 'kestrel-r'), b = await Client.open('Eli', 'kestrel-r');
  a.send({ type: 'create', config: { track: 'foundry', laps: 1, bots: 0 } });
  const room = (await a.wait('room')).room;
  // A forged name does not stick.
  a.send({ type: 'profile', profile: { name: 'Eli', car: 'zephyr-lm', build: stockBuild('zephyr-lm') } });
  expect((await a.wait('room', (m) => m.room.entrants[0]!.car === 'zephyr-lm')).room.entrants[0]).toMatchObject({ name: 'Dina', who: { id: 'dina', level: 1 } });
  b.send({ type: 'join', code: room.code });
  await a.wait('room', (m) => m.room.entrants.length === 2);
  const live = server.lobby.find(room.code)!, ids = live.state().entrants.map((e) => e.id);
  live.onResults!([{ id: ids[1]!, name: '', car: '', bot: false, timeMs: 90_000, bestLapMs: 0, laps: 1 }, { id: ids[0]!, name: '', car: '', bot: false, timeMs: 0, bestLapMs: 0, laps: 0 }]);
  const paid = await b.wait('reward');
  expect(paid.me).toMatchObject({ name: 'Eli', wins: 1, onlineWins: 1, races: 1, money: paid.money });
  await new Promise((r) => setTimeout(r, 60));
  expect(a.log.some((m) => m.type === 'reward')).toBe(false);
  for (const c of [a, b, g]) c.ws.close();
}, 15_000);

it('shows friends the room a player is in and lets them be called there', async () => {
  const open = async (name: string) => {
    const r = await fetch(`http://localhost:${server.port}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password: 'test-pass' }) }), cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    const ws = new WebSocket(`ws://localhost:${server.port}/ws`, { headers: { cookie } });
    await new Promise((ok) => ws.once('open', ok));
    ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, profile: { name, car: 'kestrel-r', build: stockBuild('kestrel-r') } }));
    const call = async (what: string, b?: object) => { const x = await fetch(`http://localhost:${server.port}/api/friends${what}`, b ? { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) } : { headers: { cookie } }); return { status: x.status, ...((await x.json()) as Partial<Circle>) }; };
    return { ws, call };
  };
  const f = await open('Fay'), g = await open('Gus'), n = await open('Nia');
  expect((await fetch(`http://localhost:${server.port}/api/friends`)).status).toBe(401);
  await f.call('/add', { name: 'Gus' }); await g.call('/add', { name: 'Fay' });
  f.ws.send(JSON.stringify({ type: 'create', config: { track: 'foundry', open: false } }));
  await new Promise((r) => setTimeout(r, 100));
  const room = (await g.call('')).friends![0]!.room!;
  expect(room).toMatchObject({ track: 'foundry', full: false, racing: false }); expect(server.lobby.find(room.code)).toBeTruthy();
  expect((await n.call('')).friends).toHaveLength(0); expect((await n.call('/invite', { id: 'gus' })).status).toBe(403); expect((await f.call('/invite', { id: 'nia' })).status).toBe(403);
  expect((await f.call('/invite', { id: 'gus' })).status).toBe(200);
  expect((await g.call('')).invites).toMatchObject([{ from: { id: 'fay' }, code: room.code, track: 'foundry' }]);
  g.ws.send(JSON.stringify({ type: 'join', code: room.code })); await new Promise((r) => setTimeout(r, 100));
  g.ws.send(JSON.stringify({ type: 'leave' })); expect((await g.call('')).invites).toHaveLength(0);
  await f.call('/invite', { id: 'gus' }); f.ws.send(JSON.stringify({ type: 'leave' }));
  await new Promise((r) => setTimeout(r, 100));
  expect(await g.call('')).toMatchObject({ invites: [], friends: [{ room: null }] });
  for (const c of [f, g, n]) c.ws.close();
}, 15_000);

it('sends a sound once, then only confirms it is unchanged', async () => {
  const s = await startServer({ port: 0, staticDir: fileURLToPath(new URL('../client/public', import.meta.url)) });
  try {
    const url = `http://localhost:${s.port}/audio/skid.flac`, first = await fetch(url), etag = first.headers.get('etag')!;
    expect(first.headers.get('content-type')).toBe('audio/flac');
    expect((await first.arrayBuffer()).byteLength).toBe(Number(first.headers.get('content-length')));
    expect((await fetch(url, { headers: { 'if-none-match': etag } })).status).toBe(304);
  } finally { await s.close(); }
});

it('serves songs as sound, whole or in the pieces a browser asks for', async () => {
  const s = await startServer({ port: 0, staticDir: 'client/public' });
  try {
    const url = `http://localhost:${s.port}/music/deja-vu.mp3`, whole = await fetch(url), size = (await whole.arrayBuffer()).byteLength;
    expect(whole.headers.get('content-type')).toBe('audio/mpeg');
    expect(size).toBeGreaterThan(100_000);
    const get = async (range: string) => { const r = await fetch(url, { headers: { range } }); return [r.status, r.headers.get('content-range'), (await r.arrayBuffer()).byteLength]; };
    expect(await get('bytes=0-99')).toEqual([206, `bytes 0-99/${size}`, 100]);
    expect(await get('bytes=1000-')).toEqual([206, `bytes 1000-${size - 1}/${size}`, size - 1000]);
    expect(await get('bytes=-50')).toEqual([206, `bytes ${size - 50}-${size - 1}/${size}`, 50]);
    expect((await get(`bytes=${size + 5}-`))[0]).toBe(416);
  } finally { await s.close(); }
});
