import { clamp, wrapAngle } from '../math.ts';
import type { Track } from '../track/track.ts';
import type { CarSpec } from '../vehicle/cars.ts';
import type { CarInput, CarState, Obstacle } from '../vehicle/physics.ts';

/** Computer driver. Drives the same car, with the same physics and pedals, as a player. */
export class Driver {
  private readonly speeds: Float32Array;
  private offset = 0;
  private stuck = 0;
  private reversing = 0;

  constructor(private readonly track: Track, spec: CarSpec, private readonly skill: number) {
    this.speeds = track.speedProfile(spec, 0.74 + 0.16 * skill);
  }

  drive(c: CarState, others: readonly Obstacle[], dt: number, out: CarInput) {
    const t = this.track, n = t.count;
    const i = c.hint < 0 ? 0 : c.hint;
    const speed = Math.max(0, c.vf);

    // Pull alongside a slower car ahead instead of driving through it.
    let want = 0, lift = false;
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    for (const o of others) {
      const dx = o.x - c.x, dz = o.z - c.z;
      const ahead = dx * fx + dz * fz, left = dx * fz - dz * fx;
      if (ahead > 0 && ahead < 8 + speed * 0.7 && Math.abs(left) < 2.6) {
        want = left > 0 ? -3 : 3;
        if (ahead < 7 && Math.abs(left) < 1.6 && o.vf < c.vf) lift = true;
      } else if (Math.abs(ahead) < 4.5 && Math.abs(left) < 3) want = left > 0 ? -1.6 : 1.6;
    }
    this.offset += clamp(want - this.offset, -4 * dt, 4 * dt);

    const look = i + Math.round((5 + speed * 0.38) / t.step);
    const j = ((look % n) + n) % n;
    const lat = clamp(t.line[j]! + this.offset, -t.halfWidth + 1.3, t.halfWidth - 1.3);
    const p = t.at(j * t.step, lat);
    const err = wrapAngle(Math.atan2(p.x - c.x, p.z - c.z) - c.yaw);
    out.steer = clamp(err * (4.2 - Math.min(2, speed * 0.03)) - c.yawRate * 0.1, -1, 1);

    const k = (i + Math.round((speed * 0.12) / t.step) + 1) % n;
    const target = this.speeds[k]!;
    const over = speed - target;
    out.throttle = over < 0 && !lift ? clamp(-over * 0.5, 0.15, 1) * (1 - Math.min(0.6, c.slipR)) : 0;
    out.brake = over > 0.6 ? clamp(over * 0.28, 0, 1) : 0;
    out.handbrake = false;
    out.boost = this.skill > 0.3 && c.boost > 0.55 - (c.boosting ? 0.5 : 0) && Math.abs(t.curvature[j]!) < 0.004 && over < -8;

    // Nose in a wall: back out and try again.
    this.stuck = speed < 1.5 ? this.stuck + dt : 0;
    if (this.stuck > 1.6) { this.reversing = 1.3; this.stuck = 0; }
    if (this.reversing > 0) {
      this.reversing -= dt;
      out.throttle = 0; out.brake = 1; out.boost = false; out.steer = -out.steer;
    }
  }
}

export const DRIVER_NAMES = ['Marlow', 'Ines', 'Dragan', 'Kofi', 'Sunniva', 'Teo', 'Yuki', 'Rasmus', 'Amara', 'Luka'] as const;
