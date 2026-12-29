import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '@shared/math.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import type { CarStyle } from './carStyle.ts';

export type P2 = readonly [number, number];
export type P3 = readonly [number, number, number];
export interface Hit { p: P3; n: P3 }

type Keys = readonly P2[];
/** Smooth curve through keyed values, without overshoot. Keys run in increasing order. */
export const curve = (keys: Keys, x: number) => {
  let i = 0;
  while (i < keys.length - 2 && x > keys[i + 1]![0]) i++;
  const [a, va] = keys[i]!, [b, vb] = keys[i + 1]!, h = b - a;
  const slope = (k: number) => {
    const p = keys[k - 1], c = keys[k]!, n = keys[k + 1];
    if (!p) return ((n![1] - c[1]) / (n![0] - c[0])) * 1.0;
    if (!n) return (c[1] - p[1]) / (c[0] - p[0]);
    const l = (c[1] - p[1]) / (c[0] - p[0]), r = (n[1] - c[1]) / (n[0] - c[0]);
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
  };
  const t = clamp((x - a) / h, 0, 1), t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * va + (t3 - 2 * t2 + t) * h * slope(i) + (-2 * t3 + 3 * t2) * vb + (t3 - t2) * h * slope(i + 1);
};
/** The same curve sampled finely: the bodywork asks for these millions of times. */
const table = (keys: Keys) => {
  const N = 2048, lo = keys[0]![0], k = N / (keys.at(-1)![0] - lo), t = Float64Array.from({ length: N + 2 }, (_, i) => curve(keys, lo + Math.min(i, N) / k));
  return (x: number) => { const f = clamp((x - lo) * k, 0, N), i = f | 0; return t[i]! + (t[i + 1]! - t[i]!) * (f - i); };
};
type Table = (x: number) => number;
const bump = (x: number, w: number) => Math.exp(-((x / w) ** 2));
const norm = (x: number, y: number, z: number): P3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
export const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const along = (h: Hit, d: number): P3 => [h.p[0] + h.n[0] * d, h.p[1] + h.n[1] * d, h.p[2] + h.n[2] * d];

/**
 * The bodywork as two analytic surfaces over the left half of the car:
 *   belt  wraps around it: front bumper, flank, rear bumper
 *   top   bonnet, wing tops and rear deck
 * plus the greenhouse. Everything else (lamps, grilles, vents, seams) is placed by
 * projecting onto these, so parts always sit flush.
 */
export class CarSurface {
  readonly W: number; readonly zF: number; readonly zR: number; readonly zN: number; readonly zT: number;
  readonly zC: number; readonly zE: number; readonly zRf: number; readonly zRr: number;
  readonly arch: number;
  private readonly ox: number[] = []; private readonly oz: number[] = []; private readonly nx: number[] = []; private readonly nz: number[] = [];
  private readonly hood: Table; private readonly crown: Table; private readonly plan: Table; private readonly roofY: Table;
  readonly baseX: number; readonly railX: number;

