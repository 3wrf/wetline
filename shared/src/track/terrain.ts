import { clamp, lerp, mulberry32, smoothstep } from '../math.ts';
import type { Track } from './track.ts';

const CELL = 16;

/** Smooth ground height round a circuit. The scenery is built on it, and on the open road cars drive on it. */
export class Terrain {
  readonly minX: number; readonly minZ: number; readonly size: number;
  /** Lake under the bridge: centre, axis along its length, water level. */
  readonly lake: { x: number; z: number; ax: number; az: number; long: number; wide: number; level: number } | null = null;
  private readonly peak: { x: number; z: number; ax: number; az: number; long: number; wide: number; high: number } | null = null;
  private readonly hash: Float32Array;
  /** Open road only: height carried out from the road, and the nearest road sample, on a coarse grid. */
  private readonly field: Float32Array | null = null;
  private readonly near: Int32Array | null = null;
  private readonly n: number = 0;
  private readonly x0: number = 0; private readonly z0: number = 0;

  constructor(private readonly track: Track) {
    const t = track, free = t.def.free;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < t.count; i++) { x0 = Math.min(x0, t.px[i]!); x1 = Math.max(x1, t.px[i]!); z0 = Math.min(z0, t.pz[i]!); z1 = Math.max(z1, t.pz[i]!); }
    const w = Math.max(x1 - x0, z1 - z0) + (free ? 260 : 90) * 2;
    this.minX = (x0 + x1 - w) / 2; this.minZ = (z0 + z1 - w) / 2; this.size = w;
    const r = mulberry32(t.def.seed);
    this.hash = Float32Array.from({ length: 64 * 64 }, r);
    if (!free) return;
    {
      const m = t.at((t.bridge![0] + t.bridge![1]) / 2), tx = Math.sin(m.yaw), tz = Math.cos(m.yaw);
      this.lake = { x: m.x, z: m.z, ax: tz, az: -tx, long: free.lake[0], wide: free.lake[1], level: m.y - free.lake[2] };
      const p = t.at((t.tunnel![0] + t.tunnel![1]) / 2);
      this.peak = { x: p.x, z: p.z, ax: Math.sin(p.yaw), az: Math.cos(p.yaw), long: free.peak[0], wide: free.peak[1], high: free.peak[2] };
    }
    const pad = 700, n = (this.n = Math.ceil((w + pad * 2) / CELL) + 1);
    this.x0 = this.minX - pad; this.z0 = this.minZ - pad;
    const field = (this.field = new Float32Array(n * n)), near = (this.near = new Int32Array(n * n));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = this.x0 + i * CELL, z = this.z0 + j * CELL;
      let best = Infinity, at = 0, sum = 0, total = 0;
      for (let k = 0; k < t.count; k += 6) {
        const d2 = (t.px[k]! - x) ** 2 + (t.pz[k]! - z) ** 2, q = 1 / (d2 * d2 + 1);
        if (d2 < best) { best = d2; at = k; }
        sum += t.py[k]! * q; total += q;
      }
      field[j * n + i] = sum / total; near[j * n + i] = at;
    }
  }

  private noise(x: number, z: number) {
    const i = Math.floor(x), j = Math.floor(z), s = x - i, t = z - j, a = s * s * (3 - 2 * s), b = t * t * (3 - 2 * t);
    const h = (u: number, v: number) => this.hash[(v & 63) * 64 + (u & 63)]!;
    return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  }

  /** Height of the nearest road, spread smoothly over the country round it. */
  roadHeight(x: number, z: number) {
    if (!this.field) return this.sample(x, z).height;
    const n = this.n, i = clamp(Math.round((x - this.x0) / CELL), 0, n - 1), j = clamp(Math.round((z - this.z0) / CELL), 0, n - 1);
    return this.field[j * n + i]!;
  }

  height(x: number, z: number) { return this.sample(x, z).height; }

  /** Distance to the centreline, and road height blended from everything nearby. */
  sample(x: number, z: number): { dist: number; height: number } {
    if (this.field) return this.open(x, z);
    const t = this.track;
    let best = Infinity, sum = 0, total = 0;
    for (let i = 0; i < t.count; i += 4) {
      const d2 = (t.px[i]! - x) ** 2 + (t.pz[i]! - z) ** 2, w = 1 / (d2 * d2 + 1);
      if (d2 < best) best = d2;
      sum += t.py[i]! * w; total += w;
    }
    const dist = Math.sqrt(best), road = sum / total, b = t.barrier;
    const hills = (this.noise(x / 130, z / 130) * 0.7 + this.noise(x / 47 + 9, z / 47) * 0.3 - 0.28) * t.def.hills * 1.5;
    const open = smoothstep(b + 8, b + 120, dist);
    return { dist, height: road - 0.4 + open * hills + smoothstep(b + 3, b + 14, dist) * 0.3 };
  }

  private open(x: number, z: number) {
    const t = this.track, n = this.n, fx = clamp((x - this.x0) / CELL, 0, n - 1.001), fz = clamp((z - this.z0) / CELL, 0, n - 1.001), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, f = this.field!;
    const wide = lerp(lerp(f[j * n + i]!, f[j * n + i + 1]!, u), lerp(f[(j + 1) * n + i]!, f[(j + 1) * n + i + 1]!, u), v);
    // Exact distance and road height, searching along the road from the grid's answer.
    const c = this.near![Math.round(fz) * n + Math.round(fx)]!, m = t.count;
    let best = Infinity, k = c;
    for (let q = -14; q <= 14; q++) { const a = (c + q + m) % m, d2 = (t.px[a]! - x) ** 2 + (t.pz[a]! - z) ** 2; if (d2 < best) { best = d2; k = a; } }
    const along = (x - t.px[k]!) * t.tx[k]! + (z - t.pz[k]!) * t.tz[k]!, side = Math.sqrt(Math.max(0, best - along * along)), dist = Math.abs(along) < 2 ? side : Math.sqrt(best);
    const s = (k * t.step + along + t.length) % t.length, road = t.py[k]! + t.grade[k]! * clamp(along, -2, 2);

    // Rolling downs near the road, proper hills further out.
    const roll = this.noise(x / 85, z / 85) * 0.65 + this.noise(x / 34 + 5, z / 34) * 0.18 - 0.36, big = this.noise(x / 390 + 3, z / 390) * 0.75 + this.noise(x / 170, z / 170 + 7) * 0.3 - 0.36;
    let h = lerp(road, wide, smoothstep(20, 90, dist)) + roll * 11 * smoothstep(12, 60, dist) + big * t.def.hills * 2.6 * smoothstep(60, 330, dist);
    const p = this.peak!, pu = ((x - p.x) * p.ax + (z - p.z) * p.az) / p.long, pv = ((x - p.x) * p.az - (z - p.z) * p.ax) / p.wide, hump = Math.max(0, 1 - pu * pu) * Math.max(0, 1 - pv * pv) ** 1.5;
    h += p.high * hump * (0.8 + 0.4 * this.noise(x / 60, z / 60));
    const l = this.lake!, lu = ((x - l.x) * l.ax + (z - l.z) * l.az) / l.long, lv = ((x - l.x) * l.az - (z - l.z) * l.ax) / l.wide, q = lu * lu + lv * lv + (this.noise(x / 40, z / 40) - 0.5) * 0.24 * smoothstep(14, 40, dist);
    if (q < 1.7) h = lerp(h, l.level - 9, smoothstep(1.5, 0.66, q));
    // The road lies flat in the land, except where a bridge carries it or a mountain covers it.
    const over = (r: readonly [number, number]) => s > r[0] && s < r[1];
    if (!over(t.bridge!) && !over(t.tunnel!)) h = lerp(road - 0.3, h, smoothstep(t.barrier + 2, t.barrier + 18, dist));
    return { dist, height: h };
  }
}
