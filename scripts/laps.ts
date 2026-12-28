/** Prints a computer-driven lap table: a quick balance check after touching physics or cars. */
import { PHYSICS_DT } from '../shared/src/constants.ts';
import { Driver } from '../shared/src/race/driver.ts';
import { loadTrack } from '../shared/src/track/track.ts';
import { TRACKS } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { createCarState, NO_INPUT, stepCar } from '../shared/src/vehicle/physics.ts';

const rows: Record<string, Record<string, string | number>> = {};
for (const spec of CARS) {
  rows[spec.name] = {};
  for (const d of TRACKS) {
    const t = loadTrack(d.id), g = t.gridSlot(0), c = createCarState(g.x, g.y, g.z, g.yaw);
    c.hint = g.index;
    const drv = new Driver(t, spec, 1), input = { ...NO_INPUT };
    let time = 0, dist = 0, vmax = 0, hits = 0, slip = 0;
    while (dist < t.length && time < 200) {
      drv.drive(c, [], PHYSICS_DT, input);
      stepCar(c, spec, input, t, PHYSICS_DT);
      dist += c.vf * PHYSICS_DT; time += PHYSICS_DT; vmax = Math.max(vmax, c.vf); slip = Math.max(slip, c.slipR);
      if (c.hit > 2) hits++;
    }
    rows[spec.name]![`${d.name} ${Math.round(t.length)}m`] = `${time.toFixed(1)}s ${Math.round(vmax * 3.6)}km/h hits${hits} slip${slip.toFixed(1)}`;
  }
}
console.table(rows);
