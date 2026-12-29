import { GRAVITY } from '../constants.ts';
import { clamp, damp, lerp, wrapAngle } from '../math.ts';
import type { Track, TrackPoint } from '../track/track.ts';
import type { CarSpec } from './cars.ts';

export interface CarInput {
  /** -1..1, positive steers left. */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  boost: boolean;
  /** Driving help, 0 or absent for none. Only a player's own car uses it. */
  assist?: number;
  /** Safe speed at every track sample. When given, the car eases itself down for corners. */
  pace?: Float32Array | null;
}
export const NO_INPUT: Readonly<CarInput> = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };

export interface CarState {
  x: number; y: number; z: number;
  yaw: number;
  /** Velocity in the car frame: forward, and leftwards. */
  vf: number; vl: number;
  yawRate: number;
  steer: number;
  /** The steering wheel as the assists see it: the key or stick, smoothed. */
  wheel: number;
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
    x, y, z, yaw, vf: 0, vl: 0, yawRate: 0, steer: 0, wheel: 0, gear: 0, rpm: 0, shift: 0, boost: 0.5, boosting: false,
    braking: false, af: 0, al: 0, slipF: 0, slipR: 0, wheelSpin: 0, hint: -1, offRoad: false, hit: 0,
  };
}

// Magic-formula shape shared by both axles: rises to a peak near 7 degrees of slip, then falls away.
const B = 11, C = 1.45;
const tyre = (slip: number) => Math.sin(C * Math.atan(B * slip));
/** Slip angle that gives a share of peak grip. */
const slipFor = (share: number) => Math.tan(Math.asin(clamp(share, -0.97, 0.97)) / C) / B;
export const PEAK_SLIP = Math.tan(Math.PI / 2 / C) / B;

/**
 * Driving help also gives the tyres this much more sideways hold than real ones. True grip turns a car
 * 25 degrees a second at motorway speed, which on a keyboard feels like steering a lorry.
 */
export const TURN_HELP = 0.6;
/** Speed lost to a fully held turn at racing speed, in m/s each second. */
const SCRUB = 8;
const BOOST_POWER = 0.42;
const BOOST_DRAIN = 1 / 4.2;
export const CAR_HALF_LENGTH = 2.25;
export const CAR_RADIUS = 1.0;