  constructor(readonly spec: CarSpec, readonly st: CarStyle) {
    const b = spec.body, L = b.length;
    this.W = b.width / 2; this.zF = spec.cgToFront; this.zR = -spec.cgToRear;
    const zc = (this.zF + this.zR) / 2 + st.shift;
    this.zN = zc + L / 2; this.zT = zc - L / 2;
    [this.zC, this.zRf, this.zRr, this.zE] = b.cabin.map((c) => this.zN - c * L) as [number, number, number, number];
    this.arch = b.wheelRadius + st.archGap;
    const zM = (this.zC + this.zR) / 2 + 0.1, rev = (k: P2[]) => table(k.sort((p, q) => p[0] - q[0]));
    const [hN, hF, hC, hE, hT] = st.hood, [cN, cF, cC, cM, cR, cT] = st.crown;
    this.hood = rev([[this.zN, hN], [this.zF, hF], [this.zC, hC], [Math.min(this.zE, this.zR + 0.35), hE], [this.zT, hT]]);
    this.crown = rev([[this.zN, cN], [this.zF, cF], [Math.min(this.zC, this.zF - this.arch - 0.12), cC], [zM - 0.2, cM], [this.zR, cR], [this.zT, cT]]);
    const [pN, pM, pT] = st.plan;
    this.plan = rev([[this.zN, pN], [this.zF, 1], [zM, pM], [this.zR, 1], [this.zT, pT]]);
    this.baseX = this.W * b.cabinWidth * 1.06; this.railX = this.W * b.cabinWidth * st.tumble;
    const yC = this.topY(this.baseX * 0.8, this.zC) - 0.03, yE = this.topY(this.baseX * 0.8, this.zE) - 0.03, mid = (this.zRf + this.zRr) / 2;
    this.roofY = rev([[this.zE, yE], [this.zE + (this.zRr - this.zE) * 0.5, lerp(yE, b.roof - 0.015, st.fastback)], [this.zRr, b.roof - 0.018], [mid, b.roof], [this.zRf, b.roof - 0.022], [this.zRf + (this.zC - this.zRf) * 0.5, lerp(b.roof, yC, 0.44)], [this.zC, yC]]);

    // Plan outline from the middle of the nose, round the flank, to the middle of the tail; evenly spaced.
    const raw: [number, number][] = [], K = 90;
    const end = (z0: number, dir: number, R: number, p: number, w: number) => Array.from({ length: K + 1 }, (_, i): [number, number] => {
      const a = (i / K) * (Math.PI / 2), z = z0 - dir * R * (1 - Math.cos(a) ** (2 / p));
      return [this.W * w * this.plan(z) * Math.sin(a) ** (2 / p), z];
    });
    raw.push(...end(this.zN, 1, st.nose[0], st.nose[1], 1));
    const z0 = this.zN - st.nose[0], z1 = this.zT + st.tail[0];
    for (let i = 1; i < 120; i++) { const z = lerp(z0, z1, i / 120); raw.push([this.W * this.plan(z), z]); }
    raw.push(...end(this.zT, -1, st.tail[0], st.tail[1], 1).reverse());
    const len = [0];
    for (let i = 1; i < raw.length; i++) len.push(len[i - 1]! + Math.hypot(raw[i]![0] - raw[i - 1]![0], raw[i]![1] - raw[i - 1]![1]));
    const N = 480, total = len.at(-1)!;
    for (let i = 0, k = 0; i <= N; i++) {
      const d = (i / N) * total;
      while (k < raw.length - 2 && len[k + 1]! < d) k++;
      const t = clamp((d - len[k]!) / Math.max(1e-9, len[k + 1]! - len[k]!), 0, 1);
      this.ox.push(lerp(raw[k]![0], raw[k + 1]![0], t)); this.oz.push(lerp(raw[k]![1], raw[k + 1]![1], t));
    }
    for (let i = 0; i <= N; i++) {
      const a = Math.max(0, i - 3), c = Math.min(N, i + 3), dx = this.ox[c]! - this.ox[a]!, dz = this.oz[c]! - this.oz[a]!, l = Math.hypot(dx, dz);
      this.nx.push(-dz / l); this.nz.push(dx / l);
    }
    this.nx[0] = 0; this.nz[0] = 1; this.nx[N] = 0; this.nz[N] = -1;
  }

