/**
 * How the steering answers a key, for every car: seconds until it turns at 80% of its full rate, how far it has moved
 * sideways half a second after the key goes down, how long it keeps turning after release, and how far it wanders with no key held.
 */
import { PHYSICS_DT } from '../shared/src/constants.ts';
import { wrapAngle } from '../shared/src/math.ts';
import { Track } from '../shared/src/track/track.ts';
import { getTrackDef } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { createCarState, NO_INPUT, stepCar } from '../shared/src/vehicle/physics.ts';

const flat = new Track({ ...getTrackDef('harrow'), id: 'flat', halfWidth: 700, runoff: 200, points: [[-9000, -3000, 0], [0, -3000, 0], [9000, -3000, 0], [12000, 0, 0], [9000, 3000, 0], [0, 3000, 0], [-9000, 3000, 0], [-12000, 0, 0]] });
const rows: Record<string, Record<string, string>> = {};
for (const spec of CARS) {
  const row: Record<string, string> = (rows[spec.name] = {});
  for (const kmh of [60, 120, 200]) {
    const g = flat.at(3000), c = createCarState(g.x, g.y, g.z, g.yaw), v = kmh / 3.6, trace: number[] = [];
    c.vf = v; c.hint = g.index; c.gear = 3;
    const go = (steer: number, secs: number) => { for (let i = 0; i < secs / PHYSICS_DT; i++) { stepCar(c, spec, { ...NO_INPUT, steer, throttle: c.vf < v ? 0.6 : 0, assist: 1 }, flat, PHYSICS_DT); trace.push(c.yawRate); } };
    go(0, 1);
    const wander = Math.abs(wrapAngle(c.yaw - g.yaw)), x = c.x, z = c.z, yaw = c.yaw;
    trace.length = 0; go(1, 0.5);
    const side = (c.x - x) * Math.cos(yaw) - (c.z - z) * Math.sin(yaw);
    go(1, 1);
    const full = Math.max(...trace), rise = trace.findIndex((r) => r > full * 0.8) * PHYSICS_DT, held = c.yawRate, slide = Math.atan2(c.vl, c.vf);
    trace.length = 0; go(0, 1.5);
    const stop = trace.findIndex((r) => Math.abs(r) < held * 0.1) * PHYSICS_DT, back = Math.min(...trace);
    row[`${kmh} km/h`] = `${rise.toFixed(2)}s side ${side.toFixed(1)}m ${(full * 57.3).toFixed(0)}°/s stop ${stop.toFixed(2)}s over ${(back * 57.3).toFixed(1)} slip ${(slide * 57.3).toFixed(1)} wander ${(wander * 57.3).toFixed(2)}`;
  }
}
console.table(rows);
