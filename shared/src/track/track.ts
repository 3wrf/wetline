import { GRAVITY } from '../constants.ts';
import { clamp, lerp, wrap } from '../math.ts';
import type { CarSpec } from '../vehicle/cars.ts';
import { Terrain } from './terrain.ts';
import { getTrackDef, type TrackDef } from './tracks.ts';

/** A position expressed in track space. `lateral` is positive to the left of travel. */
export interface TrackPoint {
  index: number;
  s: number;
  lateral: number;
  y: number;
  tx: number; tz: number;
  grade: number;
  curvature: number;
}

const SPACING = 2;
/** Grid sits this far before the start line. */
export const START_S = 130;

/** Uniformly resampled closed circuit, with fast track-space lookups. */
export class Track {
  readonly def: TrackDef;
  readonly halfWidth: number;
  /** Lateral distance of the barrier face from the centreline. */
  readonly barrier: number;
  readonly length: number;
  readonly step: number;
  readonly count: number;
  readonly px: Float32Array; readonly py: Float32Array; readonly pz: Float32Array;
  readonly tx: Float32Array; readonly tz: Float32Array;
  readonly grade: Float32Array;
  readonly curvature: Float32Array;
  /** Lateral offset of the racing line, and the line's own curvature. */
  readonly line: Float32Array;
  readonly lineCurvature: Float32Array;
  /** Where the bridge and the tunnel begin and end, metres along the road. */
  readonly bridge: readonly [number, number] | null = null;
  readonly tunnel: readonly [number, number] | null = null;
  private land: Terrain | null = null;

  constructor(def: TrackDef) {
    this.def = def;
    this.halfWidth = def.halfWidth;
    this.barrier = def.halfWidth + def.runoff;
    const dense = catmullRom(def.points, 60);
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1]!, b = dense[i % dense.length]!;
      cum.push(cum[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = cum[dense.length]!;
    const n = (this.count = Math.round(this.length / SPACING));
    this.step = this.length / n;
    const arr = () => new Float32Array(n);
    this.px = arr(); this.py = arr(); this.pz = arr(); this.tx = arr(); this.tz = arr();
    this.grade = arr(); this.curvature = arr(); this.line = arr(); this.lineCurvature = arr();
    for (let i = 0, j = 0; i < n; i++) {
      const s = i * this.step;
      while (cum[j + 1]! < s) j++;
      const t = (s - cum[j]!) / (cum[j + 1]! - cum[j]!);
      const a = dense[j]!, b = dense[(j + 1) % dense.length]!;
      this.px[i] = lerp(a[0], b[0], t);
      this.pz[i] = lerp(a[1], b[1], t);
      this.py[i] = lerp(a[2], b[2], t);
    }
    smooth(this.py, 12, 4);
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n;
      const dx = this.px[b]! - this.px[a]!, dz = this.pz[b]! - this.pz[a]!, d = Math.hypot(dx, dz);
      this.tx[i] = dx / d;
      this.tz[i] = dz / d;
      this.grade[i] = (this.py[b]! - this.py[a]!) / d;
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n;
      // Positive curvature bends left.
      this.curvature[i] = (this.tz[a]! * this.tx[b]! - this.tx[a]! * this.tz[b]!) / (2 * this.step);
    }
    smooth(this.curvature, 2, 2);
    if (def.free) {
      const at = (p: number) => cum[p * 60]!;
      this.bridge = [at(def.free.bridge[0]), at(def.free.bridge[1])];
      this.tunnel = [at(def.free.tunnel[0]), at(def.free.tunnel[1])];
    }
    this.solveRacingLine();
  }

  /** The shape of the country round the road. Worked out on first use: a server never needs it. */
  get terrain() { return (this.land ??= new Terrain(this)); }

  /** How far to the side a car can go at this point: the barrier, or the open country narrowing toward a bridge or tunnel. */
  limitAt(s: number) {
    const f = this.def.free;
    if (!f) return this.barrier;
    let limit = f.reach;
    for (const [a, b] of [this.bridge!, this.tunnel!]) {
      const away = Math.max(0, a - s, s - b);
      limit = Math.min(limit, this.barrier + Math.max(0, away - 12) * 0.62);
    }
    return limit;
  }

