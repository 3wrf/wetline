import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lerp } from '@shared/math.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { STYLES, type CarStyle } from './carStyle.ts';
import { along, CarSurface, circle, collar, fill, type Hit, type Opening, type P2, type P3, panel, project, rounded, Shell } from './carSurface.ts';
import { wheelGeometry } from './carWheel.ts';
import { DECAL } from './decals.ts';

export interface CarGeometry {
  paint: THREE.BufferGeometry; glass: THREE.BufferGeometry;
  /** Satin black plastic, carbon, rubber and everything in the cabin. */
  trim: THREE.BufferGeometry;
  metal: THREE.BufferGeometry;
  grille: THREE.BufferGeometry;
  /** Clear lamp covers, and red ones. */
  lens: THREE.BufferGeometry; redLens: THREE.BufferGeometry;
  head: THREE.BufferGeometry; tail: THREE.BufferGeometry;
  liner: THREE.BufferGeometry; decal: THREE.BufferGeometry;
  tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; caliper: THREE.BufferGeometry;
  /** x, y, z of each wheel hub: front left, front right, rear left, rear right. */
  hubs: THREE.Vector3[];
  headPos: THREE.Vector3[]; exhausts: THREE.Vector3[];
  /** Panel gaps as segments: flank in (z, y), upper surfaces in (x, z). */
  sideSeams: THREE.Vector4[]; topSeams: THREE.Vector4[];
  sill: number; floor: number; style: CarStyle;
}
export const SIDE_SEAMS = 10, TOP_SEAMS = 7;

const cache = new Map<string, CarGeometry>();
const HALF = Math.PI / 2;
const box = (w: number, h: number, d: number, r = 0.01) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w * 0.45, h * 0.45, d * 0.45));
const steps = (n: number, f: (t: number) => number = (t) => t) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const tube = (pts: P3[], r: number, n = 20) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.2), n, r, 8);
/** A straight round bar between two points. */
const rod = (a: P3, b: P3, r: number, n = 8) => { const u = new THREE.Vector3(...a), v = new THREE.Vector3(...b), d = v.clone().sub(u); return new THREE.CylinderGeometry(r, r, d.length(), n).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate(...u.add(v).multiplyScalar(0.5).toArray()); };

/** 0 close up, 1 nearby, 2 distant, mirrored and shadow-casting. */
export type Level = 0 | 1 | 2;
const keyOf = (id: string, level: Level) => `${id}-${level}`;

export function carGeometry(spec: CarSpec, level: Level = 0): CarGeometry {
  const key = keyOf(spec.id, level), hit = cache.get(key);
  if (hit) return hit;
  const g = build(spec, level);
  cache.set(key, g);
  return g;
}

export type Packed = Record<string, { array: Float32Array | Uint32Array; size: number }>;
/** Plain data for passing a finished car between threads. */
export function pack(g: CarGeometry) {
  const geometry: Record<string, Packed> = {}, points: Record<string, number[][]> = {};
  for (const [k, v] of Object.entries(g)) {
    if (v instanceof THREE.BufferGeometry) geometry[k] = Object.fromEntries((Object.entries({ ...v.attributes, index: v.index! }) as [string, THREE.BufferAttribute][]).map(([n, a]) => [n, { array: a.array as Float32Array, size: a.itemSize }]));
    else if (Array.isArray(v)) points[k] = v.map((p: THREE.Vector3 | THREE.Vector4) => p.toArray());
  }
  return { geometry, points, sill: g.sill, floor: g.floor };
}
/** Build all cars in the background. One needed sooner is simply built on the spot. */
export function prebuildCars(first: string) {
  const worker = new Worker(new URL('./carWorker.ts', import.meta.url), { type: 'module' });
  let left = Object.keys(STYLES).length * 3;
  worker.onmessage = (e: MessageEvent<{ id: string; level: Level; data: ReturnType<typeof pack> }>) => {
    const { id, level, data } = e.data, key = keyOf(id, level);
    if (!cache.has(key)) {
      const out: Record<string, unknown> = { sill: data.sill, floor: data.floor, style: STYLES[id] };
      for (const [k, attrs] of Object.entries(data.geometry)) { const g = new THREE.BufferGeometry(); for (const [n, a] of Object.entries(attrs as Packed)) { const at = new THREE.BufferAttribute(a.array, a.size); if (n === 'index') g.setIndex(at); else g.setAttribute(n, at); } out[k] = g; }
      for (const [k, list] of Object.entries(data.points)) out[k] = list.map((p) => (p.length === 4 ? new THREE.Vector4(...p) : new THREE.Vector3(...p)));
      cache.set(key, out as unknown as CarGeometry);
    }
    if (--left === 0) worker.terminate();
  };
  worker.postMessage(first);
}

