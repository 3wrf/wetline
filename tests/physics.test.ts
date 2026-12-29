import { describe, expect, it } from 'vitest';
import { PHYSICS_DT } from '../shared/src/constants.ts';
import { Driver } from '../shared/src/race/driver.ts';
import { Progress } from '../shared/src/race/progress.ts';
import { Track, loadTrack } from '../shared/src/track/track.ts';
import { getTrackDef, TRACKS } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { collideCar, createCarState, stepCar, NO_INPUT, type CarInput } from '../shared/src/vehicle/physics.ts';

// A huge flat oval: room to reach top speed and hold a steady corner.
const oval = new Track({
  ...getTrackDef('harrow'), id: 'test', halfWidth: 400, runoff: 100,
  points: [[-9000, -3000, 0], [0, -3000, 0], [9000, -3000, 0], [12000, 0, 0], [9000, 3000, 0], [0, 3000, 0], [-9000, 3000, 0], [-12000, 0, 0]],
});
const spawn = () => { const g = oval.at(3000); const c = createCarState(g.x, g.y, g.z, g.yaw); c.hint = g.index; return c; };
const run = (c: ReturnType<typeof spawn>, spec: (typeof CARS)[number], input: Partial<CarInput>, secs: number) => {
  for (let i = 0; i < secs / PHYSICS_DT; i++) stepCar(c, spec, { ...NO_INPUT, ...input }, oval, PHYSICS_DT);
  return c;
};

describe.each(CARS)('$name', (spec) => {
  it('accelerates and tops out like a fast road or race car', () => {
    const c = spawn();
    let t100 = 0;
    for (let i = 0; i < 40 / PHYSICS_DT; i++) {
      stepCar(c, spec, { ...NO_INPUT, throttle: 1 }, oval, PHYSICS_DT);
      if (!t100 && c.vf > 27.78) t100 = i * PHYSICS_DT;
    }
    expect(t100).toBeGreaterThan(1.9);
    expect(t100).toBeLessThan(6);
    expect(c.vf * 3.6).toBeGreaterThan(230);
    expect(c.vf * 3.6).toBeLessThan(400);
  });
  it('brakes from 200 km/h within a believable distance', () => {
    const c = spawn(); c.vf = 200 / 3.6; c.gear = spec.gears.length - 1;
    const x = c.x, z = c.z;
    let t = 0;
    while (c.vf > 1 && t < 12) { stepCar(c, spec, { ...NO_INPUT, brake: 1 }, oval, PHYSICS_DT); t += PHYSICS_DT; }
    const d = Math.hypot(c.x - x, c.z - z);
    expect(d).toBeGreaterThan(80);
    expect(d).toBeLessThan(190);
  });
  it('steers the way it is told and does not spin on a held corner', () => {
    for (const dir of [1, -1]) {
      const c = spawn(); c.vf = 25; c.gear = Math.min(2, spec.gears.length - 1);
      run(c, spec, { steer: dir, throttle: 0.35 }, 3);
      expect(Math.sign(c.yawRate)).toBe(dir);
      expect(Math.abs(Math.atan2(c.vl, c.vf))).toBeLessThan(0.45);
    }
  });
  it('stays finite under abuse', () => {
    const c = spawn();
    for (let i = 0; i < 4000; i++) stepCar(c, spec, { steer: Math.sin(i / 20), throttle: i % 90 < 60 ? 1 : 0, brake: i % 90 > 70 ? 1 : 0, handbrake: i % 130 < 30, boost: true }, oval, PHYSICS_DT);
    for (const v of Object.values(c)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });
  it('can be driven round every circuit by the computer', () => {
    for (const d of TRACKS) {
      const t = loadTrack(d.id), g = t.gridSlot(0), c = createCarState(g.x, g.y, g.z, g.yaw);
      c.hint = g.index;
      const drv = new Driver(t, spec, 0.7), p = new Progress(t, 1), input = { ...NO_INPUT };
      let time = 0, hits = 0;
      const tp = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 };
      p.reset(t.locate(c.x, c.z, c.hint, tp).s);
      while (!p.finished && time < 200) {
        drv.drive(c, [], PHYSICS_DT, input);
        stepCar(c, spec, input, t, PHYSICS_DT);
        if (c.hit > 4) hits++;
        time += PHYSICS_DT;
        p.update(t.locate(c.x, c.z, c.hint, tp).s, time * 1000);
      }
      if (process.env.LAPS) console.log(spec.id, d.id, time.toFixed(1), 'hits', hits);
      expect(p.finished, `${d.id} lap`).toBe(true);
      expect(hits, `${d.id} heavy hits`).toBeLessThan(3);
    }
  });
});