  /** Height of the ground at a point already located on the track, and its slope toward x and z. */
  ground(x: number, z: number, p: TrackPoint, out: { y: number; dx: number; dz: number }) {
    out.y = p.y; out.dx = p.grade * p.tx; out.dz = p.grade * p.tz;
    const off = Math.abs(p.lateral) - this.barrier;
    if (!this.def.free || off <= 0) return out;
    const k = clamp(off / 4, 0, 1), t = this.terrain, h = t.height(x, z);
    out.dx = lerp(out.dx, (t.height(x + 1.2, z) - t.height(x - 1.2, z)) / 2.4, k);
    out.dz = lerp(out.dz, (t.height(x, z + 1.2) - t.height(x, z - 1.2)) / 2.4, k);
    out.y = lerp(p.y, h, k);
    return out;
  }

  /** Nearest point on the circuit. Pass the previous index as `hint` for an O(1) local search. */
  locate(x: number, z: number, hint: number, out: TrackPoint): TrackPoint {
    const n = this.count;
    let best = -1, bestD = Infinity;
    const test = (i: number) => {
      const d = (this.px[i]! - x) ** 2 + (this.pz[i]! - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    };
    if (hint >= 0) for (let k = -8; k <= 8; k++) test((hint + k + n) % n);
    if (hint < 0 || bestD > 40 * 40) {
      bestD = Infinity;
      for (let i = 0; i < n; i++) test(i);
    }
    // Refine onto the segment either side of the nearest sample.
    const along = (x - this.px[best]!) * this.tx[best]! + (z - this.pz[best]!) * this.tz[best]!;
    const i = along < 0 ? (best + n - 1) % n : best;
    const j = (i + 1) % n;
    const ex = this.px[j]! - this.px[i]!, ez = this.pz[j]! - this.pz[i]!;
    const t = clamp(((x - this.px[i]!) * ex + (z - this.pz[i]!) * ez) / (ex * ex + ez * ez), 0, 1);
    let tx = lerp(this.tx[i]!, this.tx[j]!, t), tz = lerp(this.tz[i]!, this.tz[j]!, t);
    const m = Math.hypot(tx, tz);
    tx /= m; tz /= m;
    out.index = i;
    out.s = wrap((i + t) * this.step, this.length);
    out.lateral = (x - (this.px[i]! + ex * t)) * tz - (z - (this.pz[i]! + ez * t)) * tx;
    out.y = lerp(this.py[i]!, this.py[j]!, t);
    out.tx = tx; out.tz = tz;
    out.grade = lerp(this.grade[i]!, this.grade[j]!, t);
    out.curvature = lerp(this.curvature[i]!, this.curvature[j]!, t);
    return out;
  }

  /** World position for a track-space coordinate. */
  at(s: number, lateral = 0) {
    const f = wrap(s, this.length) / this.step;
    const i = Math.floor(f) % this.count, j = (i + 1) % this.count, t = f - Math.floor(f);
    const tx = lerp(this.tx[i]!, this.tx[j]!, t), tz = lerp(this.tz[i]!, this.tz[j]!, t);
    return {
      x: lerp(this.px[i]!, this.px[j]!, t) + tz * lateral,
      y: lerp(this.py[i]!, this.py[j]!, t),
      z: lerp(this.pz[i]!, this.pz[j]!, t) - tx * lateral,
      yaw: Math.atan2(tx, tz),
      index: i,
    };
  }

  /** Staggered two-wide grid, pole at slot 0. */
  gridSlot(slot: number) {
    return this.at(START_S - 6 - slot * 7.5, slot % 2 === 0 ? 2.6 : -2.6);
  }

  /** Distance travelled past the start line, 0..length. */
  lapDistance(s: number) {
    return wrap(s - START_S, this.length);
  }

  /** Straighten the path inside the road by repeatedly pulling each point toward its neighbours' midpoint. */
  private solveRacingLine() {
    const n = this.count, room = this.halfWidth - 1.7;
    const q = this.line;
    for (const stride of [16, 8, 4, 2, 1]) {
      for (let pass = 0; pass < 120; pass++) {
        for (let i = 0; i < n; i++) {
          const a = (i + n - stride) % n, b = (i + stride) % n;
          const mx = (this.px[a]! + this.tz[a]! * q[a]! + this.px[b]! + this.tz[b]! * q[b]!) / 2;
          const mz = (this.pz[a]! - this.tx[a]! * q[a]! + this.pz[b]! - this.tx[b]! * q[b]!) / 2;
          const want = (mx - this.px[i]!) * this.tz[i]! - (mz - this.pz[i]!) * this.tx[i]!;
          q[i] = clamp(lerp(q[i]!, want, 0.6), -room, room);
        }
      }
    }
    smooth(q, 3, 2);
    const w = 3;
    for (let i = 0; i < n; i++) {
      const P = (k: number) => {
        const j = (k + n) % n;
        return [this.px[j]! + this.tz[j]! * q[j]!, this.pz[j]! - this.tx[j]! * q[j]!] as const;
      };
      const [ax, az] = P(i - w), [bx, bz] = P(i), [cx, cz] = P(i + w);
      const cross = (bz - az) * (cx - bx) - (bx - ax) * (cz - bz);
      const den = Math.hypot(bx - ax, bz - az) * Math.hypot(cx - bx, cz - bz) * Math.hypot(cx - ax, cz - az);
      this.lineCurvature[i] = (2 * cross) / den;
    }
    smooth(this.lineCurvature, 2, 2);
  }

  /** Target speed at every sample for a given car: corner limit, then a backward braking pass. */
  speedProfile(spec: CarSpec, margin = 0.9): Float32Array {
    const n = this.count, v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.max(Math.abs(this.lineCurvature[i]!), 1e-4);
      const m = spec.grip * margin;
      // Solve v^2 k = mu (g + D v^2 / m) including downforce.
      const den = k - (m * spec.downforce) / spec.mass;
      v[i] = den <= 0 ? 110 : Math.min(110, Math.sqrt((m * GRAVITY) / den));
    }
    const decel = Math.min(spec.brakeG, spec.grip) * GRAVITY * 0.72 * margin;
    for (let i = 2 * n - 1; i >= 0; i--) {
      const a = i % n, b = (a + 1) % n;
      v[a] = Math.min(v[a]!, Math.sqrt(v[b]! ** 2 + 2 * decel * this.step));
    }
    return v;
  }
}

