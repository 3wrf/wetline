import type { NetCar } from '@shared/net/protocol.ts';
import { wrapAngle } from '@shared/math.ts';

const MAX_AHEAD = 0.35;

export interface Pose { x: number; z: number; yaw: number }

/** Where a car will be `dt` seconds after a report, holding its speed and turn rate. */
export function extrapolate(c: NetCar, dt: number): Pose {
  const t = Math.max(0, Math.min(MAX_AHEAD, dt)), mid = c.yaw + c.yawRate * t * 0.5, s = Math.sin(mid), k = Math.cos(mid);
  return { x: c.x + (c.vf * s + c.vl * k) * t, z: c.z + (c.vf * k - c.vl * s) * t, yaw: c.yaw + c.yawRate * t };
}

/**
 * Another driver's car. It is shown where it is now, not where it was a ping
 * ago, so wheel-to-wheel racing lines up. When a report disagrees with the
 * guess, the difference is blended out instead of snapping.
 */
export class RemoteCar {
  readonly pose: Pose;
  private ex = 0; private ez = 0; private eyaw = 0;
  hint = -1;

  constructor(public net: NetCar) { this.pose = { x: net.x, z: net.z, yaw: net.yaw }; }

  receive(c: NetCar, now: number) {
    if (c.t < this.net.t) return;
    this.net = c;
    const p = extrapolate(c, (now - c.t) / 1000);
    this.ex = this.pose.x - p.x;
    this.ez = this.pose.z - p.z;
    this.eyaw = wrapAngle(this.pose.yaw - p.yaw);
    if (this.ex ** 2 + this.ez ** 2 > 64) this.ex = this.ez = this.eyaw = 0;
  }

  update(now: number, dt: number) {
    const k = Math.exp(-9 * dt), p = extrapolate(this.net, (now - this.net.t) / 1000);
    this.ex *= k; this.ez *= k; this.eyaw *= k;
    this.pose.x = p.x + this.ex;
    this.pose.z = p.z + this.ez;
    this.pose.yaw = p.yaw + this.eyaw;
  }
}
