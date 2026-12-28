import { GRAVITY } from '../constants.ts';
import { clamp, damp, wrapAngle } from '../math.ts';
import type { Track, TrackPoint } from '../track/track.ts';
import type { CarSpec } from './cars.ts';

export interface CarInput {
  /** -1..1, positive steers left. */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  boost: boolean;
}
export const NO_INPUT: Readonly<CarInput> = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };

export interface CarState {
  x: number; y: number; z: number;
  yaw: number;
  /** Velocity in the car frame: forward, and leftwards. */
  vf: number; vl: number;
  yawRate: number;
  steer: number;
  gear: number; // -1 reverse, 0.. forward
  rpm: number;
  shift: number; // seconds of torque cut remaining
  boost: number; // 0..1 energy
  boosting: boolean;
  braking: boolean;
  /** Last tick's accelerations, used for load transfer and body lean. */
  af: number; al: number;
  /** 0..1 how far past peak grip each axle is. Drives smoke and squeal. */
  slipF: number; slipR: number;
  wheelSpin: number; // rad, driven for visuals
  hint: number; // nearest track sample
  offRoad: boolean;
  /** Impact speed into a barrier or car this tick, m/s. */
  hit: number;
}

export function createCarState(x = 0, y = 0, z = 0, yaw = 0): CarState {
  return {
    x, y, z, yaw, vf: 0, vl: 0, yawRate: 0, steer: 0, gear: 0, rpm: 0, shift: 0, boost: 0.5, boosting: false,
    braking: false, af: 0, al: 0, slipF: 0, slipR: 0, wheelSpin: 0, hint: -1, offRoad: false, hit: 0,
  };
}

// Magic-formula shape shared by both axles: rises to a peak near 7 degrees of slip, then falls away.
const B = 11, C = 1.45;
const tyre = (slip: number) => Math.sin(C * Math.atan(B * slip));
export const PEAK_SLIP = Math.tan(Math.PI / 2 / C) / B;

const BOOST_POWER = 0.42;
const BOOST_DRAIN = 1 / 4.2;
export const CAR_HALF_LENGTH = 2.25;
export const CAR_RADIUS = 1.0;

const tp: TrackPoint = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 1, grade: 0, curvature: 0 };

/**
 * One fixed step of a dynamic bicycle model: load transfer, saturating tyres
 * sharing a friction circle, aero, gearbox and gradient. The car is held to the
 * track surface, so there is no jump or rollover state to synchronise.
 */