  /** Height of bonnet, wings and deck above a point in plan. */
  topY(x: number, z: number) {
    const st = this.st, q = Math.abs(x) / (this.W * this.plan(z)), c = this.hood(z), h = this.crown(z);
    const front = smoothstep(this.zC - 0.1, this.zF, z), noseward = smoothstep(this.zN, this.zN - 0.35, z);
    // The wing rises off the bonnet along a defined valley, then rolls over at the shoulder.
    let y = c + (h - c) * smoothstep(0.42, 0.8, q);
    y += st.dome * noseward * front * (smoothstep(0.34, 0.27, q) - 0.25 * smoothstep(0.06, 0.0, q));
    y -= 0.012 * bump(q - 0.4, 0.05) * front * noseward;
    y -= 0.055 * clamp((q - 0.84) / 0.14, 0, 1.3) ** 2;
    y += st.duck * smoothstep(this.zT + 0.34, this.zT + 0.03, z) ** 2 * smoothstep(1, 0.75, q);
    return y;
  }
  private outline(s: number) {
    const n = this.ox.length - 1, f = clamp(s, 0, 1) * n, i = Math.min(n - 1, f | 0), t = f - i;
    return { x: lerp(this.ox[i]!, this.ox[i + 1]!, t), z: lerp(this.oz[i]!, this.oz[i + 1]!, t), nx: lerp(this.nx[i]!, this.nx[i + 1]!, t), nz: lerp(this.nz[i]!, this.nz[i + 1]!, t) };
  }
  /** s: 0 nose centre .. 1 tail centre. v: 0 bottom edge .. 1 shoulder. */
  belt(s: number, v: number): P3 {
    const o = this.outline(s), st = this.st, front = smoothstep(0.35, 0.95, o.nz), rear = smoothstep(0.35, 0.95, -o.nz), flank = 1 - front - rear;
    const inset = (t: number) => {
      const hi = clamp((t - st.line) / (1 - st.line), 0, 1), lo = clamp((st.line - t) / st.line, 0, 1);
      // Flank: rolls in to the shoulder, crisp character line, hollow door, bulging sill, tuck under.
      const f = 0.075 * hi ** 2 + 0.018 * smoothstep(0, 0.12, lo) + st.scallop * Math.sin(Math.PI * clamp(lo * 1.25, 0, 1)) - 0.016 * smoothstep(0.72, 0.8, lo) + 0.07 * clamp((lo - 0.88) / 0.12, 0, 1) ** 2;
      // Nose: raked back at the top, strong lower lip.
      const n = st.rake * clamp((t - 0.42) / 0.58, 0, 1) ** 1.6 + 0.03 * bump(t - 0.3, 0.12) + 0.05 * clamp((0.1 - t) / 0.1, 0, 1) ** 2;
      // Tail: overhanging lip, lamp band set in, bumper pushed out, undercut.
      const r = 0.02 * smoothstep(0.97, 0.9, t) + 0.045 * smoothstep(0.66, 0.74, t) * smoothstep(0.99, 0.9, t) + 0.0 + 0.1 * clamp((0.34 - t) / 0.34, 0, 1) ** 1.4;
      return f * flank + n * front + r * rear;
    };
    const topIn = inset(1), tx = o.x - o.nx * topIn, tz = o.z - o.nz * topIn;
    const yt = this.topY(Math.max(0, tx), tz), yb = this.spec.body.clearance + 0.02 * front + st.kick * rear, y = lerp(yb, yt, v);
    // Wheel-arch flares: a raised band concentric with each wheel.
    let out = -inset(v);
    const R = this.spec.body.wheelRadius;
    for (const zw of [this.zF, this.zR]) {
      const r = Math.hypot(o.z - zw, y - R), wide = zw === this.zF ? st.flare[0] : st.flare[1];
      out += wide * smoothstep(this.arch * st.flareSpan, this.arch * 1.06, r) * flank * smoothstep(1.02, 0.8, v);
    }
    return [Math.max(0, o.x + o.nx * out), y, o.z + o.nz * out];
  }
  /** t: 0 shoulder .. 1 centreline. */
  top(s: number, t: number): P3 {
    const e = this.belt(s, 1), o = this.outline(s), m = 1 - (o.x / this.W) ** 2;
    const zc = e[2] - Math.sign(o.nz) * 0.42 * clamp(m, 0, 1) ** 2 * smoothstep(0.02, 0.4, Math.abs(o.nz));
    const x = e[0] * (1 - t), z = lerp(e[2], zc, smoothstep(0, 1, t));
    return [x, t === 0 ? e[1] : this.topY(x, z), z];
  }