const tp: TrackPoint = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 1, grade: 0, curvature: 0 };
const land = { y: 0, dx: 0, dz: 0 };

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
  const open = !!track.def.free, wild = open && Math.abs(tp.lateral) > track.halfWidth + 3;
  const dirDot = Math.sin(c.yaw) * tp.tx + Math.cos(c.yaw) * tp.tz;

  const help = clamp(input.assist ?? 0, 0, 1);
  const mu = spec.grip * (c.offRoad ? (open ? 0.78 : 0.62 + 0.13 * help) : 1), hold = 1 + TURN_HELP * help * clamp((speed - 4) / 8, 0, 1);

  // --- Steering: rate limited, and capped near the angle the front tyres can use at this speed.
  const usable = Math.atan((L * mu * GRAVITY * 1.05) / Math.max(speed * speed, 1)) + PEAK_SLIP * 0.95;
  const beta = c.vf > 5 ? Math.atan2(c.vl, c.vf) : 0;
  const limit = Math.min(spec.maxSteer, usable);
  // Leaning into a slide: the wheels follow the direction of travel, as real caster does.
  const caster = clamp(beta * 0.75, -0.42, 0.42);
  const target = clamp(input.steer * limit + (Math.abs(beta) > 0.06 ? caster : 0), -spec.maxSteer, spec.maxSteer);
  let wantYaw = 0;
  if (help > 0) {
    // A key is all or nothing, so turn it into a quick hand on a wheel, a little calmer at speed.
    // Nothing here knows where the road goes: with no key held the car runs straight, and only the player turns it.
    const back = input.steer * c.wheel < 0 || Math.abs(input.steer) < Math.abs(c.wheel);
    const rate = (4.5 + spec.feel.turn * 1.1) * (back ? 2.2 : 1) * (1 - 0.3 * clamp(speed / 70, 0, 1));
    c.wheel += clamp(input.steer - c.wheel, -rate * dt, rate * dt);
    const v = Math.max(c.vf, 1);
    // The tightest turn the tyres can really hold here, downforce included.
    const most = Math.min((v * Math.tan(spec.maxSteer)) / L, (mu * hold * (GRAVITY + (spec.downforce * v * v) / spec.mass) * 0.93) / v);
    wantYaw = c.wheel * most * (1 - 0.18 * clamp(v / 60, 0, 1));
  }
  if (help > 0 && c.vf > 3) {
    // Point the front tyres at the slip angle that produces that turn. Because it is measured from
    // where the car is really going, a slide is countersteered without the player asking.
    const share = (c.vf * wantYaw) / (mu * hold * (GRAVITY + (spec.downforce * c.vf * c.vf) / spec.mass));
    const point = Math.atan2(c.vl + spec.cgToFront * c.yawRate, c.vf) + slipFor(share) + (wantYaw - c.yawRate) * 0.09;
    c.steer = damp(c.steer, clamp(lerp(target, point, help), -spec.maxSteer, spec.maxSteer), 24, dt);
  } else c.steer = damp(c.steer, target, 11, dt);

  // --- Pedals. Holding the brake at a standstill selects reverse.
  let throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1);
  if (help > 0 && input.pace && !wild && c.vf > 8 && dirDot > 0.5) {
    const over = c.vf - input.pace[(tp.index + Math.round((c.vf * 0.12) / track.step)) % track.count]!;
    if (over > 0) { throttle *= clamp(1 - over * 0.7, 0, 1); brake = Math.max(brake, clamp((over - 0.6) * 0.3, 0, 0.9)); }
  }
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
  const engineBrake = throttle < 0.05 && !reverse ? spec.mass * (0.45 + 1.6 * help) : 0;
  const brakeForce = brake * spec.brakeG * spec.mass * GRAVITY * (c.offRoad ? 0.7 : 1) + engineBrake;
  const still = Math.abs(c.vf) < 0.3;
  const brakeSign = still ? c.vf / 0.3 : rolling;
  const maxF = mu * Fzf, maxR = mu * Fzr;
  // ABS and traction control stop short of the limit so there is always some steering left.
  let xF = clamp(drive * split - brakeForce * 0.62 * brakeSign, -maxF * 0.9, maxF * 0.88);
  const tc = spec.drivetrain === 'RWD' ? 0.9 : 0.86;
  let xR = clamp(drive * (1 - split) - brakeForce * 0.38 * brakeSign, -maxR * 0.86, maxR * tc);
  // With help, front tyres that are busy turning are not also asked to pull.
  if (help > 0 && xF > 0 && c.vf > 3) {
    const turning = clamp((c.vf * Math.abs(wantYaw) * spec.mass) / (mu * hold * (weight + aero)), 0, 1);
    xF = Math.min(xF, maxF * lerp(0.88, 0.9 * Math.sqrt(1 - turning * turning) + 0.05, help));
  }
  const latF = Math.sqrt(Math.max(0, 1 - (xF / maxF) ** 2));
  let latR = Math.sqrt(Math.max(0, 1 - (xR / maxR) ** 2));
  // With help, power that would only spin the wheels is held back while the car is sideways.
  if (help > 0 && xR > 0) xR *= 1 - 0.6 * help * clamp((Math.abs(beta) - spec.feel.slide * 0.6) / 0.25, 0, 1);
  if (input.handbrake) {
    xR = -maxR * 0.55 * brakeSign;
    latR = 0.42;
  }

  // --- Lateral tyre forces from slip angle.
  const vRef = Math.max(Math.abs(c.vf), 3.5);
  const front = Math.atan2(c.vl + spec.cgToFront * c.yawRate, vRef) - c.steer * (c.vf < -0.5 ? -1 : 1);
  const rear = Math.atan2(c.vl - spec.cgToRear * c.yawRate, vRef);
  // Real tyres share one budget between braking and turning, so braking in a corner sends the car straight on.
  // With help the turn comes first: the brakes slow the car and it still goes where it is pointed.
  const keep = lerp(0.3, 0.92, help);
  const yF = -tyre(front) * maxF * hold * Math.max(latF, keep);
  // Rear is a touch grippier than the front: the default balance is safe understeer.
  const yR = -tyre(rear) * maxR * 1.06 * hold * Math.max(latR, input.handbrake ? 0.3 : keep);
  c.slipF = clamp((Math.abs(front) - PEAK_SLIP * 0.9) / 0.16, 0, 1) * clamp(speed / 8, 0, 1);
  c.slipR = clamp((Math.abs(rear) - PEAK_SLIP * 0.9) / 0.16, 0, 1) * clamp(speed / 8, 0, 1);
  if (input.handbrake && speed > 6) c.slipR = Math.max(c.slipR, 0.7);

  // --- Integrate in the car frame.
  const cs = Math.cos(c.steer), sn = Math.sin(c.steer);
  const drag = spec.drag * c.vf * Math.abs(c.vf) + spec.mass * (c.offRoad ? (open ? 0.5 : 0.9) : 0.12) * clamp(c.vf, -1, 1);
  track.ground(c.x, c.z, tp, land);
  // A hard turn at speed scrubs some of it off, so the car tightens into the corner instead of running wide.
  const bite = open ? 0 : help * c.wheel ** 4 * clamp((c.vf - 27) / 16, 0, 1);
  const scrub = spec.mass * SCRUB * bite;
  const slope = -GRAVITY * (land.dx * Math.sin(c.yaw) + land.dz * Math.cos(c.yaw)) * spec.mass;
  const Ff = xF * cs - yF * sn + xR - drag - scrub + (still && brake > 0.1 ? 0 : slope);
  const Fl = xF * sn + yF * cs + yR;
  const inertia = spec.mass * spec.cgToFront * spec.cgToRear * 1.12;
  const torque = (yF * cs + xF * sn) * spec.cgToFront - yR * spec.cgToRear;

  c.af = damp(c.af, Ff / spec.mass, 14, dt);
  c.al = damp(c.al, Fl / spec.mass, 14, dt);
  const oldF = c.vf;
  c.vf += (Ff / spec.mass + c.vl * c.yawRate) * dt;
  c.vl += (Fl / spec.mass - oldF * c.yawRate) * dt;
  c.yawRate += (torque / inertia) * dt;
  if (help > 0 && c.vf > 3) {
    const grip = clamp((c.vf - 3) / 6, 0, 1) * help, loose = input.handbrake ? 0.25 : 1;
    c.yawRate += (wantYaw - c.yawRate) * (1 - Math.exp(-(spec.feel.settle * 1.5 + 2) * loose * grip * dt));
    // Small sideways creep is turned into going where the nose points, so letting go of the key
    // leaves the car straight instead of wagging back. Real slides are left alone.
    if (!input.handbrake) {
      const b = Math.atan2(c.vl, c.vf), turn = b * (1 - Math.exp(-9 * grip * clamp(1.6 - Math.abs(b) / 0.1, 0, 1) * dt)), v = Math.hypot(c.vf, c.vl);
      c.vf = v * Math.cos(b - turn); c.vl = v * Math.sin(b - turn);
      // And the body is not swung past straight by the tyres catching up.
      if (Math.abs(c.wheel) < 0.05 && Math.abs(b) < 0.12) c.yawRate *= Math.exp(-14 * grip * dt);
    }
    // Past the angle this car likes to slide at, swing the body back toward its path.
    const most = spec.feel.slide + (input.handbrake ? 0.45 : 0), past = Math.abs(beta) - most;
    if (past > 0) c.yawRate += Math.sign(beta) * Math.min(past, 0.6) * 26 * grip * dt;
  }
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

  if (track.def.free) turnBack(c, track, dt);
  collideBarrier(c, track, help);
  track.locate(c.x, c.z, c.hint, tp);
  c.hint = tp.index;
  c.y = track.ground(c.x, c.z, tp, land).y;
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

