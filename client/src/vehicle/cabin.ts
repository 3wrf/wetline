import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '@shared/math.ts';
import { box, type Level, rod, tube } from './carBody.ts';
import { curve, type P2, type P3, Shell } from './carSurface.ts';
import type { Fit } from './fit.ts';
import { meridian } from './meridian.ts';
import { SWATCH } from './swatch.ts';

/** What makes one car's cabin different from the next. */
export interface CabinStyle {
  wheel: 'classic' | 'sport' | 'flat' | 'square' | 'yoke' | 'model';
  gauges: 'dials' | 'triple' | 'digital' | 'glass' | 'race';
  vents: 'round' | 'slot' | 'band';
  shifter: 'stick' | 'lever' | 'none' | 'sequential';
  screen: 'tablet' | 'inset' | 'none';
  /** Decorative strip across the dash and doors. */
  strip: string;
  /** How far the dash rises over the instruments. */
  hood: number;
}
export const CABINS: Record<string, CabinStyle> = {
  'vanta-gt': { wheel: 'sport', gauges: 'dials', vents: 'round', shifter: 'lever', screen: 'inset', strip: '#8a5a34', hood: 0.05 },
  'kestrel-r': { wheel: 'flat', gauges: 'digital', vents: 'round', shifter: 'stick', screen: 'tablet', strip: '#a3271c', hood: 0.045 },
  'moraine-v8': { wheel: 'classic', gauges: 'triple', vents: 'slot', shifter: 'stick', screen: 'inset', strip: '#a9adb2', hood: 0.06 },
  'solace-e': { wheel: 'square', gauges: 'glass', vents: 'band', shifter: 'none', screen: 'tablet', strip: '#b98a5a', hood: 0.012 },
  'halcyon-s': { wheel: 'flat', gauges: 'digital', vents: 'slot', shifter: 'none', screen: 'inset', strip: '#1a1b1d', hood: 0.045 },
  'sable-rs': { wheel: 'sport', gauges: 'triple', vents: 'round', shifter: 'sequential', screen: 'none', strip: '#2a2c30', hood: 0.055 },
  'ironwood-x': { wheel: 'sport', gauges: 'race', vents: 'slot', shifter: 'sequential', screen: 'none', strip: '#6b6e72', hood: 0.04 },
  'zephyr-lm': { wheel: 'yoke', gauges: 'race', vents: 'slot', shifter: 'none', screen: 'none', strip: '#141618', hood: 0.03 },
  'meridian-c': { wheel: 'model', gauges: 'dials', vents: 'slot', shifter: 'none', screen: 'none', strip: '#141618', hood: 0 },
  'larkspur-s6': { wheel: 'classic', gauges: 'dials', vents: 'round', shifter: 'stick', screen: 'inset', strip: '#8a6a3a', hood: 0.052 },
};

export interface CabinGeometry {
  /** Leather, plastic, cloth and metal of the cabin. */
  soft: THREE.BufferGeometry; metal: THREE.BufferGeometry;
  /** Instrument faces and centre screen; both read from one picture. */
  screens: THREE.BufferGeometry;
  mirror: THREE.BufferGeometry;
  /** Turns about its hub, axis along z, facing -z. */
  steering: THREE.BufferGeometry;
  /** Helmet and body. The arms are placed live, so the hands stay on the wheel. */
  driver: THREE.BufferGeometry; helmet: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry; foreArm: THREE.BufferGeometry;
  layout: CabinLayout;
}
export interface CabinLayout { eye: THREE.Vector3; hub: THREE.Vector3; tilt: number; grip: number; shoulder: THREE.Vector3; mirror: THREE.Vector3 }
export const UPPER = 0.29, FORE = 0.27;
/** Where the instruments and the centre screen sit in the cabin's picture, in pixels. */
export const SCREEN = { w: 1024, h: 320, cluster: [0, 0, 640, 320], centre: [640, 0, 384, 320] } as const;

const HALF = Math.PI / 2, cache = new Map<string, CabinGeometry>();
export function cabinGeometry(f: Fit, cage: boolean, level: Level): CabinGeometry {
  const key = `${f.spec.id}${cage}${level}`, hit = cache.get(key);
  if (hit) return hit;
  const g = build(f, cage, level);
  cache.set(key, g);
  return g;
}

