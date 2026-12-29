import * as THREE from 'three';
import { clamp, lerp } from '@shared/math.ts';
import type { Build } from '@shared/vehicle/build.ts';
import { box, type Level, rod } from './carBody.ts';
import { along, type Hit, type P3, Shell } from './carSurface.ts';
import { DECAL, PLATES } from './decals.ts';
import type { Fit } from './fit.ts';

/** Everything bolted or stuck onto the body. Quick to rebuild, so the garage can swap parts as you click. */
export interface KitGeometry {
  /** Splitters, skirts, wings and the like, all in the finish chosen for added parts. */
  aero: THREE.BufferGeometry;
  /** Brackets, bolts and rubber. */
  fittings: THREE.BufferGeometry;
  pipes: THREE.BufferGeometry;
  /** Auxiliary lamps. */
  lamps: THREE.BufferGeometry;
  decal: THREE.BufferGeometry;
  exhausts: THREE.Vector3[];
}
/** The options that change these shapes. */
const SHAPES = ['front', 'skirts', 'rear', 'wing', 'bonnet', 'arches', 'top', 'exhaust', 'numberStyle', 'sponsors', 'plateShape', 'plateFrame'] as const;
export const kitKey = (b: Build) => [...SHAPES.map((k) => b[k]), !!b.banner].join();

const HALF = Math.PI / 2, up = new THREE.Vector3(0, 1, 0);
const facing = (g: THREE.BufferGeometry, from: THREE.Vector3, h: Hit, off: number) => g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(...h.n))).translate(...along(h, off));