describe.each(CARS)('$name with driving help', (spec) => {
  it('forgives a clumsy keyboard driver', () => {
    const t = loadTrack('cinder'), g = t.gridSlot(0), c = createCarState(g.x, g.y, g.z, g.yaw), pace = t.speedProfile(spec, 0.86);
    c.hint = g.index;
    let key = 0, hits = 0, touching = 0, dist = 0;
    const queue: number[] = [];
    for (let time = 0; dist < t.length && time < 200; time += PHYSICS_DT) {
      const p = t.at((c.hint + (7 + c.vf * 0.55) / t.step) * t.step), err = Math.atan2(Math.sin(Math.atan2(p.x - c.x, p.z - c.z) - c.yaw), Math.cos(Math.atan2(p.x - c.x, p.z - c.z) - c.yaw));
      if (key === 0) { if (Math.abs(err) > 0.05) key = Math.sign(err); } else if (err * key < 0.018) key = 0;
      queue.push(key);
      stepCar(c, spec, { ...NO_INPUT, steer: queue.length > 26 ? queue.shift()! : 0, throttle: 1, assist: 1, pace }, t, PHYSICS_DT);
      dist += c.vf * PHYSICS_DT;
      if (c.hit > 1 && touching <= 0) hits++;
      touching = c.hit > 0 ? 0.6 : touching - PHYSICS_DT;
      expect(Math.abs(Math.atan2(c.vl, Math.max(1, c.vf)))).toBeLessThan(0.6);
    }
    expect(dist).toBeGreaterThanOrEqual(t.length);
    expect(hits).toBeLessThan(4);
  });
  it('turns hard enough for a keyboard, and still turns while braking', () => {
    for (const [v, brake, least] of [[33, 0, 30], [33, 1, 42], [55, 1, 32]] as const) {
      const c = spawn(), yaw = c.yaw; c.vf = v; c.gear = Math.min(3, spec.gears.length - 1);
      run(c, spec, { steer: 1, brake, throttle: brake ? 0 : 0.5, assist: 1 }, 1);
      expect((c.yaw - yaw) * 57.3, `${v} m/s brake ${brake}`).toBeGreaterThan(least);
      expect(Math.abs(Math.atan2(c.vl, c.vf))).toBeLessThan(0.15);
    }
  });
  it('still leaves the driving to the player', () => {
    const t = loadTrack('harrow'), g = t.at(60), c = createCarState(g.x, g.y, g.z, g.yaw);
    c.hint = g.index; c.vf = 30; c.gear = Math.min(2, spec.gears.length - 1);
    let left = false;
    for (let i = 0; i < 16 / PHYSICS_DT; i++) { stepCar(c, spec, { ...NO_INPUT, throttle: 0.4, assist: 1 }, t, PHYSICS_DT); left ||= c.offRoad; }
    expect(left).toBe(true);
  });
  it('never turns by itself, whatever the road does', () => {
    for (const id of ['harrow', 'longway']) for (const lateral of [0, 4]) {
      const t = loadTrack(id), g = t.at(400, lateral), c = createCarState(g.x, g.y, g.z, g.yaw + 0.05), yaw = c.yaw;
      c.vf = 40; c.gear = Math.min(3, spec.gears.length - 1);
      for (let i = 0; i < 1.5 / PHYSICS_DT; i++) { stepCar(c, spec, { ...NO_INPUT, throttle: 1, assist: 1 }, t, PHYSICS_DT); if (c.hit) break; expect(Math.abs(c.yaw - yaw)).toBeLessThan(0.002); }
    }
  });
  it('answers a key at once and stops turning when it is let go', () => {
    for (const v of [17, 33, 55]) {
      const c = spawn(), yaw = c.yaw, x = c.x, z = c.z;
      c.vf = v; c.gear = Math.min(3, spec.gears.length - 1);
      run(c, spec, { steer: 1, throttle: 0.3, assist: 1 }, 0.5);
      expect((c.x - x) * Math.cos(yaw) - (c.z - z) * Math.sin(yaw)).toBeGreaterThan(0.6);
      const turning = c.yawRate;
      run(c, spec, { throttle: 0.3, assist: 1 }, 0.3);
      expect(Math.abs(c.yawRate)).toBeLessThan(turning * 0.12);
      const after = c.yaw;
      run(c, spec, { throttle: 0.3, assist: 1 }, 1);
      expect(Math.abs(c.yaw - after)).toBeLessThan(0.02);
    }
  });
});

it('separates overlapping cars and swaps momentum', () => {
  const a = spawn(); a.vf = 30;
  const f = { x: Math.sin(a.yaw), z: Math.cos(a.yaw) };
  collideCar(a, { x: a.x + f.x * 4, z: a.z + f.z * 4, yaw: a.yaw, vf: 10, vl: 0 });
  expect(a.vf).toBeLessThan(25);
  expect(a.hit).toBeGreaterThan(10);
});