function layoutOf(f: Fit): CabinLayout {
  const m = meridian(), b = f.spec.body;
  if (f.furnished && m) return { eye: new THREE.Vector3(0, 0.955, 0.36), hub: m.hub.clone(), tilt: 0.3783, grip: 0.158, shoulder: new THREE.Vector3(0, 0.69, 0.5), mirror: new THREE.Vector3(-0.3, f.screen(0.3, 0.72)[1] - 0.04, 0.72) };
  const centre = f.spec.id === 'zephyr-lm', eye = new THREE.Vector3(centre ? 0 : f.sill(f.zRf)[0] * 0.48, b.roof - (centre ? 0.17 : 0.182), f.zRf - (centre ? 0.2 : 0.3)), cowl = f.top(0, f.zC + 0.04).p[1];
  const z = Math.min(eye.z + 0.57, f.zC - 0.34), ms = f.screen(0, f.zRf + 0.14);
  return { eye, hub: new THREE.Vector3(eye.x, Math.min(cowl - 0.1, eye.y - 0.315), z), tilt: 0.36, grip: f.spec.id === 'zephyr-lm' ? 0.145 : 0.172, shoulder: new THREE.Vector3(eye.x, eye.y - 0.3, eye.z - 0.07), mirror: new THREE.Vector3(centre ? -0.27 : 0, ms[1] - (centre ? 0.095 : 0.085), ms[2] - 0.04) };
}

