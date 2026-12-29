/**
 * How hard is a car to drive for a person? A stand-in for a new player on a keyboard: keys are
 * fully down or up, they react late, look only a little way ahead and brake a bit too late.
 * Prints wall contacts, time off the road and spins per lap for every car.
 */
import { PHYSICS_DT } from '../shared/src/constants.ts';
import { wrapAngle } from '../shared/src/math.ts';
import { loadTrack } from '../shared/src/track/track.ts';
import { TRACKS } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { createCarState, NO_INPUT, stepCar } from '../shared/src/vehicle/physics.ts';

const assist = process.argv[2] === undefined ? undefined : Number(process.argv[2]);
const DELAY = Math.round(0.22 / PHYSICS_DT);
const rows: Record<string, Record<string, string>> = {};
const total = { hits: 0, off: 0, spins: 0, time: 0 };
for (const spec of CARS) {
  rows[spec.name] = {};
  for (const d of TRACKS) {
    const t = loadTrack(d.id), g = t.gridSlot(0), c = createCarState(g.x, g.y, g.z, g.yaw);
    c.hint = g.index;
    const pace = process.argv[3] ? t.speedProfile(spec, 0.84) : null, speeds = t.speedProfile(spec, 0.86), queue: { steer: number; throttle: number; brake: number }[] = [];
    let time = 0, dist = 0, hits = 0, off = 0, spins = 0, touching = 0, spun = false, key = 0;
    while (dist < t.length && time < 240) {
      const v = Math.max(0, c.vf), look = 7 + v * 0.55;
      const p = t.at((c.hint + look / t.step) * t.step, 0);
      const err = wrapAngle(Math.atan2(p.x - c.x, p.z - c.z) - c.yaw);
      // Tap, hold, release: a key goes down past one error and comes up past a smaller one.
      if (key === 0) { if (Math.abs(err) > 0.05) key = Math.sign(err); } else if (err * key < 0.018) key = 0;
      const over = v - speeds[(c.hint + Math.round((v * 0.1) / t.step)) % t.count]!;
      queue.push({ steer: key, throttle: over < 0 ? 1 : 0, brake: over > 1.5 ? 1 : 0 });
      const k = queue.length > DELAY ? queue.shift()! : NO_INPUT;
      stepCar(c, spec, { ...NO_INPUT, ...k, ...(assist === undefined ? {} : { assist, pace }) }, t, PHYSICS_DT);
      time += PHYSICS_DT; dist += Math.max(0, c.vf) * PHYSICS_DT;
      if (c.hit > 1 && touching <= 0) hits++;
      touching = c.hit > 0 ? 0.6 : touching - PHYSICS_DT;
      if (c.offRoad) off += PHYSICS_DT;
      const wild = Math.abs(Math.atan2(c.vl, Math.max(1, c.vf))) > 0.7;
      if (wild && !spun) spins++;
      spun = wild;
      if (Math.cos(c.yaw - Math.atan2(t.tx[c.hint]!, t.tz[c.hint]!)) < 0 && v < 3) { const r = t.at(c.hint * t.step, 0); Object.assign(c, { x: r.x, z: r.z, yaw: r.yaw, vf: 5, vl: 0, yawRate: 0, gear: 0 }); }
    }
    total.hits += hits; total.off += off; total.spins += spins; total.time += time;
    rows[spec.name]![d.id] = `${time.toFixed(0)}s walls ${hits} off ${off.toFixed(1)}s slides ${spins}`;
  }
}
console.table(rows);
console.log('total', Object.fromEntries(Object.entries(total).map(([k, v]) => [k, +v.toFixed(1)])));