function catmullRom(pts: TrackDef['points'], per: number) {
  const n = pts.length, out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p = [pts[(i + n - 1) % n]!, pts[i]!, pts[(i + 1) % n]!, pts[(i + 2) % n]!] as const;
    // Centripetal parameterisation: no cusps or loops with uneven control points.
    const k = [0, 0, 0, 0];
    for (let j = 1; j < 4; j++) k[j] = k[j - 1]! + Math.sqrt(Math.hypot(p[j]![0] - p[j - 1]![0], p[j]![1] - p[j - 1]![1]));
    for (let q = 0; q < per; q++) {
      const t = lerp(k[1]!, k[2]!, q / per);
      const c = [0, 1, 2].map((d) => {
        const L = (a: number, b: number, va: number, vb: number) => ((k[b]! - t) * va + (t - k[a]!) * vb) / (k[b]! - k[a]!);
        const a1 = L(0, 1, p[0][d]!, p[1][d]!), a2 = L(1, 2, p[1][d]!, p[2][d]!), a3 = L(2, 3, p[2][d]!, p[3][d]!);
        const b1 = L(0, 2, a1, a2), b2 = L(1, 3, a2, a3);
        return L(1, 2, b1, b2);
      });
      out.push([c[0]!, c[1]!, c[2]!]);
    }
  }
  return out;
}

function smooth(a: Float32Array, radius: number, passes: number) {
  const n = a.length;
  for (let p = 0; p < passes; p++) {
    const src = a.slice();
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += src[(i + k + n) % n]!;
      a[i] = sum / (2 * radius + 1);
    }
  }
}

const cache = new Map<string, Track>();
export function loadTrack(id: string): Track {
  const def = getTrackDef(id);
  let t = cache.get(def.id);
  if (!t) cache.set(def.id, (t = new Track(def)));
  return t;
}