  /** Greenhouse. z along the car; t: 0 roof centre, 1 gutter rail, 2 base of the side glass. */
  cabin(z: number, t: number): P3 {
    const st = this.st, base = this.baseAt(z), yr = this.roofY(z), w = clamp(z > this.zRf ? (this.zC - z) / (this.zC - this.zRf) : z < this.zRr ? (z - this.zE) / (this.zRr - this.zE) : 1, 0, 1);
    const xr = lerp(base[0], this.railX * (1 - 0.06 * smoothstep(this.zRf, this.zRr, z)), Math.sin((w * Math.PI) / 2) ** 0.8);
    const yBase = Math.min(base[1], yr);
    const at = (q: number): P2 => {
      const a = Math.abs(q);
      if (a <= 1) return [xr * q, yr - 0.05 * w * a ** 2.4];
      const k = Math.min(a - 1, 1), y0 = yr - 0.05 * w;
      return [lerp(xr, base[0], k) + 0.022 * Math.sin(Math.PI * k) * w, lerp(y0, yBase, k)];
    };
    const d = 0.07, a = at(t - d), b = at(t + d), x = (a[0] + b[0]) / 2, y = t > 2 - d ? at(t)[1] : (a[1] + b[1]) / 2;
    // Screens are curved in plan: the middle sits further out than the pillars.
    const bow = (z > this.zRf ? st.screenBow : z < this.zRr ? -st.screenBow * 0.6 : 0) * (1 - w) * (1 - (x / Math.max(base[0], 0.01)) ** 2);
    return [Math.max(0, x), y, z + bow];
  }
  private baseAt(z: number): P2 {
    const taper = 1 - this.st.pinch * smoothstep(this.zRf - 0.3, this.zE, z) - 0.03 * smoothstep(this.zRf, this.zC, z), x = this.baseX * taper;
    return [x, this.topY(x, z) - 0.012];
  }

  // --- Normals and projection
  normalOf(f: (u: number, v: number) => P3, u: number, v: number, du = 0.0012, dv = 0.006): P3 {
    const a = sub(f(Math.min(1, u + du), v), f(Math.max(0, u - du), v)), b = sub(f(u, Math.min(1, v + dv)), f(u, Math.max(0, v - dv)));
    const n = cross(a, b);
    return Math.hypot(...n) < 1e-12 ? [0, 1, 0] : norm(...n);
  }
  beltHit(s: number, v: number): Hit { const f = (a: number, b: number) => this.belt(a, b), n = this.normalOf(f, s, v), p = f(s, v), o = this.outline(s); return { p, n: n[0] * o.nx + n[2] * o.nz < 0 ? [-n[0], -n[1], -n[2]] : n }; }
  topHit(x: number, z: number): Hit {
    const e = 0.004, y = this.topY(x, z);
    return { p: [x, y, z], n: norm(-(this.topY(x + e, z) - this.topY(Math.abs(x - e), z)) / (2 * e), 1, -(this.topY(x, z + e) - this.topY(x, z - e)) / (2 * e)) };
  }
  private vAt(s: number, y: number) { const a = this.belt(s, 0)[1], b = this.belt(s, 1)[1]; return clamp((y - a) / (b - a), 0, 1); }
  /** Point on the flank at a given station and height. */
  side(z: number, y: number): Hit {
    let lo = 0.05, hi = 0.95;
    for (let i = 0; i < 17; i++) { const m = (lo + hi) / 2; if (this.belt(m, this.vAt(m, y))[2] > z) lo = m; else hi = m; }
    return this.beltHit(lo, this.vAt(lo, y));
  }
  /** Point on the front or rear face at a given distance from the centreline and height. */
  end(front: boolean, x: number, y: number): Hit {
    let lo = 0, hi = 0.24;
    const at = (m: number) => (front ? m : 1 - m), ax = Math.abs(x);
    for (let i = 0; i < 17; i++) { const m = (lo + hi) / 2; if (this.belt(at(m), this.vAt(at(m), y))[0] < ax) lo = m; else hi = m; }
    const h = this.beltHit(at(lo), this.vAt(at(lo), y));
    return x < 0 ? { p: [-h.p[0], h.p[1], h.p[2]], n: [-h.n[0], h.n[1], h.n[2]] } : h;
  }
  /** Where the bonnet meets the nose, at a distance from the centreline. */
  noseEdge(x: number) { let lo = 0, hi = 0.24; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (this.belt(m, 1)[0] < x) lo = m; else hi = m; } return this.belt(lo, 1)[2]; }
  /** Bottom and top of the front or rear face on the centreline. */
  endRange(front: boolean): P2 { const s = front ? 0 : 1; return [this.belt(s, 0)[1], this.belt(s, 1)[1]]; }
}

// --- Mesh building --------------------------------------------------------------

