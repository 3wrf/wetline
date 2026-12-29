import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '../shared/src/net/protocol.ts';
import { cleanProfile, defaultConfig, Room } from '../shared/src/race/room.ts';
import { loadTrack, type TrackPoint } from '../shared/src/track/track.ts';
import { FREE_RIDE } from '../shared/src/track/tracks.ts';
import { getCar } from '../shared/src/vehicle/cars.ts';
import { createCarState, NO_INPUT, stepCar } from '../shared/src/vehicle/physics.ts';

const t = loadTrack(FREE_RIDE.id), tp = (): TrackPoint => ({ index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 });

describe('open country', () => {
  it('meets the road without a step, all the way round', () => {
    const land = { y: 0, dx: 0, dz: 0 };
    let worst = 0;
    for (let s = 0; s < t.length; s += 23) for (const side of [-1, 1]) {
      let last: number | null = null;
      const hint = t.at(s, 0).index, at = tp();
      for (let lat = 0; lat < t.limitAt(s) - 2; lat += 0.5) {
        const p = t.at(s, side * lat), y = t.ground(p.x, p.z, t.locate(p.x, p.z, hint, at), land).y;
        if (last !== null) worst = Math.max(worst, Math.abs(y - last));
        last = y;
      }
    }
    expect(worst).toBeLessThan(0.75);
  }, 20_000);
  it('closes in to the railings on the bridge and in the tunnel', () => {
    for (const [a, b] of [t.bridge!, t.tunnel!]) for (const s of [a, (a + b) / 2, b]) expect(t.limitAt(s)).toBe(t.barrier);
    expect(t.limitAt(1500)).toBeGreaterThan(80);
  });
  it('turns a car back at its edge without a crash', () => {
    const p = t.at(1500, 20), c = createCarState(p.x, p.y, p.z, p.yaw + Math.PI / 2), spec = getCar('vanta-gt');
    c.vf = 45;
    let hit = 0, far = 0;
    for (let i = 0; i < 120 * 12; i++) { stepCar(c, spec, { ...NO_INPUT, throttle: 1, assist: 1 }, t, 1 / 120); hit = Math.max(hit, c.hit); const q = t.locate(c.x, c.z, -1, tp()); far = Math.max(far, Math.abs(q.lateral)); }
    expect(far).toBeLessThan(t.limitAt(1500) + 1);
    expect(hit).toBeLessThan(6);
    expect(c.vf).toBeGreaterThan(15);
  });
});

describe('free ride room', () => {
  let now = 0, room: Room;
  const join = (name: string) => { const got: ServerMessage[] = []; return { got, id: room.add({ control: (m) => got.push(m), snapshot: () => {} }, cleanProfile({ name })) }; };
  const run = (ms: number) => { for (let i = 0; i < ms; i += 50) { now += 50; room.tick(); } };
  beforeEach(() => { now = 1000; room = new Room('RIDE', () => now, 7); room.applyConfig({ ...defaultConfig(), track: FREE_RIDE.id, bots: 5, laps: 1 }); });

  it('has no computer drivers, no results and no end', () => {
    const a = join('A');
    room.handle(a.id, { type: 'start' });
    run(30 * 60_000);
    expect(room.phase).toBe('racing');
    expect(room.state().entrants).toHaveLength(1);
    expect(a.got.some((m) => m.type === 'results' || m.type === 'lap')).toBe(false);
  });
  it('takes in friends who arrive while others are driving, each on a place of their own', () => {
    const a = join('A');
    room.handle(a.id, { type: 'start' });
    run(5000);
    const b = join('B'), c = join('C'), slots = room.state().entrants.map((e) => e.slot);
    expect(new Set(slots).size).toBe(3);
    expect(Math.min(...slots)).toBeGreaterThanOrEqual(0);
    expect(b.got.some((m) => m.type === 'room' && m.room.phase === 'racing')).toBe(true);
    room.remove(b.id); room.remove(c.id);
    expect(room.phase).toBe('racing');
  });
  it('lets only the host change the hour and the season, and nothing else, while driving', () => {
    const a = join('A'), b = join('B');
    room.handle(a.id, { type: 'start' });
    run(2000);
    room.handle(b.id, { type: 'config', config: { time: 'moon' } });
    expect(room.config.time).toBe('auto');
    room.handle(a.id, { type: 'config', config: { time: 'moon', season: 'winter', track: 'harrow' } });
    expect(room.config).toMatchObject({ time: 'moon', season: 'winter', track: FREE_RIDE.id });
    room.handle(a.id, { type: 'config', config: { time: 'nonsense' as never, season: 'x' as never } });
    expect(room.config).toMatchObject({ time: 'moon', season: 'winter' });
    room.handle(b.id, { type: 'lobby' });
    expect(room.phase).toBe('racing');
    room.handle(a.id, { type: 'lobby' });
    expect(room.phase).toBe('lobby');
  });
});
