/**
 * How often does a new player crash? Keys fully down or up, late reactions, and either the throttle
 * held all the way round ("flat out") or braking only once the corner is clearly too fast ("late").
 * Run: npx tsx scripts/novice.ts
 */
import { PHYSICS_DT } from '../shared/src/constants.ts';
import { wrapAngle } from '../shared/src/math.ts';
import { loadTrack } from '../shared/src/track/track.ts';
import { TRACKS } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
const { createCarState, NO_INPUT, stepCar } = (await import(process.env.PHYSICS ?? '../shared/src/vehicle/physics.ts')) as typeof import('../shared/src/vehicle/physics.ts');

const DELAY = Math.round(0.25 / PHYSICS_DT), rows: Record<string, Record<string, string>> = {}, laps = CARS.filter((_, i) => i % 3 === 0 || i === CARS.length - 1);
for (const kind of ['flat out', 'late'] as const) for (const d of TRACKS.filter((t) => !t.free)) {
  let hits = 0, hard = 0, off = 0, time = 0;
  for (const spec of laps) {
    const t = loadTrack(d.id), g = t.gridSlot(0), c = createCarState(g.x, g.y, g.z, g.yaw), safe = t.speedProfile(spec, 0.86), queue: { steer: number; throttle: number; brake: number }[] = [];
    c.hint = g.index;
    let dist = 0, touching = 0, key = 0, own = 0, stuck = 0;
    while (dist < t.length && own < 240) {
      const v = Math.max(0, c.vf), p = t.at((c.hint + (7 + v * 0.55) / t.step) * t.step, 0), err = wrapAngle(Math.atan2(p.x - c.x, p.z - c.z) - c.yaw);
      if (key === 0) { if (Math.abs(err) > 0.06) key = Math.sign(err); } else if (err * key < 0.02) key = 0;
      const over = v / safe[c.hint]!;
      queue.push({ steer: key, throttle: kind === 'late' && over > 1.12 ? 0 : 1, brake: kind === 'late' && over > 1.25 ? 1 : 0 });
      stepCar(c, spec, { ...NO_INPUT, ...(queue.length > DELAY ? queue.shift()! : {}), assist: 1 }, t, PHYSICS_DT);
      own += PHYSICS_DT; dist += v * PHYSICS_DT;
      if (c.hit > 1 && touching <= 0) { hits++; if (c.hit > 6) hard++; }
      touching = c.hit > 0 ? 0.6 : touching - PHYSICS_DT;
      if (c.offRoad) off += PHYSICS_DT;
      stuck = v < 2 ? stuck + PHYSICS_DT : 0;
      if (stuck > 2) { const r = t.at(c.hint * t.step, 0); Object.assign(c, { x: r.x, z: r.z, yaw: r.yaw, vf: 5, vl: 0, yawRate: 0, gear: 0 }); stuck = 0; }
    }
    time += own;
  }
  const n = laps.length;
  (rows[d.id] ??= {})[kind] = `${(time / n).toFixed(0)}s, walls ${(hits / n).toFixed(1)} a lap, hard ${(hard / n).toFixed(1)}, grass ${((off / time) * 100).toFixed(0)}%`;
}
console.table(rows);