export function stepCar(c: CarState, spec: CarSpec, input: CarInput, track: Track, dt: number) {
  c.hit = 0;
  track.locate(c.x, c.z, c.hint, tp);
  c.hint = tp.index;
  c.offRoad = Math.abs(tp.lateral) > track.halfWidth + 0.9;

  const L = spec.cgToFront + spec.cgToRear;
  const speed = Math.hypot(c.vf, c.vl);
  const mu = spec.grip * (c.offRoad ? 0.62 : 1);
  const dirDot = Math.sin(c.yaw) * tp.tx + Math.cos(c.yaw) * tp.tz;

  // --- Steering: rate limited, and capped near the angle the front tyres can use at this speed.
  const usable = Math.atan((L * mu * GRAVITY * 1.05) / Math.max(speed * speed, 1)) + PEAK_SLIP * 0.95;
  const beta = c.vf > 5 ? Math.atan2(c.vl, c.vf) : 0;
  const limit = Math.min(spec.maxSteer, usable);
  // Leaning into a slide: the wheels follow the direction of travel, as real caster does.
  const caster = clamp(beta * 0.75, -0.42, 0.42);
  const target = clamp(input.steer * limit + (Math.abs(beta) > 0.06 ? caster : 0), -spec.maxSteer, spec.maxSteer);
  c.steer = damp(c.steer, target, 11, dt);

  // --- Pedals. Holding the brake at a standstill selects reverse.
  let throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1);
  if (c.gear === -1) {
    if (throttle > 0.05 && c.vf > -1.5) c.gear = 0;
    else [throttle, brake] = [brake, throttle];
  } else if (brake > 0.1 && throttle < 0.05 && c.vf < 0.6) {
    c.gear = -1;
    [throttle, brake] = [brake, 0];
  }
  const reverse = c.gear === -1;
  c.braking = brake > 0.05;

  // --- Boost energy: refilled slowly by driving, quickly by sliding.
  c.boosting = input.boost && throttle > 0.1 && !reverse && c.boost > (c.boosting ? 0 : 0.06);
  if (c.boosting) c.boost = Math.max(0, c.boost - BOOST_DRAIN * dt);
  else if (speed > 12) c.boost = Math.min(1, c.boost + (0.035 + 0.16 * Math.min(1, Math.abs(beta) * 4)) * dt);

  // --- Gearbox and engine.
  c.shift = Math.max(0, c.shift - dt);
  const gearRatio = reverse ? 3.2 : spec.gears[c.gear]!;
  // Ratios are normalised so top gear meets the redline just past the drag-limited top speed.
  const vMax = Math.cbrt((spec.power * (1 + BOOST_POWER)) / spec.drag) * 1.02;
  const topRatio = spec.gears[spec.gears.length - 1]!;
  const rpmAt = (ratio: number) => (Math.abs(c.vf) / vMax) * (ratio / topRatio) * spec.redline;
  const wheelRpm = rpmAt(gearRatio);
  c.rpm = damp(c.rpm, clamp(Math.max(wheelRpm, spec.idle + throttle * (speed < 4 ? 2600 : 0)), spec.idle, spec.redline * 1.02), 18, dt);
  if (!reverse && c.shift === 0) {
    if (wheelRpm > spec.redline * 0.965 && c.gear < spec.gears.length - 1) { c.gear++; c.shift = 0.09; }
    else if (c.gear > 0 && rpmAt(spec.gears[c.gear - 1]!) < spec.redline * 0.7) { c.gear--; c.shift = 0.05; }
  }
  const revs = clamp(wheelRpm / spec.redline, 0, 1);
  const curve = spec.cylinders === 0 ? 1 : 0.72 + 0.28 * Math.sin(Math.min(1, revs * 1.12) * Math.PI * 0.5);
  const power = spec.power * curve * (c.boosting ? 1 + BOOST_POWER : 1) * (c.shift > 0 ? 0.15 : 1);
  let drive = (throttle * power) / Math.max(Math.abs(c.vf), 7);
  if (reverse) drive = c.vf < -14 ? 0 : -Math.min(drive * 0.45, spec.mass * 4);

  // --- Normal loads.
  const aero = spec.downforce * c.vf * c.vf;
  const transfer = (spec.mass * c.af * spec.cgHeight) / L;
  const weight = spec.mass * GRAVITY;
  const Fzf = Math.max(weight * 0.12, (weight * spec.cgToRear) / L - transfer + aero * 0.45);
  const Fzr = Math.max(weight * 0.12, (weight * spec.cgToFront) / L + transfer + aero * 0.55);

  // --- Longitudinal tyre demand per axle.
  const split = spec.drivetrain === 'FWD' ? 1 : spec.drivetrain === 'AWD' ? 0.4 : 0;
  const rolling = c.vf > 0 ? 1 : -1;
  const engineBrake = throttle < 0.05 && !reverse ? spec.mass * 0.45 : 0;
  const brakeForce = brake * spec.brakeG * spec.mass * GRAVITY * (c.offRoad ? 0.7 : 1) + engineBrake;
  const still = Math.abs(c.vf) < 0.3;
  const brakeSign = still ? c.vf / 0.3 : rolling;
  const maxF = mu * Fzf, maxR = mu * Fzr;
  // ABS and traction control stop short of the limit so there is always some steering left.
  const xF = clamp(drive * split - brakeForce * 0.62 * brakeSign, -maxF * 0.9, maxF * 0.88);
  const tc = spec.drivetrain === 'RWD' ? 0.9 : 0.86;
  let xR = clamp(drive * (1 - split) - brakeForce * 0.38 * brakeSign, -maxR * 0.86, maxR * tc);
  const latF = Math.sqrt(Math.max(0, 1 - (xF / maxF) ** 2));
  let latR = Math.sqrt(Math.max(0, 1 - (xR / maxR) ** 2));
  if (input.handbrake) {
    xR = -maxR * 0.55 * brakeSign;
    latR = 0.42;
  }

  // --- Lateral tyre forces from slip angle.
  const vRef = Math.max(Math.abs(c.vf), 3.5);
  const front = Math.atan2(c.vl + spec.cgToFront * c.yawRate, vRef) - c.steer * (c.vf < -0.5 ? -1 : 1);
  const rear = Math.atan2(c.vl - spec.cgToRear * c.yawRate, vRef);
  const yF = -tyre(front) * maxF * Math.max(latF, 0.3);
  // Rear is a touch grippier than the front: the default balance is safe understeer.
  const yR = -tyre(rear) * maxR * 1.06 * Math.max(latR, 0.3);
  c.slipF = clamp((Math.abs(front) - PEAK_SLIP * 0.9) / 0.16, 0, 1) * clamp(speed / 8, 0, 1);
  c.slipR = clamp((Math.abs(rear) - PEAK_SLIP * 0.9) / 0.16, 0, 1) * clamp(speed / 8, 0, 1);
  if (input.handbrake && speed > 6) c.slipR = Math.max(c.slipR, 0.7);

  // --- Integrate in the car frame.
  const cs = Math.cos(c.steer), sn = Math.sin(c.steer);
  const drag = spec.drag * c.vf * Math.abs(c.vf) + spec.mass * (c.offRoad ? 0.9 : 0.12) * clamp(c.vf, -1, 1);
  const slope = -GRAVITY * tp.grade * dirDot * spec.mass;
  const Ff = xF * cs - yF * sn + xR - drag + (still && brake > 0.1 ? 0 : slope);
  const Fl = xF * sn + yF * cs + yR;
  const inertia = spec.mass * spec.cgToFront * spec.cgToRear * 1.12;
  const torque = (yF * cs + xF * sn) * spec.cgToFront - yR * spec.cgToRear;

  c.af = damp(c.af, Ff / spec.mass, 14, dt);
  c.al = damp(c.al, Fl / spec.mass, 14, dt);
  const oldF = c.vf;
  c.vf += (Ff / spec.mass + c.vl * c.yawRate) * dt;
  c.vl += (Fl / spec.mass - oldF * c.yawRate) * dt;
  c.yawRate += (torque / inertia) * dt;
  // Gentle stability control, released by the handbrake so slides can be started on purpose.
  c.yawRate *= Math.exp(-(input.handbrake ? 0.4 : 1.5) * dt);

  // Below walking pace the slip-angle model is singular, so blend to pure rolling.
  const roll = 1 - clamp((speed - 1) / 3.5, 0, 1);
  if (roll > 0) {
    const k = 1 - Math.exp(-14 * roll * dt);
    c.yawRate += ((c.vf * Math.tan(c.steer)) / L - c.yawRate) * k;
    c.vl += (c.yawRate * spec.cgToRear - c.vl) * k;
  }

  c.yaw = wrapAngle(c.yaw + c.yawRate * dt);
  const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
  c.x += (c.vf * s + c.vl * k) * dt;
  c.z += (c.vf * k - c.vl * s) * dt;
  c.wheelSpin = (c.wheelSpin + (c.vf / spec.body.wheelRadius) * dt) % (Math.PI * 2);

  collideBarrier(c, track);
  track.locate(c.x, c.z, c.hint, tp);
  c.hint = tp.index;
  c.y = tp.y;
}