function build(spec: CarSpec, level: Level): CarGeometry {
  const fine = level === 0, by = <T,>(a: T, b: T, c: T) => (level === 0 ? a : level === 1 ? b : c);
  const st = STYLES[spec.id]!, b = spec.body, S = new CarSurface(spec, st), { W, zF, zR, zN, zT, zC, zE, zRf, zRr, arch } = S, r = b.wheelRadius, bot = b.clearance;
  const paint = new Shell(), glass = new Shell(), trim = new Shell(), metal = new Shell(), grille = new Shell(), lens = new Shell(), red = new Shell(), head = new Shell(), tail = new Shell(), liner = new Shell(), decal = new Shell();

  const exhausts: THREE.Vector3[] = [];

  // --- Openings, scaled from the style's fractions
  const [f0, f1] = S.endRange(true), [r0, r1] = S.endRange(false);
  const front = (p: readonly P2[], rad: number): Opening => ({ face: 'front', poly: rounded(p.map(([x, y]): P2 => [x * W, lerp(f0, f1, y)]), rad) });
  const back = (p: readonly P2[], rad: number): Opening => ({ face: 'rear', poly: rounded(p.map(([x, y]): P2 => [x * W, lerp(r0, r1, y)]), rad) });
  const lamp = front(st.lamp, 0.02), mouth = front(st.grille, 0.035), duct = st.intake && front(st.intake, 0.03), rearLamp = back(st.tailLamp, 0.016);
  const arches: Opening[] = [zF, zR].map((z) => ({ face: 'side', poly: circle(z, r, arch, by(64, 32, 16)) }));
  const hoodVents: Opening[] = st.hoodVents.map((v) => ({ face: 'top', poly: rounded(v.map(([x, t]): P2 => [x * W, lerp(zF, zC, t)]), 0.02) }));
  const sideOpen: Opening[] = [];
  if (st.sideVent) { const z = zF - arch - 0.075, y = r * 1.45; sideOpen.push({ face: 'side', poly: rounded([[z, y - 0.09], [z - 0.02, y + 0.1], [z - 0.17, y + 0.075], [z - 0.12, y - 0.07]], 0.02) }); }
  if (st.sideScoop) { const z = zR + arch + 0.07, y = r * 1.5; sideOpen.push({ face: 'side', poly: rounded([[z, y - 0.15], [z + 0.02, y + 0.16], [z + 0.3, y + 0.13], [z + 0.14, y - 0.12]], 0.03) }); }

  // --- Panels
  const nu = by(190, 72, 40);
  const inCabin = (p: P3) => p[2] < zC - 0.06 && p[2] > zE + 0.06 && p[0] < S.cabin(p[2], 2)[0] - 0.05;
  panel(paint, steps(nu), [...steps(by(30, 12, 6), (t) => t * 0.94), st.line, 0.97, 1].sort((p, q) => p - q), (u, v) => {
    const h = S.beltHit(u, v);
    if (v < 0.999) return h;
    const n = S.topHit(...([h.p[0], h.p[2]] as [number, number])).n, m = [h.n[0] + n[0], h.n[1] + n[1], h.n[2] + n[2]] as const, l = Math.hypot(...m);
    return { p: h.p, n: [m[0] / l, m[1] / l, m[2] / l] };
  }, [...arches, lamp, mouth, ...(duct ? [duct] : []), rearLamp, ...sideOpen]);
  panel(paint, steps(nu), steps(by(30, 10, 6), (t) => t * (0.55 + 0.45 * t)), (u, t) => {
    const p = S.top(u, t), h = S.topHit(p[0], p[2]);
    if (t > 0) return { p, n: h.n };
    const a = S.beltHit(u, 1).n, m = [h.n[0] + a[0], h.n[1] + a[1], h.n[2] + a[2]] as const, l = Math.hypot(...m);
    return { p, n: [m[0] / l, m[1] / l, m[2] / l] };
  }, hoodVents, (p) => !inCabin(p));

  // --- What sits in the openings
  const BLACK = '#060708', DARK = '#0d0e10', SATIN = '#17191b';
  for (const o of [mouth, ...(duct ? [duct] : [])]) {
    trim.color(DARK); collar(trim, S, o, 0.1, 0.003);
    trim.color(BLACK); fill(trim, S, o, -0.1, 1, 2);
    fill(grille, S, o, -0.03);
  }
  for (const o of [...sideOpen, ...hoodVents]) {
    trim.color(DARK); collar(trim, S, o, 0.05, 0.002);
    trim.color(BLACK); fill(trim, S, o, -0.05, 1, 2);
    if (!fine) continue;
    // Louvres across the opening.
    const xs = o.poly.map((p) => p[0]), ys = o.poly.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const vertical = o.face === 'side', span = vertical ? [x0, x1] as const : [y0, y1] as const, k = Math.max(2, Math.round((span[1] - span[0]) / 0.05));
    for (let i = 1; i < k; i++) {
      const c = lerp(span[0], span[1], i / k), clip = o.poly.flatMap((p, j): number[] => { const q = o.poly[(j + 1) % o.poly.length]!, a = vertical ? 0 : 1; return (p[a]! - c) * (q[a]! - c) <= 0 && p[a] !== q[a] ? [lerp(p[1 - a]!, q[1 - a]!, (c - p[a]!) / (q[a]! - p[a]!))] : []; });
      const a = Math.min(...clip), d = Math.max(...clip);
      trim.color(SATIN).skin(3, 2, (u, v) => { const m = lerp(a, d, u), h = project(S, o.face, vertical ? [c + v * 0.03, m] : [m, c - v * 0.034]); return along(h, -0.004 - v * 0.03); }, () => (vertical ? [1, 0, 0.6] : [0, 1, 0.4]));
    }
  }
  /** Strip of light following a path given in face fractions. */
  const ribbon = (out: Shell, face: 'front' | 'rear', path: readonly P2[], width: number, off: number) => {
    const y = (v: number) => (face === 'front' ? lerp(f0, f1, v) : lerp(r0, r1, v));
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i]!, c = path[i + 1]!, dx = (c[0] - a[0]) * W, dy = y(c[1]) - y(a[1]), l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
      out.grid(Math.max(2, Math.ceil(l / 0.05)), 1, (u, v) => { const h = S.end(face === 'front', Math.max(0, lerp(a[0], c[0], u) * W + nx * (v - 0.5) * width), lerp(y(a[1]), y(c[1]), u) + ny * (v - 0.5) * width); return { p: along(h, off), n: h.n }; });
    }
  };
  trim.color('#101214'); collar(trim, S, lamp, 0.08, 0.002);
  trim.color('#0a0c0e'); fill(trim, S, lamp, -0.075, 1, 3);
  fill(lens, S, lamp, -0.004);
  for (const p of st.drl) ribbon(head, 'front', p, 0.013, -0.02);
  for (const [x, y] of st.projectors) {
    const h = S.end(true, x * W, lerp(f0, f1, y)), c = along(h, -0.045), R = 0.034;
    metal.color('#c4c8cc').add(new THREE.TorusGeometry(R, 0.006, 8, fine ? 28 : 12).translate(c[0], c[1], c[2] + 0.018));
    metal.color('#54585c').add(new THREE.CylinderGeometry(R, R * 0.7, 0.05, fine ? 24 : 10, 1, true).rotateX(HALF).translate(c[0], c[1], c[2]));
    head.add(new THREE.SphereGeometry(R * 0.78, fine ? 18 : 8, 8, 0, Math.PI * 2, 0, HALF).rotateX(HALF).scale(1, 1, 0.55).translate(c[0], c[1], c[2] - 0.002));
  }
  trim.color('#0c0c0e'); collar(trim, S, rearLamp, 0.05, 0.002);
  trim.color('#16080a'); fill(trim, S, rearLamp, -0.048, 1, 3);
  fill(red, S, rearLamp, -0.003);
  {
    const q = st.tailLamp, at = (u: number, v: number): P2 => { const a = q[0]!, c = q[1]!, d = q[2]!, e = q[3]!; return [lerp(lerp(a[0], c[0], u), lerp(e[0], d[0], u), v), lerp(lerp(a[1], c[1], u), lerp(e[1], d[1], u), v)]; };
    if (st.tailStyle === 'blade') { ribbon(tail, 'rear', [at(0.04, 0.72), at(0.5, 0.72), at(0.96, 0.72)], 0.014, -0.014); ribbon(tail, 'rear', [at(0.3, 0.28), at(0.96, 0.28)], 0.009, -0.024); ribbon(tail, 'rear', [at(0.965, 0.28), at(0.965, 0.72)], 0.012, -0.018); }
    else if (st.tailStyle === 'bar') { ribbon(tail, 'rear', [[0, at(0, 0.5)[1]], at(0.96, 0.5)], 0.016, -0.012); ribbon(tail, 'rear', [at(0.78, 0.2), at(0.96, 0.2)], 0.01, -0.02); }
    else if (st.tailStyle === 'blocks') for (const u of [0.17, 0.5, 0.83]) ribbon(tail, 'rear', [at(u, 0.14), at(u, 0.86)], ((q[1]![0] - q[0]![0]) * W) / 4.4, -0.02);
    else for (const u of [0.25, 0.72]) { const [x, y] = at(u, 0.5), h = S.end(false, x * W, lerp(r0, r1, y)), c = along(h, -0.02); tail.add(new THREE.TorusGeometry(0.036, 0.007, 8, 28).translate(...c)); tail.add(new THREE.CircleGeometry(0.014, 14).rotateY(Math.PI).translate(...c)); }
  }

  // --- Wheel arches: a returned lip, then the liner
  arches.forEach((o, k) => {
    const zw = k ? zR : zF, inner = W - b.tyreWidth - 0.2, floor = bot - 0.01;
    for (let i = 0; i < o.poly.length; i++) {
      const p = o.poly[i]!, q = o.poly[(i + 1) % o.poly.length]!;
      if (Math.min(p[1], q[1]) < floor) continue;
      const a = S.side(p[0], p[1]), c = S.side(q[0], q[1]), n: P3 = [0, (r - p[1]) / arch, (zw - p[0]) / arch], n2: P3 = [0, (r - q[1]) / arch, (zw - q[0]) / arch];
      const A: Hit = { p: along(a, 0.002), n }, B: Hit = { p: along(c, 0.002), n: n2 }, C: Hit = { p: [a.p[0] - 0.055, p[1], p[0]], n }, D: Hit = { p: [c.p[0] - 0.055, q[1], q[0]], n: n2 };
      paint.tri(A, B, C); paint.tri(B, D, C);
      const E: Hit = { p: [inner, p[1], p[0]], n }, F: Hit = { p: [inner, q[1], q[0]], n: n2 };
      liner.tri(C, D, E); liner.tri(D, F, E);
    }
    liner.add(new THREE.CircleGeometry(arch, 28).rotateY(HALF).translate(inner, r, zw));
  });

  // --- Greenhouse
  const mid = (zC + zE) / 2, outward = (p: P3): P3 => [p[0], (p[1] - (b.roof - 0.42)) * 1.2, (p[2] - mid) * 0.4], long = by(26, 10, 5);
  const skin = (out: Shell, z0: number, z1: number, t0: number, t1: number, n = long, m = by(12, 5, 3), lift = 0) => out.skin(n, m, (u, v) => { const p = S.cabin(lerp(z0, z1, u), lerp(t0, t1, v)); if (!lift) return p; const o = outward(p), l = Math.hypot(...o); return [Math.max(0, p[0] + (o[0] / l) * lift), p[1] + (o[1] / l) * lift, p[2] + (o[2] / l) * lift]; }, outward);
  const hatch = b.cabin[3] > 0.96, quarter = lerp(zE, zRr, hatch ? 0.95 : 0.6), sideFront = zC - 0.1;
  skin(paint, zRr, zRf, 0, 1.08);
  skin(paint, zRf, zC, 0.9, 1.1); skin(paint, zE, zRr, 0.86, 1.08);
  skin(paint, zE, quarter, 1.08, 2, 12);
  skin(paint, quarter, zC, 1.95, 2.02, long, 2);
  skin(paint, zRr, zRr - 0.03, 0, 0.88, 2);
  skin(glass, zRf + 0.012, zC - 0.01, 0, 0.9); skin(glass, zE + 0.05, zRr - 0.03, 0, 0.86); skin(glass, quarter, sideFront, 1.1, 1.95, long, 8);
  // Black ceramic borders and pillar covers.
  trim.color('#050607');
  skin(trim, zRf + 0.012, zC - 0.01, 0.85, 0.905, long, 2, 0.0015); skin(trim, zRf + 0.012, zRf + 0.065, 0, 0.88, 2, 10, 0.0015); skin(trim, zC - 0.09, zC, 0, 0.88, 3, 10, 0.002);
  skin(trim, zE + 0.05, zRr - 0.03, 0.8, 0.865, long, 2, 0.0015); skin(trim, zE, zE + 0.09, 0, 0.88, 3, 10, 0.002); skin(trim, zRr - 0.075, zRr - 0.025, 0, 0.84, 2, 10, 0.0015);
  skin(trim, quarter, sideFront, 1.06, 1.14, long, 2, 0.0015); skin(trim, quarter, sideFront, 1.9, 1.965, long, 2, 0.0015); skin(trim, quarter - 0.01, quarter + 0.05, 1.08, 1.95, 2, 8, 0.0015); skin(trim, sideFront - 0.12, sideFront + 0.09, 1.08, 1.96, 3, 6, 0.002);
  const pillar = lerp(zRr, zRf, hatch ? 0.52 : 0.1);
  if (pillar > quarter + 0.12) skin(trim, pillar - 0.035, pillar + 0.035, 1.08, 1.95, 2, 8, 0.002);
  // Dark headlining, seen from outside through the glass.
  trim.color('#0b0c0e').skin(10, 8, (u, v) => { const p = S.cabin(lerp(zRr + 0.02, zRf - 0.02, u), v); return [p[0] * 0.97, p[1] - 0.022, p[2]]; }, () => [0, -1, 0]);

  // --- Aero and lower trim
  const plate = (s0: number, s1: number, out: number, inn: number, y: number, th: number, color = '#0c0d0f') => {
    const at = (u: number, d: number, dy: number): P3 => { const s = lerp(s0, s1, u), h = S.beltHit(s, 0.02), l = Math.hypot(h.n[0], h.n[2]) || 1; return [Math.max(0, h.p[0] + (h.n[0] / l) * d), y + dy, h.p[2] + (h.n[2] / l) * d]; }, n = fine ? 24 : 10;
    trim.color(color).skin(n, 1, (u, v) => at(u, lerp(-inn, out, v), th), () => [0, 1, 0]); trim.skin(n, 1, (u, v) => at(u, lerp(-inn, out, v), 0), () => [0, -1, 0]);
    trim.skin(n, 1, (u, v) => at(u, out, v * th), (p) => [p[0], 0, p[2] - mid]);
  };
  const sAt = (z: number) => { let lo = 0.05, hi = 0.95; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (S.belt(m, 0)[2] > z) lo = m; else hi = m; } return lo; };
  plate(0, sAt(zF + arch + 0.03), 0.045, 0.22, f0 - 0.012, 0.02);
  plate(sAt(zF - arch - 0.01), sAt(zR + arch + 0.01), 0.035, 0.16, bot - 0.012, 0.03);
  // Floor and diffuser.
  trim.color('#08090a').skin(1, 1, (u, v) => [u * (W - 0.2), bot + 0.015, lerp(zN - 0.3, zT + 0.62, v)], () => [0, -1, 0]);
  trim.color('#0e1012').skin(1, 6, (u, v) => [u * W * 0.74, lerp(bot + 0.015, r0 + 0.015, v ** 1.4), lerp(zT + 0.62, zT + 0.07, v)], () => [0, -1, 0]);
  for (const x of [0.12, 0.36, 0.6]) trim.color('#141618').skin(8, 1, (u, v) => { const z = lerp(zT + 0.6, zT + 0.05, u), y = lerp(bot + 0.015, r0 + 0.015, u ** 1.4); return [x * W, lerp(y, bot + 0.02 + 0.05 * u, v), z]; }, () => [1, 0, 0]);
  tail.skin(2, 1, (u, v) => [u * 0.055, r0 + 0.02 + v * 0.03, S.end(false, 0, r0 + 0.035).p[2] - 0.012], () => [0, 0, -1]);
  if (spec.id === 'sable-rs' || spec.id === 'ironwood-x' || spec.id === 'halcyon-s') for (const y of [0.2, 0.42]) trim.color('#0c0d0f').skin(6, 2, (u, v) => { const h = S.side(zF + arch + 0.05 + (1 - u) * 0.24, lerp(f0, f1, y + u * 0.09)); return along(h, v * (0.02 + 0.055 * u)); }, () => [0, 1, 0]);

  // --- Fittings
  const cowlY = S.topY(S.baseX, zC), mz = zC - 0.3, mx = S.cabin(mz, 2)[0] + 0.15, my = S.topY(S.baseX, mz) + 0.115;
  {
    const shell = new THREE.SphereGeometry(1, fine ? 22 : 10, fine ? 14 : 7), p = shell.getAttribute('position');
    for (let i = 0; i < p.count; i++) { const z = p.getZ(i), k = Math.sign(p.getX(i)) * Math.abs(p.getX(i)) ** 0.75; p.setXYZ(i, k * 0.115, Math.sign(p.getY(i)) * Math.abs(p.getY(i)) ** 0.8 * 0.062, z < 0 ? z * 0.012 - 0.012 : z * 0.085); }
    shell.computeVertexNormals();
    paint.add(shell.translate(mx, my, mz));
    metal.color('#9aa4ac').add(box(0.18, 0.088, 0.004, 0.002).translate(mx, my, mz - 0.025));
    trim.color(SATIN).add(rod([S.cabin(mz, 2)[0] - 0.02, my - 0.075, mz + 0.03], [mx - 0.03, my - 0.03, mz + 0.03], 0.014));
  }
  const doorF = zC - 0.16, doorR = Math.max(zR + arch + 0.05, Math.min(pillar, zRr + 0.35) - 0.12), handleY = lerp(bot, S.topY(W * 0.9, doorR), 0.79);
  if (fine) {
    const h = S.side(doorR + 0.17, handleY);
    trim.color(BLACK).add(box(0.012, 0.045, 0.19, 0.005).translate(h.p[0] - 0.003, h.p[1], h.p[2]));
    paint.add(box(0.016, 0.022, 0.175, 0.007).translate(h.p[0] + 0.012, h.p[1] + 0.004, h.p[2]));
    // Tow eyes, bonnet pins and a fuel filler.
    metal.color('#c3c6c9').add(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 12).translate(...along(S.topHit(W * 0.5, zN - 0.34), 0.004)));
    const fuel = S.side(zR - arch * 0.35 + 0.02, r + arch + 0.07);
    metal.color('#6d7175').add(new THREE.TorusGeometry(0.058, 0.003, 6, 32).rotateY(HALF).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(...fuel.n))).translate(...along(fuel, 0.001)));
  }

  // --- Mirror what is symmetrical; everything below is placed whole
  for (const s of [paint, glass, trim, metal, grille, lens, red, head, tail, liner]) s.mirror();

  // Bonnet badge and wipers.
  const nose = S.topHit(0, S.noseEdge(0) - 0.12);
  metal.color('#d2d5d8').add(new THREE.CylinderGeometry(0.034, 0.036, 0.006, 6).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...nose.n))).translate(...along(nose, 0.003)));
  if (fine) for (const [x0, x1] of [[0.12, 0.6], [-0.46, 0.02]] as const) {
    const at = (x: number, z: number): P3 => { const base = S.cabin(z, 2)[0], p = S.cabin(z, Math.min(0.85, Math.abs(x) / Math.max(0.2, base))); return [x, p[1] + 0.016, p[2] + 0.014]; };
    trim.color('#0a0a0b').add(tube([at(x0 * S.baseX * 1.2, zC - 0.1), at((x0 + x1) * 0.5 * S.baseX * 1.2, zC - 0.12), at(x1 * S.baseX * 1.2, zC - 0.17)], 0.007, 8));
  }
  if (!hatch && spec.id !== 'zephyr-lm') trim.color(DARK).add(new THREE.ConeGeometry(0.03, 0.055, 4).scale(0.45, 1, 1.9).translate(0, b.roof + 0.02, zRr + 0.05));
  cabinInside(); rearWing(); exhaustsAndPlate(); decals();

  function cabinInside() {
    if (level === 2) { trim.color('#0a0b0c').add(box(S.baseX * 1.8, 0.4, (zC - zE) * 0.7).translate(0, cowlY - 0.3, mid)); trim.color('#dcdad2').add(new THREE.SphereGeometry(0.13, 8, 6).translate(S.baseX * 0.45, b.roof - 0.2, lerp(zRr, zRf, 0.3))); return; }
    const floor = bot + 0.06, dashZ = zC - 0.34, seatZ = lerp(zRr, zRf, 0.42) - (spec.id === 'zephyr-lm' ? 0.12 : 0), wide = S.baseX - 0.05, driver = spec.id === 'zephyr-lm' ? 0 : wide * 0.5, sit = b.roof - 0.93;
    trim.color('#0a0b0c').add(box(wide * 2, 0.03, zC - zE - 0.3).translate(0, floor, mid));
    for (const s of [1, -1]) trim.color('#0f1113').add(box(0.04, cowlY - floor - 0.1, zC - zE - 0.4).translate(s * wide, (cowlY + floor) / 2 - 0.04, mid));
    trim.color('#111315').add(box(wide * 1.94, 0.2, 0.36, 0.07).translate(0, cowlY - 0.13, dashZ)).add(box(0.34, 0.09, 0.2, 0.04).translate(driver, cowlY - 0.02, dashZ - 0.07));
    trim.color('#0c0d0f').add(box(0.2, 0.26, 0.9, 0.04).translate(0, floor + 0.12, dashZ - 0.5)).add(box(wide * 1.9, 0.5, 0.05).translate(0, floor + 0.3, Math.max(zE + 0.3, seatZ - 0.62)));
    metal.color('#8a8e92').add(rod([driver ? 0.02 : 0.3, floor + 0.24, dashZ - 0.34], [driver ? 0.02 : 0.3, floor + 0.38, dashZ - 0.36], 0.009)).add(new THREE.SphereGeometry(0.023, 10, 8).translate(driver ? 0.02 : 0.3, floor + 0.4, dashZ - 0.36));
    const wheelAt = new THREE.Vector3(driver, cowlY - 0.04, dashZ - 0.3), tilt = 0.35;
    const steer = new THREE.TorusGeometry(0.17, 0.016, 8, fine ? 30 : 12), hubG = box(0.3, 0.05, 0.02).translate(0, 0, 0);
    trim.color('#101113').add(steer.rotateX(tilt).translate(...wheelAt.toArray())).add(hubG.rotateX(tilt).translate(...wheelAt.toArray()));
    for (const x of driver ? [driver, -driver] : [0]) {
      const c = x === driver ? '#1c1e21' : '#1c1e21';
      trim.color(c).add(box(0.46, 0.13, 0.5, 0.05).translate(x, sit, seatZ + 0.06)).add(box(0.44, 0.62, 0.11, 0.05).rotateX(-0.24).translate(x, sit + 0.34, seatZ - 0.27)).add(box(0.27, 0.2, 0.09, 0.04).rotateX(-0.2).translate(x, sit + 0.7, seatZ - 0.36));
      for (const s of [1, -1]) trim.add(box(0.07, 0.4, 0.17, 0.03).rotateX(-0.24).translate(x + s * 0.21, sit + 0.32, seatZ - 0.2)).add(box(0.06, 0.12, 0.42, 0.03).translate(x + s * 0.22, sit + 0.07, seatZ + 0.06));
      trim.color('#a02018'); for (const s of [1, -1]) trim.add(box(0.05, 0.44, 0.012, 0.004).rotateX(-0.24).translate(x + s * 0.09, sit + 0.37, seatZ - 0.205));
    }
    // Driver: suit, arms on the wheel, helmet with visor.
    const headAt: P3 = [driver, b.roof - 0.205, seatZ - 0.16], suit = '#23262b';
    trim.color(suit).add(new THREE.CapsuleGeometry(0.15, 0.24, 5, 14).scale(1.12, 1, 0.78).rotateX(-0.2).translate(driver, sit + 0.33, seatZ - 0.12));
    for (const s of [1, -1]) {
      const sh: P3 = [driver + s * 0.185, sit + 0.48, seatZ - 0.13], el: P3 = [driver + s * 0.25, sit + 0.28, seatZ + 0.12], ha: P3 = [driver + s * 0.155, wheelAt.y + 0.03, wheelAt.z - 0.015];
      trim.color(suit).add(rod(sh, el, 0.05, 10)).add(rod(el, ha, 0.038, 10)).add(new THREE.SphereGeometry(0.052, 10, 8).translate(...sh)).add(new THREE.SphereGeometry(0.046, 10, 8).translate(...el));
      trim.color('#c9c6bd').add(new THREE.SphereGeometry(0.043, 10, 8).translate(...ha));
      trim.color(suit).add(rod([driver + s * 0.1, sit + 0.12, seatZ - 0.02], [driver + s * 0.12, floor + 0.2, dashZ - 0.1], 0.07, 10));
    }
    trim.color('#dcdad2').add(new THREE.SphereGeometry(0.133, fine ? 24 : 12, 16).scale(0.93, 1, 1.08).translate(...headAt));
    trim.color(st.stripeColor).add(new THREE.SphereGeometry(0.135, 24, 6, 0, Math.PI * 2, 0.3, 0.35).scale(0.93, 1, 1.08).translate(...headAt));
    metal.color('#1a1d22').add(new THREE.SphereGeometry(0.1345, 24, 10, 0.35, Math.PI - 0.7, 1.15, 0.62).scale(0.95, 1, 1.1).translate(...headAt));
    // Roll cage.
    const hoopZ = seatZ - 0.5, y1 = b.roof - 0.075, xr = S.railX - 0.05, bars: [P3, P3][] = [[[wide - 0.04, floor, hoopZ], [wide - 0.05, cowlY - 0.05, hoopZ]], [[wide - 0.05, cowlY - 0.05, hoopZ], [xr, y1, hoopZ]], [[xr, y1, hoopZ], [xr, y1, zRf - 0.05]], [[xr, y1, zRf - 0.05], [wide - 0.06, cowlY - 0.04, zC - 0.26]]];
    trim.color('#6c7074');
    if (hoopZ > zE + 0.1 && fine) { for (const [p, q] of bars) for (const s of [1, -1]) trim.add(rod([p[0] * s, p[1], p[2]], [q[0] * s, q[1], q[2]], 0.019)); trim.add(rod([xr, y1, hoopZ], [-xr, y1, hoopZ], 0.019)).add(rod([xr, y1, hoopZ], [-wide + 0.05, floor + 0.2, hoopZ], 0.019)).add(rod([-xr, y1, hoopZ], [wide - 0.05, floor + 0.2, hoopZ], 0.019)); }
  }

  function rearWing() {
    const kind = b.spoiler;
    if (kind === 'none' || kind === 'duck') return;
    if (kind === 'lip') {
      if (!hatch) { trim.color(DARK).skin(20, 3, (u, v) => { const x = lerp(-0.8, 0.8, u) * W, z = zT + 0.1 + 0.05 * (x / W) ** 2 - v * 0.05; return [x, S.topY(Math.abs(x), zT + 0.1) + 0.004 + v * 0.035, z]; }, () => [0, 1, 0.6]); return; }
      const z = zRr - 0.02, half = S.railX * 0.97;
      paint.skin(18, 12, (u, v) => { const x = lerp(-half, half, u), a = v * Math.PI * 2, k = 1 - 0.12 * (x / half) ** 2; return [x, b.roof - 0.035 - 0.03 * (x / half) ** 2 + Math.sin(a) * 0.016, z - 0.13 * k + Math.cos(a) * 0.15 * k]; }, (p) => [0, p[1] - (b.roof - 0.035), 0.0001]);
      return;
    }
    const lm = kind === 'lmwing', y = lm ? 1.03 : hatch ? b.roof + 0.14 : S.topY(0, zT + 0.2) + 0.33, z = lm ? zT + 0.12 : hatch ? zRr - 0.22 : zT + 0.12, half = W * (lm ? 0.95 : 0.88), chord = lm ? 0.36 : 0.29;
    const foil = (yy: number, zz: number, c: number, tilt: number) => trim.color('#0d0f11').skin(8, 22, (u, v) => {
      const a = v * Math.PI * 2, q = 0.5 + 0.5 * Math.cos(a), th = 0.13 * Math.sqrt(Math.max(0, q)) * (1 - q) * 2.1 + 0.004, dy = Math.sin(a) >= 0 ? th * 0.35 : -th, zz1 = (q - 0.5) * c, yy1 = dy * c - 0.05 * c * Math.sin(Math.PI * q);
      // q = 1 is the trailing edge, at the back.
      return [lerp(-half, half, u), yy + yy1 * Math.cos(tilt) + zz1 * Math.sin(tilt), zz - zz1 * Math.cos(tilt) + yy1 * Math.sin(tilt)];
    }, (p) => [0, p[1] - yy, 0.0001 + (p[2] - zz) * 0.2]);
    foil(y, z, chord, 0.12); foil(y + 0.075, z - chord * 0.56, chord * 0.36, 0.5);
    for (const s of [1, -1]) {
      trim.color('#101214').add(box(0.012, 0.25, chord + 0.16, 0.005).translate(s * half, y - 0.02, z - 0.04));
      const foot = hatch ? b.roof - 0.06 : S.topY(W * 0.42, z + 0.16) - 0.02;
      const sh = new THREE.Shape([[z + 0.2, foot], [z + 0.08, foot], [z - 0.02, y - 0.012], [z + 0.09, y - 0.012]].map(([p, q]) => new THREE.Vector2(p, q)));
      trim.color('#17191b').add(new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: false }).rotateY(-HALF).translate(s * W * 0.42 + 0.007, 0, 0));
    }
    if (lm) paint.add(box(0.018, 0.34, 0.95, 0.006).rotateX(-0.12).translate(0, S.topY(0, zR) + 0.2, zR - 0.18));
  }

  function exhaustsAndPlate() {
    const at: P3[] = [], y = r0 + 0.075;
    const tip = (x: number, R: number) => {
      const z = S.end(false, x, y + 0.02).p[2];
      metal.color('#a9adb2').add(new THREE.CylinderGeometry(R, R * 0.96, 0.17, fine ? 28 : 12, 1, true).rotateX(HALF).translate(x, y, z + 0.055)).color('#4d4a55').add(new THREE.CylinderGeometry(R * 0.88, R * 0.88, 0.16, 20, 1, true).rotateX(HALF).scale(1, 1, 1).translate(x, y, z + 0.06));
      metal.color('#c9ccd0').add(new THREE.TorusGeometry(R * 0.94, R * 0.07, 6, fine ? 28 : 12).translate(x, y, z - 0.03));
      trim.color('#020202').add(new THREE.CircleGeometry(R * 0.88, 18).rotateY(Math.PI).translate(x, y, z + 0.05));
      at.push([x, y, z - 0.03]);
    };
    if (st.exhaust === 'corner2') { tip(W * 0.52, 0.052); tip(-W * 0.52, 0.052); }
    else if (st.exhaust === 'corner4') for (const s of [1, -1]) { tip(s * W * 0.5, 0.043); tip(s * W * 0.62, 0.043); }
    else if (st.exhaust === 'centre') { tip(0.065, 0.05); tip(-0.065, 0.05); }
    else if (st.exhaust === 'side') for (const s of [1, -1]) { const h = S.side(zR + arch + 0.02, bot + 0.1), p: P3 = [s * (h.p[0] + 0.015), bot + 0.09, zR + arch + 0.1]; metal.color('#a9adb2').add(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 18, 1, true).rotateX(HALF).rotateY(s * -0.5).translate(...p)); at.push([p[0], p[1], p[2] - 0.1]); }
    else at.push([0.5, bot + 0.1, zT], [-0.5, bot + 0.1, zT]);
    exhausts.push(...at.map((p) => new THREE.Vector3(...p)));
  }

  function decals() {
    const quad = (f: (u: number, v: number) => Hit, uv: readonly [number, number, number, number], n = 8, off = 0.003, m = 5) => decal.grid(fine ? n : 3, fine ? m : 2, (u, v) => { const h = f(u, v); return { p: along(h, off), n: h.n }; }, (u, v) => [lerp(uv[0], uv[2], u), lerp(uv[1], uv[3], v)]);
    const flip = (h: Hit): Hit => ({ p: [-h.p[0], h.p[1], h.p[2]], n: [-h.n[0], h.n[1], h.n[2]] });
    /** Seen from outside, text runs towards the tail on the left flank and towards the nose on the right. */
    const flank = (z: number, y: number, w: number, h: number, uv: readonly [number, number, number, number]) => { quad((u, v) => S.side(z + (0.5 - u) * w, y + (v - 0.5) * h), uv, 24, 0.005, h > 0.2 ? 40 : 5); quad((u, v) => flip(S.side(z + (u - 0.5) * w, y + (v - 0.5) * h)), uv, 24, 0.005, h > 0.2 ? 40 : 5); };
    const doorZ = (doorF + doorR) / 2, doorY = lerp(bot + 0.1, S.topY(W * 0.92, doorZ), 0.47);
    flank(doorZ, doorY, 0.44, 0.44, DECAL.number(st.number));
    flank((zF - arch + doorF) / 2 + 0.02 > doorF ? zF - arch - 0.02 - 0.17 : doorF, bot + 0.16, 0.34, 0.06, DECAL.sponsor((st.sponsor + 3) % 8));
    flank(lerp(doorR, zR + arch, 0.5) - 0.02 < zR + arch + 0.16 ? doorR + 0.3 : doorR, bot + 0.16, 0.34, 0.06, DECAL.sponsor((st.sponsor + 1) % 8));
    // Screen banner, bonnet mark and number plates.
    quad((u, v) => { const z = zRf + 0.03 + (1 - v) * 0.1, p = S.cabin(z, Math.abs(u - 0.5) * 1.6), n = Math.hypot(1, 1.4); return { p: [Math.sign(u - 0.5) * p[0], p[1], p[2]], n: [0, 1.4 / n, 1 / n] }; }, DECAL.sponsor(st.sponsor), 14, 0.005);
    const plateY = lerp(r0, r1, 0.5), rearPlate = S.end(false, 0, plateY);
    trim.color(DARK).add(box(0.4, 0.13, 0.014, 0.005).translate(0, plateY, rearPlate.p[2] - 0.004));
    quad((u, v) => ({ p: [(0.5 - u) * 0.37, plateY + (v - 0.5) * 0.1, rearPlate.p[2] - 0.0125], n: [0, 0, -1] }), DECAL.plate(st.number), 1);
  }

  // --- Panel gaps
  const far = new THREE.Vector4(90, 90, 91, 91), pad = (l: THREE.Vector4[], n: number) => [...l, ...Array.from({ length: n - l.length }, () => far)].slice(0, n);
  const v4 = (a: number, c: number, d: number, e: number) => new THREE.Vector4(a, c, d, e), sill = bot + 0.1, belt = (z: number) => S.topY(W * 0.95, z);
  const sideSeams = [
    v4(doorF, sill + 0.03, doorF + 0.03, r * 1.5), v4(doorF + 0.03, r * 1.5, doorF - 0.02, belt(doorF) + 0.1), v4(doorF, sill + 0.03, doorR + 0.05, sill + 0.03), v4(doorR + 0.05, sill + 0.03, doorR - 0.02, r * 1.3), v4(doorR - 0.02, r * 1.3, doorR + 0.02, belt(doorR) + 0.1),
    v4(zF + arch + 0.0, r * 1.25, zN, lerp(f0, f1, 0.6)), v4(zR - arch, r * 1.35, zT, lerp(r0, r1, 0.58)), v4(zF - arch * 0.7, r + arch * 0.72, doorF + 0.02, belt(doorF) - 0.07),
  ];
  const hx = W * 0.74, topSeams = [v4(hx, zC + 0.02, hx * 0.98, zF), v4(hx * 0.98, zF, W * 0.6, S.noseEdge(W * 0.6) - 0.08), v4(W * 0.6, S.noseEdge(W * 0.6) - 0.08, W * 0.3, S.noseEdge(W * 0.3) - 0.07), v4(W * 0.3, S.noseEdge(W * 0.3) - 0.07, 0, S.noseEdge(0) - 0.07), v4(W * 0.66, zE + 0.02, W * 0.7, zT + 0.12), v4(W * 0.7, zT + 0.12, 0, zT + 0.09), v4(hx, zC + 0.02, 0, zC + 0.05)];

  const track = W - b.tyreWidth / 2 - 0.004, hubs = [new THREE.Vector3(track, r, zF), new THREE.Vector3(-track, r, zF), new THREE.Vector3(track, r, zR), new THREE.Vector3(-track, r, zR)];
  const pj = st.projectors[0]!, hp = S.end(true, pj[0] * W, lerp(f0, f1, pj[1])).p;
  return {
    paint: paint.geometry(), glass: glass.geometry(), trim: trim.geometry(), metal: metal.geometry(), grille: grille.geometry(), lens: lens.geometry(), redLens: red.geometry(), head: head.geometry(), tail: tail.geometry(), liner: liner.geometry(), decal: decal.geometry(),
    ...wheelGeometry(spec, st, level), hubs, headPos: [new THREE.Vector3(...hp), new THREE.Vector3(-hp[0], hp[1], hp[2])], exhausts, sideSeams: pad(sideSeams, SIDE_SEAMS), topSeams: pad(topSeams, TOP_SEAMS), sill, floor: bot, style: st,
  };
}