/** Collects triangles for one material. */
export class Shell {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly uv: number[] = []; readonly col: number[] = [];
  private readonly c = new THREE.Color('#ffffff');
  color(c: string | THREE.Color) { this.c.set(c); return this; }
  vert(p: P3, n: P3, u = 0, v = 0) { this.pos.push(...p); this.nor.push(...n); this.uv.push(u, v); this.col.push(this.c.r, this.c.g, this.c.b); }
  /** A triangle, wound to agree with its normals. */
  tri(a: Hit, b: Hit, c: Hit, uv?: readonly [P2, P2, P2]) {
    const g = cross(sub(b.p, a.p), sub(c.p, a.p));
    if (Math.hypot(...g) < 1e-10) return;
    const flip = g[0] * (a.n[0] + b.n[0] + c.n[0]) + g[1] * (a.n[1] + b.n[1] + c.n[1]) + g[2] * (a.n[2] + b.n[2] + c.n[2]) < 0;
    const list = flip ? [a, c, b] : [a, b, c], u = uv && (flip ? [uv[0], uv[2], uv[1]] : uv);
    list.forEach((h, i) => this.vert(h.p, h.n, u?.[i]![0], u?.[i]![1]));
  }
  grid(nu: number, nv: number, f: (u: number, v: number) => Hit, uv?: (u: number, v: number) => P2) {
    const rows = Array.from({ length: nv + 1 }, (_, j) => Array.from({ length: nu + 1 }, (_, i) => f(i / nu, j / nv)));
    const w = (i: number, j: number): P2 => uv?.(i / nu, j / nv) ?? [i / nu, j / nv];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = rows[j]![i]!, b = rows[j]![i + 1]!, c = rows[j + 1]![i]!, d = rows[j + 1]![i + 1]!;
      this.tri(a, b, c, [w(i, j), w(i + 1, j), w(i, j + 1)]); this.tri(b, d, c, [w(i + 1, j), w(i + 1, j + 1), w(i, j + 1)]);
    }
  }
  /** Smooth grid whose normals come from its own shape. `out` settles which way it faces. */
  skin(nu: number, nv: number, f: (u: number, v: number) => P3, out: (p: P3) => P3) {
    const e = 1e-3;
    this.grid(nu, nv, (u, v) => {
      const p = f(u, v), a = sub(f(Math.min(1, u + e), v), f(Math.max(0, u - e), v)), b = sub(f(u, Math.min(1, v + e)), f(u, Math.max(0, v - e)));
      let n = cross(a, b);
      if (Math.hypot(...n) < 1e-14) n = out(p);
      n = norm(...n);
      const o = out(p);
      return { p, n: n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0 ? [-n[0], -n[1], -n[2]] : n };
    });
  }
  add(g: THREE.BufferGeometry) {
    const q = g.index ? g.toNonIndexed() : g, p = q.getAttribute('position'), n = q.getAttribute('normal'), t = q.getAttribute('uv');
    for (let i = 0; i < p.count; i++) this.vert([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], t?.getX(i), t?.getY(i));
    return this;
  }
  /** Like add, but the part brings its own colours. */
  keep(g: THREE.BufferGeometry) {
    const from = this.pos.length / 3; this.add(g);
    const c = (g.index ? g.toNonIndexed() : g).getAttribute('color');
    for (let i = 0; i < c.count; i++) { this.col[(from + i) * 3] = c.getX(i); this.col[(from + i) * 3 + 1] = c.getY(i); this.col[(from + i) * 3 + 2] = c.getZ(i); }
    return this;
  }
  /** Copy everything so far to the other side of the car. */
  mirror() {
    const n = this.pos.length / 3;
    for (let t = 0; t < n; t += 3) for (const k of [0, 2, 1]) {
      const i = t + k;
      this.pos.push(-this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!); this.nor.push(-this.nor[i * 3]!, this.nor[i * 3 + 1]!, this.nor[i * 3 + 2]!);
      this.uv.push(this.uv[i * 2]!, this.uv[i * 2 + 1]!); this.col.push(this.col[i * 3]!, this.col[i * 3 + 1]!, this.col[i * 3 + 2]!);
    }
    return this;
  }
  geometry() {
    // Neighbouring triangles share corners: merging them cuts memory and vertex work several times over.
    const n = this.pos.length / 3, bits = 2 ** Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(bits).fill(-1), from: number[] = [], index = new Uint32Array(n);
    const same = (a: number, b: number) => {
      for (let k = 0; k < 3; k++) if (Math.abs(this.pos[a * 3 + k]! - this.pos[b * 3 + k]!) > 1e-5 || Math.abs(this.nor[a * 3 + k]! - this.nor[b * 3 + k]!) > 4e-3 || this.col[a * 3 + k] !== this.col[b * 3 + k]) return false;
      return Math.abs(this.uv[a * 2]! - this.uv[b * 2]!) < 1e-5 && Math.abs(this.uv[a * 2 + 1]! - this.uv[b * 2 + 1]!) < 1e-5;
    };
    for (let i = 0; i < n; i++) {
      let h = Math.imul(Math.round(this.pos[i * 3]! * 8192), 73856093) ^ Math.imul(Math.round(this.pos[i * 3 + 1]! * 8192), 19349663) ^ Math.imul(Math.round(this.pos[i * 3 + 2]! * 8192), 83492791);
      for (h = (h >>> 0) & (bits - 1); ; h = (h + 1) & (bits - 1)) {
        const at = table[h]!;
        if (at < 0) { table[h] = from.length; index[i] = from.length; from.push(i); break; }
        if (same(from[at]!, i)) { index[i] = at; break; }
      }
    }
    const pull = (src: number[], size: number) => { const out = new Float32Array(from.length * size); from.forEach((v, i) => { for (let k = 0; k < size; k++) out[i * size + k] = src[v * size + k]!; }); return new THREE.BufferAttribute(out, size); };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pull(this.pos, 3)); g.setAttribute('normal', pull(this.nor, 3)); g.setAttribute('uv', pull(this.uv, 2)); g.setAttribute('color', pull(this.col, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return g;
  }
}