/** Apply a world-space velocity change to the car-frame velocity. */
function addWorldVelocity(c: CarState, dvx: number, dvz: number) {
  const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
  c.vf += dvx * s + dvz * k;
  c.vl += dvx * k - dvz * s;
}
export const worldVelocity = (c: Pick<CarState, 'yaw' | 'vf' | 'vl'>) => {
  const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
  return { x: c.vf * s + c.vl * k, z: c.vf * k - c.vl * s };
};

function collideBarrier(c: CarState, track: Track) {
  // Test nose and tail, so a car sliding sideways hits with its end and is turned by the wall.
  for (const end of [1, -1]) {
    const ox = Math.sin(c.yaw) * CAR_HALF_LENGTH * 0.62 * end;
    const oz = Math.cos(c.yaw) * CAR_HALF_LENGTH * 0.62 * end;
    track.locate(c.x + ox, c.z + oz, c.hint, tp);
    const over = Math.abs(tp.lateral) + CAR_RADIUS - track.barrier;
    if (over <= 0) continue;
    // Lateral is positive to the left; the wall normal points back to the road.
    const side = Math.sign(tp.lateral);
    const nx = -side * tp.tz, nz = side * tp.tx;
    c.x += nx * over;
    c.z += nz * over;
    const v = worldVelocity(c);
    const vn = v.x * nx + v.z * nz;
    if (vn < 0) {
      addWorldVelocity(c, nx * -vn * 1.25, nz * -vn * 1.25);
      const scrub = Math.min(0.25, -vn * 0.014);
      c.vf *= 1 - scrub;
      c.yawRate += (oz * nx - ox * nz) * -vn * 0.12;
      c.yawRate = clamp(c.yawRate, -3, 3);
      c.hit = Math.max(c.hit, -vn);
    }
  }
}

export interface Obstacle { x: number; z: number; yaw: number; vf: number; vl: number }

/**
 * Resolve this car's half of a contact. Whoever simulates the other car resolves
 * its own half, so both sides agree without either one owning the collision.
 */
export function collideCar(c: CarState, o: Obstacle) {
  if ((c.x - o.x) ** 2 + (c.z - o.z) ** 2 > 36) return;
  const ov = worldVelocity(o);
  for (const a of [1.15, -1.15]) for (const b of [1.15, -1.15]) {
    const ax = Math.sin(c.yaw) * a, az = Math.cos(c.yaw) * a;
    const dx = c.x + ax - (o.x + Math.sin(o.yaw) * b), dz = c.z + az - (o.z + Math.cos(o.yaw) * b);
    const d = Math.hypot(dx, dz);
    if (d >= CAR_RADIUS * 2 || d < 1e-4) continue;
    const nx = dx / d, nz = dz / d, push = (CAR_RADIUS * 2 - d) * 0.5;
    c.x += nx * push;
    c.z += nz * push;
    const v = worldVelocity(c);
    const vn = (v.x - ov.x) * nx + (v.z - ov.z) * nz;
    if (vn < 0) {
      const j = -vn * 0.62;
      addWorldVelocity(c, nx * j, nz * j);
      c.yawRate = clamp(c.yawRate + (az * nx - ax * nz) * j * 0.12, -3, 3);
      c.hit = Math.max(c.hit, -vn);
    }
  }
}