function build(f: Fit, cage: boolean, level: Level): CabinGeometry {
  const fine = level === 0, st = CABINS[f.spec.id]!, L = layoutOf(f), soft = new Shell(), metal = new Shell(), screens = new Shell(), mirror = new Shell(), steer = new Shell(), body = new Shell(), helmet = new Shell(), upper = new Shell(), fore = new Shell();
  const { eye, hub } = L, SEAT = SWATCH.seat, DASH = SWATCH.dash, BLACK = '#0a0b0c', n = fine ? 40 : 14;
  /** Place something in the plane of the steering wheel. */
  const atWheel = (g: THREE.BufferGeometry) => g.rotateX(L.tilt).translate(hub.x, hub.y, hub.z);
  /** A picture facing the driver. Text reads left to right with x falling, seen from behind the wheel. */
  const screen = (c: THREE.Vector3, w: number, h: number, tilt: number, yaw: number, r: readonly [number, number, number, number], bend = 0) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ')), v = new THREE.Vector3();
    screens.grid(8, 1, (a, b) => { v.set((0.5 - a) * w, (b - 0.5) * h, -bend * (2 * a - 1) ** 2).applyQuaternion(q).add(c); return { p: [v.x, v.y, v.z], n: [0, 0, -1] }; }, (a, b): P2 => [(r[0] + a * r[2]) / SCREEN.w, 1 - (r[1] + (1 - b) * r[3]) / SCREEN.h]);
  };
  if (f.furnished) screen(new THREE.Vector3(0, 0.7, 1.066), 0.33, 0.128, 0.2, 0, SCREEN.cluster);
  else furnish();
  // Mirror, hung from the screen.
  soft.color('#0c0d0f').add(box(0.235, 0.066, 0.03, 0.014).translate(L.mirror.x, L.mirror.y, L.mirror.z)).add(rod([L.mirror.x, L.mirror.y + 0.02, L.mirror.z + 0.01], [L.mirror.x, L.mirror.y + 0.075, L.mirror.z + 0.05], 0.008));
  mirror.grid(1, 1, (u, v) => ({ p: [L.mirror.x + (0.5 - u) * 0.216, L.mirror.y + (v - 0.5) * 0.05, L.mirror.z - 0.0155], n: [0, 0, -1] }), (u, v) => [1 - u, v]);
  // Door mirrors: each shows its own side of the same picture of the road behind.
  if (!f.furnished) {
    const mz = f.zC - 0.3, mx = f.sill(mz)[0] + 0.15, my = f.top(f.W * f.spec.body.cabinWidth * 1.06, mz).p[1] + 0.115;
    for (const s of [1, -1]) mirror.grid(1, 1, (u, v) => ({ p: [s * mx + (0.5 - u) * 0.152, my + (v - 0.5) * 0.068, mz - 0.0285], n: [0, 0, -1] }), (u, v) => [s > 0 ? 1 - u * 0.4 : 0.4 - u * 0.4, v]);
  }
  wheel(); person();

  function furnish() {
    const b = f.spec.body, centre = f.spec.id === 'zephyr-lm', cowl = f.top(0, f.zC + 0.04).p[1], floor = b.clearance + 0.05, wide = (z: number) => f.sill(z)[0] - 0.045, lip = hub.z + 0.16, front = f.zC - 0.06, face = cowl - 0.045;
    // --- Dash: one swept surface from the windscreen, over the top, down to the knees
    const prof: P2[] = [[0, front], [0.35, lerp(front, lip, 0.55)], [0.62, lip], [0.72, lip - 0.012], [0.86, lip + 0.02], [1, lip + 0.14]], hgt: P2[] = [[0, face - 0.02], [0.35, face + 0.008], [0.6, face - 0.004], [0.7, face - 0.035], [0.85, face - 0.15], [1, face - 0.3]];
    const cluster = (x: number) => Math.exp(-(((x - hub.x) / 0.2) ** 4));
    const dash = (x: number, v: number, off = 0): P3 => { const e = Math.abs(x) / wide(lip), h = st.hood * 0.35 * cluster(x) * smoothstep(0.1, 0.55, v) * smoothstep(0.78, 0.62, v); return [x, curve(hgt, v) + h - 0.018 * e ** 4 + off * (v < 0.6 ? 1 : 0.2), curve(prof, v) - 0.05 * e ** 3 * smoothstep(0.2, 0.6, v) - off * smoothstep(0.55, 0.75, v)]; };
    const across = (u: number, v: number) => lerp(-1, 1, u) * lerp(wide(front), wide(lip), Math.min(1, v * 1.6));
    soft.color(DASH).skin(n, fine ? 26 : 10, (u, v) => dash(across(u, v), v), (p) => [0, p[1] - face + 0.1, lip + 0.1 - p[2]]);
    // Scuttle: closes the gap between the dash and the foot of the windscreen.
    soft.color(BLACK).skin(n, 3, (u, v) => { const x = lerp(-1, 1, u) * wide(front) * 1.06, y = f.top(x, f.zC + 0.05).p[1] + 0.014; return [x, v < 0.9 ? y : Math.min(y, face - 0.03), f.zC + 0.03 - v * 0.17]; }, () => [0, 1, -0.2]);
    // Padded band in the seat colour, edged with stitching, then the decorative strip.
    soft.color(SEAT).skin(n, 5, (u, v) => { const q = lerp(0.735, 0.83, v); return dash(across(u, q) * 0.985, q, 0.006 * Math.sin(Math.PI * v) + 0.002); }, () => [0, 0.2, -1]);
    metal.color(st.strip).skin(n, 2, (u, v) => { const q = lerp(0.85, 0.872, v); return dash(across(u, q) * 0.985, q, 0.005); }, () => [0, 0, -1]);
    if (fine) for (const q of [0.66, 0.732]) for (let i = 0; i < 90; i++) { const x = lerp(-0.96, 0.96, i / 89) * wide(lip), a = dash(x, q, 0.0025); soft.color('#8f8a80').add(new THREE.BoxGeometry(0.009, 0.0014, 0.0022).translate(a[0], a[1], a[2])); }

    // --- Instruments under their own hood
    const cw = st.gauges === 'glass' ? 0.36 : 0.31, ch = cw / 2, cz = lip + (st.gauges === 'glass' ? 0.0 : 0.035), cy = face + st.hood * 0.35 + (st.gauges === 'glass' ? 0.045 : 0.012);
    const c = new THREE.Vector3(hub.x, cy, cz);
    screen(c, cw, ch, 0.22, 0, SCREEN.cluster);
    soft.color('#08090a').add(box(cw + 0.024, ch + 0.024, 0.02, 0.008).rotateX(0.22).translate(c.x, c.y, c.z + 0.013));
    if (st.gauges !== 'glass') {
      const hoodAt = (u: number, v: number, t: number): P3 => { const a = Math.PI * u, k = 0.45, x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** k * (cw / 2 + 0.028 + t), y = Math.sin(a) ** k * (ch / 2 + 0.026 + t); return [c.x + x, c.y - 0.02 + y * (1 - 0.35 * v), lerp(cz - 0.075, cz + 0.16, v)]; };
      soft.color(DASH).skin(fine ? 30 : 12, 6, (u, v) => hoodAt(u, v, 0.006), (p) => [p[0] - c.x, p[1] - c.y + 0.05, 0]); soft.color(BLACK).skin(fine ? 30 : 12, 4, (u, v) => hoodAt(u, v * 0.4, 0), (p) => [c.x - p[0], c.y - p[1], 0]);
      soft.color(DASH).skin(fine ? 30 : 12, 1, (u, v) => hoodAt(u, 0, v * 0.006), () => [0, 0, -1]);
    }

    // --- Vents
    const vent = (x: number, w: number) => {
      const a = dash(x, 0.79, 0.004);
      if (st.vents === 'round') { metal.color('#a9adb1').add(new THREE.TorusGeometry(0.041, 0.0055, 8, fine ? 32 : 14).translate(...a)); soft.color(BLACK).add(new THREE.CircleGeometry(0.04, 24).rotateY(Math.PI).translate(a[0], a[1], a[2] + 0.004)); for (const y of [-0.02, 0, 0.02]) soft.color('#1b1d20').add(box(Math.sqrt(0.0015 - y * y) * 2, 0.004, 0.014, 0.0015).rotateX(0.3).translate(a[0], a[1] + y, a[2])); metal.color('#a9adb1').add(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 12).rotateX(HALF).translate(...a)); }
      else { const h = st.vents === 'band' ? 0.018 : 0.042; metal.color(st.vents === 'band' ? st.strip : '#3a3d40').add(box(w + 0.01, h + 0.01, 0.012, 0.004).translate(a[0], a[1], a[2] + 0.004)); soft.color(BLACK).add(box(w, h, 0.012, 0.002).translate(a[0], a[1], a[2] + 0.001)); for (let i = 1; i < (st.vents === 'band' ? 2 : 5); i++) soft.color('#1d1f22').add(box(w - 0.006, 0.0028, 0.012, 0.001).rotateX(0.35).translate(a[0], a[1] - h / 2 + (h * i) / (st.vents === 'band' ? 2 : 5), a[2] - 0.003)); }
    };
    if (fine) { const e = wide(lip); if (centre) { vent(0.33, 0.1); vent(-0.33, 0.1); } else { vent(e - 0.1, 0.11); vent(-e + 0.1, 0.11); vent(0.055, 0.09); vent(-0.055, 0.09); if (st.vents === 'band') vent(-e * 0.5, 0.32); } }

    // --- Centre screen and controls
    if (st.screen === 'tablet') { const t = new THREE.Vector3(0.0, face + 0.045, lip - 0.03); screen(t, 0.24, 0.2, 0.16, 0.0, SCREEN.centre); soft.color('#060708').add(box(0.254, 0.214, 0.012, 0.005).rotateX(0.16).translate(t.x, t.y, t.z + 0.008)); }
    if (st.screen === 'inset') { const a = dash(0, 0.93, 0.0), t = new THREE.Vector3(0, a[1] + 0.02, a[2] - 0.055); screen(t, 0.17, 0.142, 0.42, 0, SCREEN.centre); soft.color('#060708').add(box(0.19, 0.162, 0.04, 0.008).rotateX(0.42).translate(t.x, t.y - 0.004, t.z + 0.021)); }
    if (!centre) {
      // Console between the seats, rising into the dash.
      const z1 = lip + 0.05, z0 = eye.z - 0.25, top = (v: number) => lerp(floor + 0.3, face - 0.27, smoothstep(0.55, 1, v)), cx = 0.095, at = (u: number, v: number): P3 => { const a = Math.PI * u, k = 0.35; return [Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** k * cx, floor + (top(v) - floor) * Math.sin(a) ** k, lerp(z0, z1, v)]; };
      soft.color(DASH).skin(fine ? 24 : 10, 12, at, (p) => [p[0], p[1] - floor, 0]);
      metal.color(st.strip).add(box(0.13, 0.004, 0.42, 0.002).translate(0, top(0.2) + 0.003, lerp(z0, z1, 0.42)));
      soft.color(SEAT).add(box(0.15, 0.05, 0.24, 0.022).translate(0, top(0) + 0.035, z0 + 0.12));
      const sz = lerp(z0, z1, 0.62), sy = top(0.62);
      if (st.shifter === 'stick' || st.shifter === 'sequential') {
        const tall = st.shifter === 'sequential' ? 0.26 : 0.15;
        soft.color('#111214').add(new THREE.ConeGeometry(0.052, 0.07, 18, 3).translate(0, sy + 0.035, sz)); metal.color('#b4b8bc').add(rod([0, sy + 0.04, sz], [0.01, sy + tall, sz - 0.02], 0.0075, 12)).add(new THREE.SphereGeometry(0.025, 20, 14).scale(1, 1.12, 1).translate(0.01, sy + tall + 0.012, sz - 0.02));
        if (fine) metal.color('#8a8d91').add(new THREE.TorusGeometry(0.054, 0.004, 6, 28).rotateX(HALF).translate(0, sy + 0.006, sz));
      } else if (st.shifter === 'lever') { soft.color('#0d0e10').add(box(0.05, 0.075, 0.07, 0.022).translate(0, sy + 0.05, sz)); metal.color('#b4b8bc').add(box(0.052, 0.008, 0.05, 0.003).translate(0, sy + 0.088, sz)); }
      if (fine) {
        // Dials for the heating, a row of toggles and the starter.
        const a = dash(0, 0.985, 0); for (const x of [-0.055, 0.055]) metal.color('#a3a7ab').add(new THREE.CylinderGeometry(0.017, 0.019, 0.02, 24).rotateX(-0.9).translate(x, a[1] - 0.005, a[2] - 0.06));
        for (let i = 0; i < 5; i++) { const x = (i - 2) * 0.024; soft.color(i === 4 ? '#8c140c' : '#1b1d20').add(box(0.017, 0.012, 0.022, 0.003).translate(x, top(0.8) + 0.014, lerp(z0, z1, 0.8))); metal.color('#9a9ea2').add(rod([x, top(0.8) + 0.02, lerp(z0, z1, 0.8)], [x, top(0.8) + 0.036, lerp(z0, z1, 0.8) - 0.004], 0.0028, 8)); }
        // Handbrake.
        soft.color('#121315').add(rod([-0.045, top(0.3) + 0.025, lerp(z0, z1, 0.26)], [-0.045, top(0.3) + 0.075, lerp(z0, z1, 0.46)], 0.013, 12)); metal.color('#b4b8bc').add(new THREE.SphereGeometry(0.012, 12, 8).translate(-0.045, top(0.3) + 0.078, lerp(z0, z1, 0.465)));
      }
    }

    // --- Doors: panel, armrest, handle, speaker
    const dz0 = Math.max(f.zE + 0.15, eye.z - 0.55), dz1 = lip + 0.12;
    for (const s of [1, -1]) {
      const door = (u: number, v: number, off = 0): P3 => { const z = lerp(dz0, dz1, u), [x, y] = f.sill(z), rest = Math.exp(-(((v - 0.6) / 0.09) ** 2)) * 0.045 * smoothstep(0.02, 0.2, u) * smoothstep(1, 0.7, u); return [s * (x - 0.03 - 0.03 * smoothstep(1, 0.8, v) - rest - off + 0.02 * (1 - v)), lerp(floor, y + 0.004, v), z]; };
      soft.color(DASH).skin(fine ? 22 : 8, fine ? 22 : 8, (u, v) => door(u, v), () => [-s, 0, 0]);
      // Capping along the foot of the window, over the edge of the outer panel, carried on to the screen.
      const cap: P2[] = [[0.012, 0.01], [-0.01, 0.022], [-0.07, 0.02], [-0.088, 0.008], [-0.09, -0.07]];
      soft.color(DASH).skin(fine ? 26 : 8, 4, (u, v) => { const z = lerp(f.zE + 0.06, f.zC - 0.02, u), [x, y] = f.sill(z), k = cap[Math.round(v * 4)]!; return [s * (x + k[0]), y + k[1], z]; }, () => [-s * 0.6, 1, 0]);
      // Kick panel from the door forward to the bulkhead.
      soft.color('#101113').skin(1, 1, (u, v) => { const z = lerp(dz1 - 0.02, f.zC + 0.02, u), [x, y] = f.sill(z); return [s * (x - 0.05), lerp(floor, y, v), z]; }, () => [-s, 0, 0]);
      soft.color(SEAT).skin(14, 6, (u, v) => door(lerp(0.12, 0.86, u), lerp(0.68, 0.88, v), 0.005 * Math.sin(Math.PI * v) + 0.003), () => [-s, 0, 0]);
      metal.color(st.strip).skin(14, 2, (u, v) => door(lerp(0.1, 0.92, u), lerp(0.905, 0.925, v), 0.004), () => [-s, 0, 0]);
      if (!fine) continue;
      const a = door(0.72, 0.64, 0.012), c1 = door(0.5, 0.64, 0.012), sp = door(0.86, 0.24, 0.004); metal.color('#b0b4b8').add(tube([a, [a[0] - s * 0.025, a[1] + 0.015, lerp(a[2], c1[2], 0.2)], [c1[0] - s * 0.025, c1[1] + 0.015, lerp(a[2], c1[2], 0.8)], c1], 0.006, 14));
      metal.color('#6d7175').add(new THREE.TorusGeometry(0.07, 0.004, 6, 30).rotateY(HALF).translate(...sp)); soft.color('#0a0b0c').add(new THREE.CircleGeometry(0.069, 28).rotateY(-s * HALF).translate(sp[0] - s * 0.001, sp[1], sp[2]));
    }

    // --- Floor, bulkhead, pedals
    soft.color('#0e0f11').skin(1, 3, (u, v) => { const z = f.zC + [-0.12, 0, 0.015, -0.02][Math.round(v * 3)]!; return [lerp(-1, 1, u) * (f.sill(z)[0] - 0.02), lerp(floor, face, [0, 0.25, 0.8, 1][Math.round(v * 3)]!), z]; }, () => [0, 0.3, -1]);
    const mz = (f.zC + dz0) / 2, w0 = wide(eye.z) + 0.02;
    soft.color('#0c0d0e').add(box(w0 * 2, 0.02, f.zC - dz0 + 0.1, 0.004).translate(0, floor, mz));
    soft.color('#0f1012').add(box(w0 * 1.96, 0.55, 0.04, 0.01).rotateX(-0.12).translate(0, floor + 0.27, Math.max(dz0 - 0.1, f.zE + 0.2)));
    if (fine) for (const [x, h] of [[-0.09, 0.15], [0.02, 0.09], [0.13, 0.09]] as const) { metal.color('#9a9ea2').add(box(0.055, h, 0.01, 0.004).rotateX(0.5).translate(hub.x + x, floor + 0.13, f.zC - 0.12)); soft.color('#141517').add(rod([hub.x + x, floor + 0.13, f.zC - 0.115], [hub.x + x, floor + 0.32, f.zC - 0.06], 0.007)); }

    // --- Seats
    const model = meridian()?.seat[fine ? 0 : 1], sy = eye.y - 0.875, sz = eye.z - 0.13;
    for (const x of centre ? [0] : [eye.x, -eye.x]) {
      if (model && level < 2) soft.keep(model.clone().scale(clamp(w0 / 0.86, 0.72, 0.88), 1, 1).translate(x, sy, sz));
      else soft.color(SEAT).add(box(0.46, 0.13, 0.48, 0.05).translate(x, sy + 0.2, sz + 0.3)).add(box(0.44, 0.72, 0.11, 0.05).rotateX(-0.2).translate(x, sy + 0.55, sz));
      soft.color('#0b0c0d').add(box(0.42, Math.max(0.03, sy - floor + 0.05), 0.5, 0.01).translate(x, (sy + floor) / 2 + 0.02, sz + 0.28));
    }

    // --- Overhead: visors and reading lamp
    if (fine && !centre) for (const s of [1, -1]) { const a = f.roof(s * 0.34, f.zRf - 0.1).p; soft.color('#1b1c1f').add(box(0.34, 0.012, 0.14, 0.005).rotateX(0.1).translate(a[0], a[1] - 0.05, a[2])); }

    if (cage) {
      const hoop = eye.z - 0.36, y1 = f.roof(0.3, clamp(hoop, f.zRr + 0.05, f.zRf)).p[1] - 0.06, xr = f.sill(hoop)[0] * 0.78, xw = wide(hoop) - 0.02, belt = f.sill(hoop)[1], y2 = f.roof(xr * 0.9, f.zRf).p[1] - 0.05;
      const bars: [P3, P3][] = [[[xw, floor, hoop], [xw, belt - 0.03, hoop]], [[xw, belt - 0.03, hoop], [xr, y1, hoop]], [[xr, y1, hoop], [xr, y2, f.zRf - 0.03]], [[xr, y2, f.zRf - 0.03], [wide(lip) + 0.0, face - 0.01, lip + 0.12]], [[xw, belt - 0.25, hoop], [wide(lip) - 0.0, floor + 0.2, lip]]];
      soft.color(SWATCH.cage);
      for (const [p, q] of bars) for (const s of [1, -1]) soft.add(rod([p[0] * s, p[1], p[2]], [q[0] * s, q[1], q[2]], 0.019, fine ? 14 : 6)).add(new THREE.SphereGeometry(0.0195, 10, 6).translate(q[0] * s, q[1], q[2]));
      soft.add(rod([xr, y1, hoop], [-xr, y1, hoop], 0.019)).add(rod([xr, y1, hoop], [-xw, floor + 0.25, hoop], 0.019)).add(rod([-xr, y1, hoop], [xw, floor + 0.25, hoop], 0.019)).add(tube([[xr, y2, f.zRf - 0.03], [xr * 0.55, f.roof(xr * 0.55, f.zRf - 0.08).p[1] - 0.035, f.zRf - 0.08], [-xr * 0.55, f.roof(xr * 0.55, f.zRf - 0.08).p[1] - 0.035, f.zRf - 0.08], [-xr, y2, f.zRf - 0.03]], 0.019, 20));
    }
    // Column, stalks and shift paddles behind the wheel.
    soft.color('#0d0e10').add(atWheel(new THREE.CylinderGeometry(0.036, 0.055, 0.17, 20).rotateX(HALF).translate(0, 0, 0.12)));
    if (fine) { for (const s of [1, -1]) soft.color('#141517').add(atWheel(rod([s * 0.03, 0.01, 0.085], [s * 0.15, 0.03, 0.075], 0.006, 10))); if (st.shifter === 'none' || st.shifter === 'lever') for (const s of [1, -1]) metal.color('#7c8084').add(atWheel(box(0.028, 0.12, 0.004, 0.002).translate(s * 0.098, 0.03, 0.035))); }
  }

  function wheel() {
    const R = L.grip, q = fine ? 56 : 20, model = meridian()?.steering;
    if (st.wheel === 'model' && model) steer.keep(model.clone());
    else {
      // The rim as a closed path: round, flattened below, squared off, or open like an aircraft's.
      const at = (a: number): P3 => { const c = Math.cos(a), s = Math.sin(a), k = st.wheel === 'square' ? 0.62 : 1; let x = Math.sign(c) * Math.abs(c) ** k * R, y = Math.sign(s) * Math.abs(s) ** k * R; if (st.wheel === 'flat') y = Math.max(y, -R * 0.78); if (st.wheel === 'square') y *= 0.86; if (st.wheel === 'yoke') { x = Math.sign(c) * Math.abs(c) ** 0.4 * R; y = Math.sign(s) * Math.abs(s) ** 0.45 * R * 0.55; } return [x, y, 0]; };
      const path = new THREE.CatmullRomCurve3(Array.from({ length: q }, (_, i) => new THREE.Vector3(...at((i / q) * Math.PI * 2))), true, 'catmullrom', 0.3), thick = st.wheel === 'classic' ? 0.0125 : 0.0155;
      steer.color(st.wheel === 'classic' ? '#4a2a16' : '#0f1012').add(new THREE.TubeGeometry(path, fine ? 110 : 30, thick, fine ? 14 : 6, true));
      // Leather grips in the seat colour where the hands go, and a mark at the top.
      if (st.wheel !== 'classic') for (const s of [0, Math.PI]) { const seg = new THREE.CatmullRomCurve3(Array.from({ length: 11 }, (_, i) => new THREE.Vector3(...at(s + lerp(-0.42, 0.52, i / 10) * (s ? -1 : 1))))); steer.color(SEAT).add(new THREE.TubeGeometry(seg, 22, thick + 0.0014, 14)); }
      if (st.wheel === 'sport' || st.wheel === 'flat') steer.color(SWATCH.accent).add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([1.5, 1.54, 1.6, 1.64].map((a) => new THREE.Vector3(...at(a)))), 6, thick + 0.0016, 14));
      const spoke = (x: number, y: number, w: number) => { const l = Math.hypot(x, y), g = box(l, w, 0.008, 0.003).translate(l / 2, 0, 0.012).rotateZ(Math.atan2(y, x)); steer.color(st.wheel === 'classic' ? '#b7bbbf' : '#2b2e31').add(g); };
      if (st.wheel === 'yoke') { steer.color('#121416').add(box(R * 1.7, R * 0.86, 0.022, 0.008).translate(0, 0, 0.008)); for (let i = 0; i < 8; i++) steer.color(['#a3271c', '#c9a21a', '#2c7a4b', '#2a5a9a'][i % 4]!).add(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 14).rotateX(HALF).translate((i % 4 - 1.5) * 0.05, i < 4 ? 0.045 : -0.045, -0.006)); for (const x of [-0.04, 0.04]) steer.color('#1f2225').add(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 18).rotateX(HALF).translate(x, 0, -0.008)); }
      else {
        for (const [x, y, w] of (st.wheel === 'classic' ? [[-R, 0.0, 0.026], [R, 0.0, 0.026], [0, -R, 0.026]] : [[-R, 0.008, 0.036], [R, 0.008, 0.036], [-0.03, -at(HALF)[1] * 0.8, 0.018], [0.03, -at(HALF)[1] * 0.8, 0.018]]) as [number, number, number][]) spoke(x, y, w);
        steer.color('#101113').add(new THREE.SphereGeometry(1, 28, 16).scale(st.wheel === 'classic' ? 0.045 : 0.062, st.wheel === 'classic' ? 0.045 : 0.052, 0.024).translate(0, 0.0, 0.0));
        if (fine) { steer.color('#a9adb2').add(new THREE.TorusGeometry(0.018, 0.0022, 6, 24).translate(0, 0, -0.0225)); if (st.wheel !== 'classic') for (const s of [1, -1]) for (const y of [-0.008, 0.012]) steer.color(y > 0 ? '#24272a' : '#33373b').add(box(0.022, 0.013, 0.006, 0.002).translate(s * 0.095, y + 0.004, 0.005)); }
      }
    }
    // Gloved hands: palm behind the rim, fingers wrapped over it, thumb resting on the spoke.
    if (level === 2) return;
    const y0 = 0.022, x0 = st.wheel === 'yoke' ? R : Math.sqrt(R * R - y0 * y0);
    for (const s of [1, -1]) {
      const g = (h: THREE.BufferGeometry, x: number, y: number, z: number) => steer.add(h.translate(s * x, y, z));
      steer.color('#17181b');
      g(new THREE.SphereGeometry(1, 16, 12).scale(0.025, 0.046, 0.02).rotateZ(s * 0.1), x0 + 0.016, y0, 0.016);
      for (let i = 0; i < 4; i++) { const y = y0 + (1.5 - i) * 0.0205; g(new THREE.TorusGeometry(0.0215, 0.0092, 8, 14, 3.9).rotateX(HALF).rotateY(s > 0 ? 0.6 : Math.PI - 0.6 + 3.9).rotateZ(-s * (1.5 - i) * 0.05), x0, y, 0); }
      g(new THREE.CapsuleGeometry(0.0095, 0.036, 4, 10).rotateZ(s * 0.5), x0 - 0.018, y0 + 0.036, -0.012);
    }
  }

  function person() {
    const { x } = eye, suit = SWATCH.suit, sh = L.shoulder, k = fine ? 18 : 10, hip: P3 = [x, eye.y - 0.68, eye.z - 0.0], knee = (s: number): P3 => [x + s * 0.13, hip[1] + 0.13, eye.z + 0.4], foot = (s: number): P3 => [x + s * 0.09, hip[1] - 0.05, Math.min(f.zC + (f.furnished ? 0.1 : -0.12), eye.z + 0.85)];
    body.color(suit).add(new THREE.CapsuleGeometry(0.152, 0.27, 6, k).scale(1.1, 1, 0.74).rotateX(-0.18).translate(x, eye.y - 0.44, eye.z - 0.06)).add(new THREE.CapsuleGeometry(0.06, 0.26, 6, k).rotateZ(HALF).translate(x, sh.y, sh.z));
    for (const s of [1, -1]) {
      body.color(suit).add(rod([hip[0] + s * 0.09, hip[1], hip[2]], knee(s), 0.073, k)).add(new THREE.SphereGeometry(0.071, k, 10).translate(...knee(s))).add(rod(knee(s), foot(s), 0.055, k));
      body.color('#141517').add(box(0.085, 0.13, 0.24, 0.03).rotateX(0.5).translate(...foot(s)));
      body.color(SWATCH.belt).add(box(0.048, 0.42, 0.012, 0.004).rotateX(-0.12).translate(x + s * 0.085, eye.y - 0.42, eye.z + 0.062));
    }
    const at: P3 = [x, eye.y + 0.012, eye.z - 0.055];
    helmet.color(SWATCH.helmet).add(new THREE.SphereGeometry(0.133, fine ? 30 : 14, 18).scale(0.93, 1, 1.08).translate(...at));
    helmet.color(SWATCH.accent).add(new THREE.SphereGeometry(0.135, 28, 6, 0, Math.PI * 2, 0.3, 0.3).scale(0.93, 1, 1.08).translate(...at));
    helmet.color('#0a0c10').add(new THREE.SphereGeometry(0.1348, 28, 12, 0.35, Math.PI - 0.7, 1.15, 0.62).scale(0.95, 1, 1.1).translate(...at));
    // Sleeves run along -y from the joint, so they can be aimed.
    const sleeve = (s: Shell, r0: number, r1: number, l: number) => { s.color(suit).add(new THREE.LatheGeometry(Array.from({ length: 13 }, (_, i) => { const t = i / 12; return new THREE.Vector2(lerp(r0, r1, t) * (1 + 0.05 * Math.sin(t * 21)) * (i === 0 || i === 12 ? 0.8 : 1), -t * l); }), k)).add(new THREE.SphereGeometry(r0 * 0.97, k, 10)); };
    sleeve(upper, 0.052, 0.043, UPPER); sleeve(fore, 0.043, 0.031, FORE);
    // The glove's cuff closes over the sleeve and runs down into the hand.
    fore.color('#17181b').add(new THREE.CylinderGeometry(0.036, 0.031, 0.055, k).translate(0, -FORE + 0.012, 0)).add(new THREE.SphereGeometry(0.031, k, 10).scale(1, 1.3, 0.8).translate(0, -FORE - 0.016, 0));
    fore.color(SWATCH.accent).add(new THREE.CylinderGeometry(0.0372, 0.0365, 0.009, k).translate(0, -FORE + 0.034, 0));
  }
  return { soft: soft.geometry(), metal: metal.geometry(), screens: screens.geometry(), mirror: mirror.geometry(), steering: steer.geometry(), driver: body.geometry(), helmet: helmet.geometry(), upperArm: upper.geometry(), foreArm: fore.geometry(), layout: L };
}