/** Open country has an end, but no wall is felt there: the car is slowed on its way out and eased round toward the road. */
function turnBack(c: CarState, track: Track, dt: number) {
  track.locate(c.x, c.z, c.hint, tp);
  const limit = track.limitAt(tp.s);
  if (limit < track.barrier + 20) return;
  const k = clamp((Math.abs(tp.lateral) - (limit - 38)) / 30, 0, 1);
  if (k <= 0) return;
  const side = Math.sign(tp.lateral), nx = side * tp.tz, nz = -side * tp.tx, v = worldVelocity(c), out = v.x * nx + v.z * nz;
  if (out <= 0) return;
  const cut = out * (1 - Math.exp(-5 * k * k * dt));
  addWorldVelocity(c, -nx * cut, -nz * cut);
  // Turn along the road, whichever way the car was already heading, and a little inward.
  const way = Math.sin(c.yaw) * tp.tx + Math.cos(c.yaw) * tp.tz < 0 ? -1 : 1;
  c.yaw = wrapAngle(c.yaw + wrapAngle(Math.atan2(way * tp.tx - nx * 0.25, way * tp.tz - nz * 0.25) - c.yaw) * (1 - Math.exp(-2.6 * k * dt)));
}

function collideBarrier(c: CarState, track: Track, help: number) {
  // Test nose and tail, so a car sliding sideways hits with its end and is turned by the wall.
  for (const end of [1, -1]) {
    const ox = Math.sin(c.yaw) * CAR_HALF_LENGTH * 0.62 * end;
    const oz = Math.cos(c.yaw) * CAR_HALF_LENGTH * 0.62 * end;
    track.locate(c.x + ox, c.z + oz, c.hint, tp);
    const over = Math.abs(tp.lateral) + CAR_RADIUS - track.limitAt(tp.s);
    if (over <= 0) continue;
    // Lateral is positive to the left; the wall normal points back to the road.
    const side = Math.sign(tp.lateral);
    const nx = -side * tp.tz, nz = side * tp.tx;
    c.x += nx * over;
    c.z += nz * over;
    const v = worldVelocity(c);
    const vn = v.x * nx + v.z * nz;
    if (vn < 0) {
      const bounce = 1.25 - 0.17 * help;
      addWorldVelocity(c, nx * -vn * bounce, nz * -vn * bounce);
      const scrub = Math.min(0.25, -vn * 0.014) * (1 - 0.45 * help);
      c.vf *= 1 - scrub;
      c.yawRate += (oz * nx - ox * nz) * -vn * 0.12 * (1 - 0.6 * help);
      // With help the car slides along the wall and is turned back down the road.
      if (help > 0 && c.vf > 2) c.yaw = wrapAngle(c.yaw + clamp(wrapAngle(Math.atan2(tp.tx, tp.tz) - c.yaw), -0.5, 0.5) * 0.35 * help);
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
