import { clamp, lerp } from '@shared/math.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { type CarSurface, type Hit, type P2, type P3 } from './carSurface.ts';

/** What added parts, stickers and the cabin need to know about a car, however its body was made. */
export interface Fit {
  readonly spec: CarSpec;
  /** Half width, axles, nose, tail, and the glasshouse from windscreen base to rear glass base. */
  readonly W: number; readonly zF: number; readonly zR: number; readonly zN: number; readonly zT: number;
  readonly zC: number; readonly zRf: number; readonly zRr: number; readonly zE: number;
  readonly arch: number; readonly r: number; readonly bot: number;
  /** Bottom and top of the front and rear faces on the centreline. */
  readonly nose: P2; readonly tail: P2;
  /** The rear glass runs down to the bumper, so a wing belongs on the roof. */
  readonly hatch: boolean;
  /** Whether the bodywork already carries its own floor, seats and dashboard. */
  readonly furnished: boolean;
  side(z: number, y: number): Hit;
  end(front: boolean, x: number, y: number): Hit;
  /** Bonnet or rear deck. */
  top(x: number, z: number): Hit;
  roof(x: number, z: number): Hit;
  /** Lower edge of the body, 0 at the nose .. 1 at the tail. */
  hem(s: number): { x: number; z: number; nx: number; nz: number };
  /** Windscreen at a distance from the centreline and along the car. */
  screen(x: number, z: number): P3;
  /** Base of the side window: distance from the centreline, and height. */
  sill(z: number): P2;
}
const unit = (x: number, y: number, z: number): P3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

export function surfaceFit(S: CarSurface): Fit {
  const b = S.spec.body;
  const glass = (x: number, z: number): P3 => {
    let lo = 0, hi = 1.2;
    for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (S.cabin(z, m)[0] < Math.abs(x)) lo = m; else hi = m; }
    const p = S.cabin(z, lo);
    return [x, p[1], p[2]];
  };
  return {
    spec: S.spec, W: S.W, zF: S.zF, zR: S.zR, zN: S.zN, zT: S.zT, zC: S.zC, zRf: S.zRf, zRr: S.zRr, zE: S.zE, arch: S.arch, r: b.wheelRadius, bot: b.clearance,
    nose: S.endRange(true), tail: S.endRange(false), hatch: b.cabin[3] > 0.96, furnished: false,
    side: (z, y) => S.side(z, y), end: (f, x, y) => S.end(f, x, y), top: (x, z) => { const h = S.topHit(Math.abs(x), z); return x < 0 ? { p: [x, h.p[1], h.p[2]], n: [-h.n[0], h.n[1], h.n[2]] } : h; },
    roof(x, z) { const e = 0.02, p = glass(x, z), a = glass(x + e, z), c = glass(x - e, z), f = glass(x, z + e), g = glass(x, z - e); return { p, n: unit(-(a[1] - c[1]) / (2 * e), 1, -(f[1] - g[1]) / (2 * e)) }; },
    hem(s) { const h = S.beltHit(s, 0.02), l = Math.hypot(h.n[0], h.n[2]) || 1; return { x: h.p[0], z: h.p[2], nx: h.n[0] / l, nz: h.n[2] / l }; },
    screen: glass,
    sill(z) { const p = S.cabin(clamp(z, S.zE + 0.05, S.zC - 0.05), 2); return [p[0], p[1]]; },
  };
}