export function kitGeometry(f: Fit, b: Build, level: Level): KitGeometry {
  const fine = level === 0, aero = new Shell(), fit = new Shell(), pipes = new Shell(), lamps = new Shell(), decal = new Shell(), exhausts: THREE.Vector3[] = [];
  const { W, zF, zR, zN, zT, arch, r, bot } = f, mid = (zF + zR) / 2, [t0] = f.tail, n = fine ? 28 : 10;
  const sAt = (z: number) => { let lo = 0.02, hi = 0.98; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (f.hem(m).z > z) lo = m; else hi = m; } return lo; };
  /** A plate that follows the lower edge of the body. `lift` curls its outer edge up. */
  const ledge = (s0: number, s1: number, out: (u: number) => number, inn: number, y: number, th: number, lift = 0) => {
    const at = (u: number, v: number, dy: number): P3 => { const h = f.hem(lerp(s0, s1, u)), d = lerp(-inn, out(u), v); return [Math.max(0, h.x + h.nx * d), y + dy + lift * v * v, h.z + h.nz * d]; };
    aero.skin(n, 3, (u, v) => at(u, v, th), () => [0, 1, 0]); aero.skin(n, 1, (u, v) => at(u, v, 0), () => [0, -1, 0]);
    aero.skin(n, 1, (u, v) => at(u, 1, v * th), (p) => [p[0], 0, p[2] - mid]);
    for (const u of [0, 1]) aero.skin(3, 1, (a, v) => at(u, a, v * th), () => [0, 0, u ? -1 : 1]);
  };
  const front = f.nose[0], flankS = sAt(zF + arch + 0.03), sk0 = sAt(zF - arch - 0.02), sk1 = sAt(zR + arch + 0.02);

  // --- Front
  if (b.front === 'lip') ledge(0, flankS, () => 0.035, 0.2, front - 0.012, 0.018);
  if (b.front === 'splitter' || b.front === 'race') {
    const reach = b.front === 'race' ? 0.115 : 0.08;
    ledge(0, flankS, (u) => reach * (1 - 0.55 * u ** 3), 0.24, front - 0.03, 0.012);
    // Fences near the ends, and rods holding the middle up.
    const e = f.hem(flankS * 0.8); aero.add(box(0.008, 0.075, 0.17, 0.003).translate(e.x + e.nx * reach * 0.6, front + 0.012, e.z + e.nz * reach * 0.4 - 0.03));
    const x = W * 0.36, h = f.end(true, x, front + 0.13); fit.color('#b9bdc1').add(rod([x, front - 0.015, h.p[2] + reach * 0.7], [x, front + 0.13, h.p[2] - 0.01], 0.0055));
  }
  if (b.front === 'race') for (const y of [0.24, 0.44]) aero.skin(8, 2, (u, v) => { const h = f.side(zF + arch + 0.045 + (1 - u) * 0.26, lerp(f.nose[0], f.nose[1], y + u * 0.09)); return along(h, v * (0.02 + 0.06 * u)); }, () => [0, 1, 0]);

  // --- Sides
  if (b.skirts !== 'clean') {
    const race = b.skirts === 'race';
    ledge(sk0, sk1, (u) => (race ? 0.05 + 0.025 * u : 0.034), 0.14, bot - 0.012, race ? 0.012 : 0.028, race ? 0.012 : 0);
    if (race) for (const u of [0.93, 0.78, 0.63]) { const h = f.hem(lerp(sk0, sk1, u)); aero.add(box(0.007, 0.095 * (0.6 + 0.4 * u), 0.15, 0.003).rotateX(0.18).translate(h.x + 0.052, bot + 0.045, h.z)); }
  }

  // --- Tail
  if (b.rear !== 'clean') {
    const race = b.rear === 'race', back = zT - (race ? 0.09 : -0.06), wide = race ? 0.8 : 0.72, y1 = t0 + (race ? 0.0 : 0.012), fins = race ? [0.08, 0.24, 0.4, 0.56, 0.72] : [0.12, 0.36, 0.6];
    const ramp = (u: number) => lerp(bot + 0.005, y1, u ** 1.4), z = (u: number) => lerp(zT + 0.62, back, u);
    aero.skin(1, 8, (u, v) => [u * W * wide, ramp(v), z(v)], () => [0, -1, 0]); aero.skin(1, 8, (u, v) => [u * W * wide, ramp(v) + 0.01, z(v)], () => [0, 1, 0]);
    aero.skin(1, 1, (u, v) => [u * W * wide, y1 + v * 0.01, back], () => [0, 0, -1]);
    for (const x of fins) aero.skin(8, 1, (u, v) => [x * W, lerp(ramp(u), bot + (race ? -0.015 : 0.02) + 0.05 * u, v), z(u)], () => [1, 0, 0]);
  }

  // --- Wheel-arch flares, with their bolts
  if (b.arches === 'bolted') for (const zw of [zF, zR]) {
    const R0 = arch - 0.008, a0 = Math.asin(clamp((bot + 0.02 - r) / arch, -1, 1)), a1 = Math.PI - a0, m = fine ? 40 : 16;
    const at = (u: number, v: number): P3 => { const a = lerp(a0, a1, u), q = R0 + 0.085 * v, h = f.side(zw + Math.cos(a) * q, r + Math.sin(a) * q), o = 0.05 * Math.sqrt(Math.max(0, 1 - v * v)) * Math.sin(Math.PI * clamp(u * 6, 0, 0.5)) * Math.sin(Math.PI * clamp((1 - u) * 6, 0, 0.5)) + 0.004; return [h.p[0] + o, r + Math.sin(a) * q, zw + Math.cos(a) * q]; };
    aero.skin(m, 6, at, (p) => [1, 0, (p[2] - zw) * 0.2]);
    aero.skin(m, 1, (u, v) => { const p = at(u, 0); return [p[0] - v * 0.09, p[1], p[2]]; }, (p) => [0, r - p[1], zw - p[2]]);
    if (fine) for (let i = 1; i < 10; i++) { const p = at(i / 10, 0.72); fit.color('#8f9296').add(new THREE.CylinderGeometry(0.0085, 0.0085, 0.008, 6).rotateZ(-HALF).translate(p[0] + 0.004, p[1], p[2])); }
  }
  for (const s of [aero, fit]) s.mirror();

  // --- Bonnet
  const hoodAt = (t: number) => lerp(f.zC, zN, t), over = (x: number, z: number, d: number): P3 => { const h = f.top(x, z); return [h.p[0], h.p[1] + d, h.p[2]]; };
  if (b.bonnet === 'bulge') aero.skin(18, 22, (u, v) => { const x = lerp(-0.24, 0.24, u), z = lerp(hoodAt(0.12), hoodAt(0.78), v), e = Math.sin(Math.PI * u) ** 0.6 * Math.min(1, v * 5) * Math.sin(HALF * Math.min(1, (1 - v) * 2.4)); return over(x, z, 0.002 + 0.045 * e); }, () => [0, 1, 0]);
  if (b.bonnet === 'scoop') {
    const z0 = hoodAt(0.16), z1 = hoodAt(0.5), w = (v: number) => 0.2 - 0.04 * v, ht = (v: number) => 0.085 * Math.min(1, 0.12 + v * 1.5);
    const at = (u: number, v: number): P3 => { const a = Math.PI * u, k = 3.2, x = -Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** (2 / k) * w(1 - v), y = Math.sin(a) ** (2 / k) * ht(v); return over(x, lerp(z0, z1, v), y); };
    aero.skin(20, 10, at, (p) => [p[0] * 3, 1, 0]);
    // The mouth: a dark throat set back inside the lip.
    fit.color('#050506').skin(20, 1, (u, v) => { const p = at(u, 0.94), q = f.top(0, p[2]).p[1]; return [p[0] * lerp(0.93, 0, v), lerp(q + (p[1] - q) * 0.9, q + 0.02, v), p[2] - 0.02]; }, () => [0, 0, 1]);
  }
  if (b.bonnet === 'louvres') for (const s of [1, -1]) for (let i = 0; i < 6; i++) { const z = hoodAt(0.26 + i * 0.065); aero.skin(6, 3, (u, v) => over(s * lerp(0.2, 0.47, u) * (W / 0.98), z - v * 0.05, 0.003 + 0.016 * (1 - v) ** 0.8), () => [0, 1, 0.3]); fit.color('#050506').skin(6, 1, (u, v) => over(s * lerp(0.2, 0.47, u) * (W / 0.98), z + 0.002, 0.018 * v), () => [0, 0, 1]); }

  // --- Roof
  const rz = lerp(f.zRr, f.zRf, 0.5), onRoof = (x: number, z: number, d = 0): P3 => { const h = f.roof(x, z); return [h.p[0], h.p[1] + d, h.p[2]]; };
  if (b.top === 'scoop') {
    const z0 = f.zRr + 0.05, z1 = f.zRf - 0.08, at = (u: number, v: number): P3 => { const a = Math.PI * u, x = -Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6 * (0.17 - 0.04 * (1 - v)), y = Math.sin(a) ** 0.6 * 0.1 * Math.min(1, 0.1 + v * 1.3); return onRoof(x, lerp(z0, z1, v), y); };
    aero.skin(20, 10, at, (p) => [p[0] * 3, 1, 0]);
    fit.color('#050506').skin(20, 1, (u, v) => { const p = at(u, 0.95), q = f.roof(0, p[2]).p[1]; return [p[0] * lerp(0.92, 0, v), lerp(q + (p[1] - q) * 0.9, q + 0.02, v), p[2]]; }, () => [0, 0, 1]);
  }
  const railW = Math.min(0.56, W * 0.56);
  if (b.top === 'rack' || b.top === 'box') {
    const y = f.roof(0, rz).p[1] + 0.075;
    for (const z of [rz - 0.33, rz + 0.33]) {
      aero.add(box(railW * 2 + 0.12, 0.022, 0.05, 0.01).translate(0, y, z));
      for (const s of [1, -1]) { const p = onRoof(s * railW, z); fit.color('#141517').add(box(0.06, y - p[1] + 0.02, 0.09, 0.012).translate(s * railW, (y + p[1]) / 2 - 0.01, z)); }
    }
    if (b.top === 'box') {
      // A ski box: an ellipsoid squared off, longer than it is wide, with a flat belly.
      const sq = (v: number, k: number) => Math.sign(v) * Math.abs(v) ** k;
      aero.skin(fine ? 36 : 16, fine ? 20 : 10, (u, v) => { const a = u * Math.PI * 2, e = (v - 0.5) * Math.PI, c = Math.cos(e), z = c * Math.sin(a); return [sq(c * Math.cos(a), 0.55) * 0.29 - 0.16, y + 0.13 + sq(Math.max(Math.sin(e), -0.6), 0.6) * 0.15 * (1 - 0.3 * Math.max(0, z)), rz + sq(z, 0.6) * 0.86]; }, (p) => [(p[0] + 0.16) * 3, (p[1] - y - 0.13) * 6, p[2] - rz]);
      for (const x of [0.3, 0.4]) { fit.color(x < 0.35 ? '#b0301c' : '#d8d5cc').add(box(0.07, 0.016, 1.62, 0.006).translate(x, y + 0.03, rz)); fit.add(box(0.07, 0.014, 0.17, 0.005).rotateX(-0.42).translate(x, y + 0.062, rz + 0.88)); fit.color('#1a1b1d').add(box(0.05, 0.035, 0.24, 0.01).translate(x, y + 0.052, rz - 0.05)); }
    }
  }
  if (b.top === 'lights') {
    const z = f.zRf - 0.06, y = f.roof(0, z).p[1] + 0.1, count = 5;
    aero.add(box(railW * 1.75, 0.025, 0.05, 0.01).translate(0, y - 0.065, z - 0.02));
    for (const s of [1, -1]) fit.color('#141517').add(rod(onRoof(s * railW * 0.8, z), [s * railW * 0.8, y - 0.06, z - 0.02], 0.014));
    for (let i = 0; i < count; i++) {
      const x = lerp(-railW * 0.76, railW * 0.76, i / (count - 1));
      fit.color('#16181a').add(new THREE.CylinderGeometry(0.066, 0.045, 0.07, fine ? 26 : 12).rotateX(HALF).translate(x, y, z)).color('#a9adb1').add(new THREE.TorusGeometry(0.064, 0.005, 6, fine ? 28 : 12).translate(x, y, z + 0.036));
      lamps.add(new THREE.CircleGeometry(0.056, fine ? 24 : 10).translate(x, y, z + 0.0365));
    }
  }

  wing(); exhaust(); stickers();

  function wing() {
    const deck = (x: number, z: number) => f.top(x, z).p[1], hatch = f.hatch, half0 = hatch ? W * 0.72 : W * 0.8;
    if (b.wing === 'lip' && !hatch) aero.skin(24, 4, (u, v) => { const x = lerp(-half0, half0, u), z = zT + 0.1 + 0.05 * (x / W) ** 2 - v * 0.055; return [x, deck(x, zT + 0.12) + 0.004 + v * 0.035, z]; }, () => [0, 1, 0.6]);
    if ((b.wing === 'lip' || b.wing === 'duck') && hatch) {
      const z = f.zRr - 0.02, reach = b.wing === 'duck' ? 0.24 : 0.14, lift = b.wing === 'duck' ? 0.045 : 0;
      aero.skin(20, 14, (u, v) => { const x = lerp(-half0, half0, u), a = v * Math.PI * 2, k = 1 - 0.12 * (x / half0) ** 2, back = 0.5 - 0.5 * Math.cos(a); return [x, f.roof(x * 0.9, f.zRr + 0.05).p[1] - 0.012 + lift * back ** 2 + Math.sin(a) * 0.016, z + 0.04 - reach * 1.6 * k * back]; }, (p) => [0, p[1] - f.roof(0, f.zRr + 0.05).p[1] + 0.012, 0.0001]);
    }
    if (b.wing === 'duck' && !hatch) {
      const rise = (v: number) => 0.004 + 0.085 * v ** 1.8, at = (u: number, v: number): P3 => { const x = lerp(-half0, half0, u), e = Math.min(1, (1 - Math.abs(x) / half0) * 6), z = zT + 0.34 - 0.29 * v + 0.05 * (x / W) ** 2 * v; return [x, deck(x, Math.max(z, zT + 0.1)) + rise(v) * e, z]; };
      aero.skin(26, 10, at, () => [0, 1, 0]);
      aero.skin(26, 2, (u, v) => { const p = at(u, 1); return [p[0], lerp(p[1], deck(p[0], zT + 0.1) - 0.01, v), p[2] + v * 0.015]; }, () => [0, 0, -1]);
    }
    if (b.wing !== 'street' && b.wing !== 'gt' && b.wing !== 'twin') return;
    const twin = b.wing === 'twin', gt = b.wing === 'gt' || twin, base = hatch ? f.roof(0, f.zRr + 0.1).p[1] : deck(0, zT + 0.2), y = base + (hatch ? (gt ? 0.22 : 0.13) : gt ? 0.36 : 0.2), z = hatch ? f.zRr - 0.16 : zT + (gt ? 0.05 : 0.13), half = W * (gt ? 0.94 : 0.84), chord = gt ? 0.31 : 0.24;
    const foil = (yy: number, zz: number, c: number, tilt: number) => aero.skin(10, 24, (u, v) => {
      const a = v * Math.PI * 2, q = 0.5 + 0.5 * Math.cos(a), th = 0.13 * Math.sqrt(Math.max(0, q)) * (1 - q) * 2.1 + 0.004, dy = Math.sin(a) >= 0 ? th * 0.35 : -th, z1 = (q - 0.5) * c, y1 = dy * c - 0.05 * c * Math.sin(Math.PI * q);
      return [lerp(-half, half, u), yy + y1 * Math.cos(tilt) + z1 * Math.sin(tilt), zz - z1 * Math.cos(tilt) + y1 * Math.sin(tilt)];
    }, (p) => [0, p[1] - yy, 0.0001 + (p[2] - zz) * 0.2]);
    foil(y, z, chord, gt ? 0.13 : 0.1);
    if (twin) foil(y + 0.08, z - chord * 0.56, chord * 0.38, 0.5);
    for (const s of [1, -1]) {
      aero.add(box(0.01, gt ? 0.22 : 0.1, chord + (twin ? 0.16 : 0.05), 0.004).translate(s * half, y - (gt ? 0.02 : 0), z - (twin ? 0.04 : 0)));
      const x = s * W * (gt ? 0.4 : 0.5), foot = hatch ? f.roof(x, f.zRr + 0.08).p[1] - 0.02 : deck(x, z + 0.2) - 0.02, zf = hatch ? f.zRr + 0.12 : z + 0.24;
      // Tall wings hang from swan-neck mounts, which leave the underside clean.
      const pts: [number, number][] = gt ? [[zf, foot], [zf - 0.12, foot], [z - 0.0, y + 0.02], [z - 0.03, y + 0.045], [z + 0.03, y + 0.075], [z + 0.12, y + 0.04]] : [[zf - 0.02, foot], [zf - 0.13, foot], [z - 0.03, y - 0.008], [z + 0.07, y - 0.008]];
      fit.color('#17191b').add(new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([p, q]) => new THREE.Vector2(p, q))), { depth: 0.012, bevelEnabled: false }).rotateY(-HALF).translate(x + 0.006, 0, 0));
      if (fine) for (const k of [0.04, 0.09]) { const h = hatch ? f.roof(x, zf - k) : f.top(x, zf - k); fit.color('#9a9da1').add(facing(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 6), up, { p: [h.p[0] + s * 0.02, h.p[1], h.p[2]], n: h.n }, 0.004)); }
    }
    if (twin && !hatch) aero.add(box(0.016, 0.3, 0.8, 0.006).rotateX(-0.12).translate(0, deck(0, zR) + 0.17, zR - 0.18));
  }

  function exhaust() {
    const y = t0 + 0.075;
    const tip = (x: number, R: number) => {
      const z = f.end(false, x, y + 0.02).p[2], m = fine ? 28 : 12;
      pipes.color('#a9adb2').add(new THREE.CylinderGeometry(R, R * 0.96, 0.17, m, 1, true).rotateX(HALF).translate(x, y, z + 0.055)).color('#4d4a55').add(new THREE.CylinderGeometry(R * 0.88, R * 0.88, 0.16, m, 1, true).rotateX(HALF).translate(x, y, z + 0.06));
      // The rim is blued by heat.
      pipes.color('#8f8fb4').add(new THREE.TorusGeometry(R * 0.94, R * 0.07, 6, m).translate(x, y, z - 0.03));
      pipes.color('#020202').add(new THREE.CircleGeometry(R * 0.88, 18).rotateY(Math.PI).translate(x, y, z + 0.05));
      exhausts.push(new THREE.Vector3(x, y, z - 0.03));
    };
    if (b.exhaust === 'twin') for (const s of [1, -1]) tip(s * W * 0.52, 0.052);
    else if (b.exhaust === 'quad') for (const s of [1, -1]) { tip(s * W * 0.49, 0.043); tip(s * W * 0.61, 0.043); }
    else if (b.exhaust === 'centre') { tip(0.065, 0.05); tip(-0.065, 0.05); }
    else if (b.exhaust === 'cannon') tip(W * 0.5, 0.078);
    else if (b.exhaust === 'side') for (const s of [1, -1]) {
      const z = zR + arch + 0.12, h = f.side(z, bot + 0.1), p: P3 = [s * (h.p[0] + 0.02), bot + 0.075, z];
      pipes.color('#a9adb2').add(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 18, 1, true).rotateX(HALF).rotateY(s * -0.45).translate(...p)).color('#020202').add(new THREE.CircleGeometry(0.04, 16).rotateY(Math.PI + s * -0.45).translate(...p));
      exhausts.push(new THREE.Vector3(p[0] + s * 0.03, p[1], p[2] - 0.12));
    }
    else exhausts.push(new THREE.Vector3(0.5, bot + 0.1, zT), new THREE.Vector3(-0.5, bot + 0.1, zT));
  }

  function stickers() {
    const off = f.furnished ? 0.006 : 0.004;
    const quad = (g: (u: number, v: number) => Hit, uv: readonly [number, number, number, number], a: number, c: number) => decal.grid(fine ? a : Math.ceil(a / 3), fine ? c : Math.ceil(c / 3), (u, v) => { const h = g(u, v); return { p: along(h, off), n: h.n }; }, (u, v) => [lerp(uv[0], uv[2], u), lerp(uv[1], uv[3], v)]);
    const flip = (h: Hit): Hit => ({ p: [-h.p[0], h.p[1], h.p[2]], n: [-h.n[0], h.n[1], h.n[2]] });
    /** Seen from outside, text runs towards the tail on the left flank and towards the nose on the right. */
    const flank = (z: number, y: number, w: number, h: number, uv: readonly [number, number, number, number]) => { const [a, c] = h > 0.2 ? [22, 30] : [18, 4]; quad((u, v) => f.side(z + (0.5 - u) * w, y + (v - 0.5) * h), uv, a, c); quad((u, v) => flip(f.side(z + (u - 0.5) * w, y + (v - 0.5) * h)), uv, a, c); };
    const doorZ = lerp(zF - arch, zR + arch, 0.52), top = f.furnished ? 0.78 : f.top(W * 0.92, doorZ).p[1];
    if (b.numberStyle !== 'none') {
      const tall = Math.min(0.44, (top - bot) * 0.6);
      flank(doorZ, lerp(bot + 0.1, top, 0.47), tall, tall, DECAL.number);
      const z = lerp(f.zC, zN, 0.42); quad((u, v) => f.top((u - 0.5) * 0.42 + W * 0.3, z + (0.5 - v) * 0.42), DECAL.number, 14, 14);
    }
    if (b.sponsors) { flank(zF - arch - 0.2, bot + 0.17, 0.34, 0.06, DECAL.sponsor(0)); flank(zR + arch + 0.22, bot + 0.17, 0.34, 0.06, DECAL.sponsor(1)); flank(doorZ + 0.02, top - 0.075, 0.36, 0.06, DECAL.sponsor(2)); }
    if (b.banner) quad((u, v) => { const p = f.screen((u - 0.5) * 0.95, f.zRf + 0.035 + (1 - v) * 0.085); return { p, n: [0, 0.8, 0.6] }; }, DECAL.banner, 14, 3);
    const [a, c] = f.tail, y = lerp(a, c, f.furnished ? 0.36 : 0.5), z = f.end(false, 0, y).p[2];
    if (b.plateShape !== 'none') {
      const [w, h] = PLATES[b.plateShape];
      fit.color(b.plateFrame).add(box(w + 0.03, h + 0.03, 0.014, 0.005).translate(0, y, z - 0.004));
      decal.grid(1, 1, (u, v) => ({ p: [(0.5 - u) * w, y + (v - 0.5) * h, z - 0.0125], n: [0, 0, -1] }), (u, v) => [lerp(DECAL.plate[0], DECAL.plate[2], u), lerp(DECAL.plate[1], DECAL.plate[3], v)]);
    }
  }
  return { aero: aero.geometry(), fittings: fit.geometry(), pipes: pipes.geometry(), lamps: lamps.geometry(), decal: decal.geometry(), exhausts };
}
