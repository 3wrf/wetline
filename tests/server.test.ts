import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, type RunningServer } from '../server/src/server.ts';
import { decode, encodeState } from '../shared/src/net/codec.ts';
import type { ClientMessage, NetCar, ServerMessage, Snapshot } from '../shared/src/net/protocol.ts';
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
  static async open(name: string, car: string) {
    const c = new Client(new WebSocket(`ws://localhost:${server.port}/ws`));
    await new Promise((ok, no) => { c.ws.once('open', ok); c.ws.once('error', no); });
    c.send({ type: 'hello', version: 1, profile: { name, car, paint: '#334455' } });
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
  const a = await Client.open('Ada', 'zephyr-lm'), b = await Client.open('Bo', 'kestrel-r');
  a.send({ type: 'create', config: { track: 'foundry', laps: 1, bots: 0 } });
  const code = (await a.wait('room')).room.code;
  const listed = (await (await fetch(`http://localhost:${server.port}/api/rooms`)).json()) as { code: string }[];
  expect(listed.map((r) => r.code)).toContain(code);
  b.send({ type: 'join', code: code.toLowerCase() });
  const you = (await b.wait('joined')).you;
  const full = await a.wait('room', (m) => m.room.entrants.length === 2);
  expect(full.room.entrants.map((e) => [e.name, e.car])).toEqual([['Ada', 'zephyr-lm'], ['Bo', 'kestrel-r']]);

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
  const c = await Client.open('Cy', 'nope');
  c.ws.send('not json'); c.ws.send('null'); c.ws.send(new Uint8Array(500));
  c.send({ type: 'join', code: 'ZZZZ' });
  expect((await c.wait('error')).message).toMatch(/No room/);
  const base = `http://localhost:${server.port}`;
  expect((await fetch(`${base}/..%2f..%2fpackage.json`)).status).toBe(404);
  expect((await fetch(`${base}/api/health`)).status).toBe(200);
  c.ws.close();
});

it('sends a sound once, then only confirms it is unchanged', async () => {
  const s = await startServer({ port: 0, staticDir: fileURLToPath(new URL('../client/public', import.meta.url)) });
  try {
    const url = `http://localhost:${s.port}/audio/skid.flac`, first = await fetch(url), etag = first.headers.get('etag')!;
    expect(first.headers.get('content-type')).toBe('audio/flac');
    expect((await first.arrayBuffer()).byteLength).toBe(Number(first.headers.get('content-length')));
    expect((await fetch(url, { headers: { 'if-none-match': etag } })).status).toBe(304);
  } finally { await s.close(); }
});