/** Bodywork known only as height maps, seen from the side, the ends and above. */
export interface Maps { X: P2; Y: P2; Z: P2; grid: Record<'side' | 'front' | 'rear' | 'top', P2>; side: Int16Array; front: Int16Array; rear: Int16Array; top: Int16Array }
export function mapFit(spec: CarSpec, m: Maps): Fit {
  const read = (k: 'side' | 'front' | 'rear' | 'top', a: P2, b: P2) => {
    const [w, h] = m.grid[k], d = m[k];
    return (u: number, v: number) => {
      const x = clamp((u - a[0]) / (a[1] - a[0]), 0, 1) * (w - 1), y = clamp((v - b[0]) / (b[1] - b[0]), 0, 1) * (h - 1), i = Math.min(w - 2, x | 0), j = Math.min(h - 2, y | 0), s = x - i, t = y - j, q = (i: number, j: number) => d[j * w + i]! / 10000;
      return lerp(lerp(q(i, j), q(i + 1, j), s), lerp(q(i, j + 1), q(i + 1, j + 1), s), t);
    };
  };
  const side = read('side', m.Z, m.Y), front = read('front', m.X, m.Y), rear = read('rear', m.X, m.Y), top = read('top', m.X, m.Z), W = 1.09, E = 0.03;
  // Slopes are read over a few centimetres, so stickers lie across small creases instead of following them.
  const slope = (f: (a: number, b: number) => number, a: number, b: number): P2 => [clamp((f(a + E, b) - f(a - E, b)) / (2 * E), -3, 3), clamp((f(a, b + E) - f(a, b - E)) / (2 * E), -3, 3)];
  const above = (x: number, z: number): Hit => { const ax = Math.abs(x), [dx, dz] = slope(top, Math.max(ax, E), z); return { p: [x, top(ax, z), z], n: unit(-dx * Math.sign(x || 1), 1, -dz) }; };
  // The lower edge, walked round from the nose: across the front, down the flank, across the tail.
  const low = 0.26, path: P2[] = [];
  for (let i = 0; i <= 18; i++) { const x = (i / 18) * 0.98; path.push([x, front(x, low)]); }
  for (let i = 0; i <= 60; i++) { const z = lerp(1.98, -1.78, i / 60), near = Math.min(Math.abs(z - spec.cgToFront), Math.abs(z + spec.cgToRear)); path.push([near < 0.46 ? 1.075 : clamp(side(z, low), 0.98, 1.09), z]); }
  for (let i = 18; i >= 0; i--) { const x = (i / 18) * 0.98; path.push([x, rear(x, low)]); }
  const len = [0]; path.forEach((p, i) => { if (i) len.push(len[i - 1]! + Math.hypot(p[0] - path[i - 1]![0], p[1] - path[i - 1]![1])); });
  const at = (s: number): P2 => { const d = clamp(s, 0, 1) * len.at(-1)!; let k = 0; while (k < path.length - 2 && len[k + 1]! < d) k++; const t = clamp((d - len[k]!) / Math.max(1e-6, len[k + 1]! - len[k]!), 0, 1); return [lerp(path[k]![0], path[k + 1]![0], t), lerp(path[k]![1], path[k + 1]![1], t)]; };
  return {
    spec, W, zF: spec.cgToFront, zR: -spec.cgToRear, zN: 2.35, zT: -2.0, zC: 1.24, zRf: 0.3, zRr: -0.55, zE: -1.7, arch: 0.42, r: spec.body.wheelRadius, bot: spec.body.clearance,
    nose: [0.1, 0.72], tail: [0.17, 0.95], hatch: false, furnished: true,
    side(z, y) { const [dz, dy] = slope(side, z, y); return { p: [side(z, y), y, z], n: unit(1, -dy, -dz) }; },
    end(f, x, y) { const g = f ? front : rear, ax = Math.abs(x), [dx, dy] = slope(g, Math.max(ax, E), y), k = f ? 1 : -1; return { p: [x, y, g(ax, y)], n: unit(-dx * Math.sign(x || 1) * k, -dy * k, k) }; },
    top: above, roof: above,
    hem(s) { const p = at(s), a = at(s - 0.03), b = at(s + 0.03), dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return { x: p[0], z: p[1], nx: s < 0.01 || s > 0.99 ? 0 : -dz / l, nz: s < 0.01 ? 1 : s > 0.99 ? -1 : dx / l }; },
    screen: (x, z) => [x, top(Math.abs(x), z), z],
    sill: () => [0.84, 0.82],
  };
}
