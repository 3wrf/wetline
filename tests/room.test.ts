import { beforeEach, describe, expect, it } from 'vitest';
import type { NetCar, ServerMessage, Snapshot } from '../shared/src/net/protocol.ts';
import { Progress } from '../shared/src/race/progress.ts';
import { cleanProfile, Room } from '../shared/src/race/room.ts';
import { loadTrack, START_S } from '../shared/src/track/track.ts';
import { stockBuild } from '../shared/src/vehicle/build.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';

let clock = 0;
const client = () => {
  const c = { log: [] as ServerMessage[], snaps: [] as Snapshot[], control(m: ServerMessage) { c.log.push(m); }, snapshot(s: Snapshot) { c.snaps.push(s); } };
  return c;
};
const profile = (name: string, car = CARS[0]!.id) => ({ name, car, build: { ...stockBuild(car), paint: '#112233' } });
const last = <T extends ServerMessage['type']>(c: ReturnType<typeof client>, type: T) => c.log.filter((m) => m.type === type).at(-1) as Extract<ServerMessage, { type: T }> | undefined;
let room: Room;
beforeEach(() => { clock = 1000; room = new Room('TEST', () => clock, 42); });
const run = (ms: number, each?: () => void) => { for (let t = 0; t < ms; t += 16) { clock += 16; each?.(); room.tick(); } };

describe('garage', () => {
  it('accepts every car for a brand-new player', () => {
    for (const c of CARS) {
      const r = new Room('X', () => 0), k = client(), id = r.add(k, profile('New', c.id));
      expect(r.state().entrants.find((e) => e.id === id)!.car).toBe(c.id);
    }
  });
  it('charges for no car that can be driven', () => {
    for (const c of CARS) for (const key of Object.keys(c)) expect(key).not.toMatch(/price|cost|unlock|level|tier|currency|premium/i);
  });
  it('falls back safely on unknown cars and hostile names', () => {
    expect(cleanProfile({ name: '<b>\u0000x</b>', car: 'nope', build: { paint: 'red;' } })).toEqual({ name: 'bx/b', car: CARS[0]!.id, build: stockBuild(CARS[0]!.id) });
    expect(cleanProfile(null).name).toBe('Driver');
  });
});

describe('room', () => {
  it('hands the host role on when the host leaves', () => {
    const a = client(), b = client(), ia = room.add(a, profile('A')), ib = room.add(b, profile('B'));
    expect(room.hostId).toBe(ia);
    room.remove(ia);
    expect(room.hostId).toBe(ib);
  });
  it('only lets the host start or change settings', () => {
    room.add(client(), profile('A'));
    const ib = room.add(client(), profile('B'));
    room.handle(ib, { type: 'config', config: { laps: 9 } });
    room.handle(ib, { type: 'start' });
    expect(room.config.laps).toBe(3);
    expect(room.phase).toBe('lobby');
  });
  it('clamps hostile settings', () => {
    room.applyConfig({ laps: 1e9, bots: -4, track: '../x', botSkill: NaN } as never);
    expect(room.config).toMatchObject({ laps: 20, bots: 0, track: 'harrow', botSkill: 0.5 });
  });
  it('fills the grid with unique slots, at most eight', () => {
    const c = client();
    room.add(c, profile('A')); room.add(client(), profile('B'));
    room.applyConfig({ bots: 7 });
    room.handle(room.hostId, { type: 'start' });
    const e = room.state().entrants;
    expect(e).toHaveLength(8);
    expect(new Set(e.map((x) => x.slot)).size).toBe(8);
    expect(new Set(e.map((x) => x.id)).size).toBe(8);
  });
  it('refuses jump starts and teleports, and tells the client where it really is', () => {
    const c = client(), id = room.add(c, profile('A')), t = loadTrack('harrow');
    room.applyConfig({ bots: 0 });
    room.handle(id, { type: 'start' });
    const g = t.gridSlot(0), at = (s: number, extra: Partial<NetCar> = {}): NetCar => { const p = t.at(s); return { id, t: clock, x: p.x, z: p.z, yaw: p.yaw, vf: 0, vl: 0, yawRate: 0, steer: 0, slip: 0, flags: 0, distance: 0, ...extra }; };
    run(500);
    room.receiveState(id, at(START_S + 20));
    expect(last(c, 'correct')).toMatchObject({ x: expect.closeTo(g.x, 1), z: expect.closeTo(g.z, 1) });
    c.log.length = 0;
    run(4000);
    room.receiveState(id, at(START_S + 900));
    expect(last(c, 'correct')).toBeDefined();
    c.log.length = 0;
    room.receiveState(id, at(START_S - 4));
    expect(last(c, 'correct')).toBeUndefined();
    // Claimed progress is ignored; the server works it out from position.
    room.receiveState(id, at(START_S - 4, { t: clock + 5, distance: 99999, flags: 16 }));
    run(40);
    expect(c.snaps.at(-1)!.cars[0]!.distance).toBeLessThan(0);
    expect(c.snaps.at(-1)!.cars[0]!.flags & 16).toBe(0);
  });
  it('runs a whole race: lights, laps, finish order, then back to the lobby', () => {
    const c = client(), id = room.add(c, profile('Human')), t = loadTrack('foundry');
    room.applyConfig({ track: 'foundry', laps: 1, bots: 3, botSkill: 1 });
    room.handle(id, { type: 'start' });
    let s = START_S - 6 - room.state().entrants.find((e) => e.id === id)!.slot * 7.5;
    run(5000);
    // Hold 40 m/s round the lap: faster than the computer drivers.
    run(60_000, () => {
      if (room.phase !== 'racing') return;
      s += 40 * 0.016;
      const p = t.at(s);
      room.receiveState(id, { id, t: clock, x: p.x, z: p.z, yaw: p.yaw, vf: 40, vl: 0, yawRate: 0, steer: 0, slip: 0, flags: 0, distance: 0 });
    });
    const res = last(c, 'results')!;
    expect(res.rows).toHaveLength(4);
    expect(res.rows[0]).toMatchObject({ id, laps: 1 });
    expect(res.rows[0]!.timeMs).toBeGreaterThan(t.length / 40 * 1000);
    expect(c.log.filter((m) => m.type === 'lap' && m.id === id && m.event.type === 'sector')).toHaveLength(2);
    room.handle(id, { type: 'lobby' });
    expect(room.phase).toBe('lobby');
  });
});

describe('lap progression', () => {
  const t = loadTrack('harrow');
  it('does not count crossing the line backwards and forwards', () => {
    const p = new Progress(t, 3);
    p.reset(START_S - 5);
    let ms = 0;
    for (let k = 0; k < 6; k++) { for (let d = -5; d <= 5; d++) p.update(START_S + d, (ms += 20)); for (let d = 5; d >= -5; d--) p.update(START_S + d, (ms += 20)); }
    expect(p.laps).toBe(0);
    expect(p.distance).toBeLessThan(1);
  });
  it('counts a full lap and interpolates its time', () => {
    const p = new Progress(t, 2);
    p.reset(START_S - 10);
    let s = START_S - 10, ms = 0;
    while (p.laps < 1) { s += 1; ms += 20; p.update(s, ms); }
    expect(p.lapTimes[0]).toBeCloseTo((t.length + 10) * 20, -1);
  });
});