// --- Openings ---------------------------------------------------------------------

/** A convex hole through a panel, drawn in the plane it is seen in. */
export interface Opening { face: 'front' | 'rear' | 'side' | 'top'; poly: P2[] }
/** Round the corners of a convex polygon. */
export function rounded(pts: readonly P2[], r: number, n = 5): P2[] {
  const out: P2[] = [];
  pts.forEach((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[(i + 1) % pts.length]!, la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ka = Math.min(0.48, r / la), kb = Math.min(0.48, r / lb), s: P2 = [lerp(p[0], a[0], ka), lerp(p[1], a[1], ka)], e: P2 = [lerp(p[0], b[0], kb), lerp(p[1], b[1], kb)];
    for (let k = 0; k <= n; k++) { const t = k / n, u = 1 - t; out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]); }
  });
  return out;
}
export const circle = (x: number, y: number, r: number, n = 56): P2[] => Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r]);
const ccw = (p: P2[]) => { let a = 0; p.forEach((q, i) => { const r = p[(i + 1) % p.length]!; a += q[0] * r[1] - r[0] * q[1]; }); return a < 0 ? [...p].reverse() : p; };

/** Emit a surface patch with the openings cut cleanly out of it. */
export function panel(out: Shell, us: readonly number[], vs: readonly number[], at: (u: number, v: number) => Hit, openings: readonly Opening[], keep: (p: P3) => boolean = () => true) {
  const cuts = openings.map((o) => {
    const poly = ccw(o.poly), xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const to = (h: Hit): P2 => (o.face === 'side' ? [h.p[2], h.p[1]] : o.face === 'top' ? [h.p[0], h.p[2]] : [h.p[0], h.p[1]]);
    const facing = (h: Hit) => (o.face === 'side' ? h.n[0] > 0.3 : o.face === 'top' ? h.n[1] > 0.3 : o.face === 'front' ? h.n[2] > 0.12 : h.n[2] < -0.12);
    return { poly, to, facing, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const emit = (poly: Hit[], from: number) => {
    for (let c = from; c < cuts.length; c++) {
      const cut = cuts[c]!, q = poly.map((p) => cut.to(p));
      if (!poly.every((p) => cut.facing(p)) || Math.max(...q.map((p) => p[0])) <= cut.x0 || Math.min(...q.map((p) => p[0])) >= cut.x1 || Math.max(...q.map((p) => p[1])) <= cut.y0 || Math.min(...q.map((p) => p[1])) >= cut.y1) continue;
      let inside = poly;
      for (let e = 0; e < cut.poly.length && inside.length; e++) {
        const a = cut.poly[e]!, b = cut.poly[(e + 1) % cut.poly.length]!, dist = (p: Hit) => { const t = cut.to(p); return (b[0] - a[0]) * (t[1] - a[1]) - (b[1] - a[1]) * (t[0] - a[0]); };
        const inn: Hit[] = [], ext: Hit[] = [];
        inside.forEach((p, i) => {
          const r = inside[(i + 1) % inside.length]!, dp = dist(p), dr = dist(r);
          (dp >= 0 ? inn : ext).push(p);
          // New corners stay on the straight edge, so an uncut neighbour still meets it without a crack.
          if (dp >= 0 !== dr >= 0) { const t = dp / (dp - dr), k = (i: 0 | 1 | 2, w: 'p' | 'n') => lerp(p[w][i], r[w][i], t), m: Hit = { p: [k(0, 'p'), k(1, 'p'), k(2, 'p')], n: norm(k(0, 'n'), k(1, 'n'), k(2, 'n')) }; inn.push(m); ext.push(m); }
        });
        if (ext.length > 2) emit(ext, c + 1);
        inside = inn;
      }
      return;
    }
    for (let i = 1; i < poly.length - 1; i++) out.tri(poly[0]!, poly[i]!, poly[i + 1]!);
  };
  const rows = vs.map((v) => us.map((u) => at(u, v)));
  for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < us.length - 1; i++) {
    const a = rows[j]![i]!, b = rows[j]![i + 1]!, c = rows[j + 1]![i]!, d = rows[j + 1]![i + 1]!;
    for (const t of [[a, b, c], [b, d, c]]) if (keep([(t[0]!.p[0] + t[1]!.p[0] + t[2]!.p[0]) / 3, 0, (t[0]!.p[2] + t[1]!.p[2] + t[2]!.p[2]) / 3])) emit(t, 0);
  }
}
/** Project a 2D point of an opening onto the car. */
export const project = (s: CarSurface, face: Opening['face'], p: P2): Hit => (face === 'side' ? s.side(p[0], p[1]) : face === 'top' ? s.topHit(Math.max(0, p[0]), p[1]) : s.end(face === 'front', p[0], p[1]));
/** Return walls of an opening, from the panel inwards. */
export function collar(out: Shell, s: CarSurface, o: Opening, depth: number, lip = 0.0015) {
  const poly = ccw(o.poly).filter((p) => o.face === 'side' || p[0] >= -0.001 || true), hits = poly.map((p) => project(s, o.face, p));
  const mid: P2 = [poly.reduce((a, p) => a + p[0], 0) / poly.length, poly.reduce((a, p) => a + p[1], 0) / poly.length], c = project(s, o.face, mid).p;
  hits.forEach((a, i) => {
    const b = hits[(i + 1) % hits.length]!;
    if (o.face !== 'side' && a.p[0] <= 0 && b.p[0] <= 0) return;
    const m: P3 = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2, (a.p[2] + b.p[2]) / 2], n = norm(c[0] - m[0], c[1] - m[1], c[2] - m[2]);
    const q = (h: Hit, d: number): Hit => ({ p: along(h, d), n });
    out.tri(q(a, lip), q(b, lip), q(a, -depth)); out.tri(q(b, lip), q(b, -depth), q(a, -depth));
  });
}
/** Fill an opening with a surface set `off` from the panel (negative is inwards). `grow` scales it about its middle. */
export function fill(out: Shell, s: CarSurface, o: Opening, off: number, grow = 1, rings = 5) {
  const poly = ccw(o.poly), c: P2 = [poly.reduce((a, p) => a + p[0], 0) / poly.length, poly.reduce((a, p) => a + p[1], 0) / poly.length];
  const pts = Array.from({ length: rings + 1 }, (_, r) => poly.map((p) => { const k = (r / rings) * grow, q: P2 = [lerp(c[0], p[0], k), lerp(c[1], p[1], k)], h = project(s, o.face, q); return { q, h: { p: along(h, off), n: h.n } }; }));
  for (let r = 0; r < rings; r++) for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length, a = pts[r]![i]!, b = pts[r]![j]!, d = pts[r + 1]![i]!, e = pts[r + 1]![j]!;
    out.tri(a.h, d.h, e.h, [a.q, d.q, e.q]); if (r) out.tri(a.h, e.h, b.h, [a.q, e.q, b.q]);
  }
}
