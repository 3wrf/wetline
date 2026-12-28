import * as THREE from 'three';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { Shell } from './carSurface.ts';
import type { CarStyle } from './carStyle.ts';

const HALF = Math.PI / 2;
const lathe = (pts: [number, number][], n: number) => new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), n).rotateZ(-HALF);

/** Wheel parts with the axle along x and the outer face towards +x. */
export function wheelGeometry(spec: CarSpec, st: CarStyle, level: 0 | 1 | 2) {
  const fine = level === 0;
  const b = spec.body, r = b.wheelRadius, tw = b.tyreWidth, rr = r * 0.755, n = level === 0 ? 48 : level === 1 ? 24 : 14, tyre = new Shell(), rim = new Shell(), brake = new Shell();

  // Tyre: square shoulders, a bulging wall with a bead ring, and painted compound marks.
  const wall = (s: number): [number, number][] => [[rr - 0.004, s * tw * 0.42], [rr + 0.006, s * tw * 0.475], [rr + 0.02, s * tw * 0.5], [rr + (r - rr) * 0.45, s * tw * 0.525], [rr + (r - rr) * 0.6, s * tw * 0.525], [r * 0.955, s * tw * 0.5], [r * 0.982, s * tw * 0.465], [r * 0.996, s * tw * 0.41]];
  const t = lathe([...wall(-1), [r, -tw * 0.2], [r, 0], [r, tw * 0.2], ...wall(1).reverse()], n), uv = t.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 9);
  tyre.color('#ffffff').add(t);
  if (fine) for (const a0 of [0.35, 0.35 + Math.PI]) {
    const ring = new THREE.RingGeometry(rr + (r - rr) * 0.42, rr + (r - rr) * 0.56, 20, 1, a0, 1.15).rotateY(HALF).translate(tw * 0.5265, 0, 0);
    tyre.color('#ff9').color('#e8c020').add(ring);
  }

  // Barrel and polished outer lip.
  const face = tw * 0.4;
  rim.color('#4a4d50').add(lathe([[rr * 0.95, -tw * 0.42], [rr * 0.9, -tw * 0.1], [rr * 0.9, tw * 0.2], [rr * 0.94, tw * 0.36]], n));
  rim.color(st.rimColor).add(lathe([[rr * 0.94, tw * 0.36], [rr * 0.95, tw * 0.43], [rr * 0.985, tw * 0.468], [rr * 1.01, tw * 0.462], [rr * 1.012, tw * 0.42]], n));

  const outer = rr * 0.955, hub = 0.052, dish = st.spokes === 'rally' ? 0.02 : 0.062;
  const spoke = (pts: [number, number][], turn: number, depth = 0.026) => {
    if (level === 2) { const flat = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)))).rotateY(HALF).translate(face - 0.02, 0, 0); rim.color(st.rimColor).add(flat.rotateX(turn)); return; }
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: fine, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: fine ? 2 : 1, curveSegments: 4 }).rotateY(HALF);
    const p = g.getAttribute('position');
    // Spokes sweep back towards the hub, giving the face its depth.
    for (let i = 0; i < p.count; i++) { const q = Math.min(1, Math.hypot(p.getY(i), p.getZ(i)) / rr); p.setX(i, p.getX(i) + face - depth - 0.008 - dish * (1 - q) ** 1.6); }
    g.computeVertexNormals();
    rim.color(st.rimColor).add(g.rotateX(turn));
  };
  const bar = (w0: number, w1: number, x0 = 0, x1 = 0): [number, number][] => [[x0 - w0 / 2, hub], [x0 + w0 / 2, hub], [x0 + (x1 - x0) * 0.5 + (w0 + w1) / 4.6, (hub + outer) / 2], [x1 + w1 / 2, outer], [x1 - w1 / 2, outer], [x0 + (x1 - x0) * 0.5 - (w0 + w1) / 4.6, (hub + outer) / 2]];
  const around = (k: number, f: (a: number) => void) => { for (let i = 0; i < k; i++) f((i / k) * Math.PI * 2); };
  if (st.spokes === 'twin') around(5, (a) => { spoke(bar(0.024, 0.02, 0.022, 0.05), a); spoke(bar(0.024, 0.02, -0.022, -0.05), a); });
  else if (st.spokes === 'five') around(5, (a) => spoke(bar(0.062, 0.05), a, 0.03));
  else if (st.spokes === 'y') around(6, (a) => { spoke([[-0.017, hub], [0.017, hub], [0.014, rr * 0.5], [-0.014, rr * 0.5]], a); spoke([[-0.004, rr * 0.42], [0.013, rr * 0.45], [0.072, outer], [0.052, outer]], a, 0.02); spoke([[0.004, rr * 0.42], [-0.052, outer], [-0.072, outer], [-0.013, rr * 0.45]], a, 0.02); });
  else if (st.spokes === 'mesh') around(10, (a) => { spoke(bar(0.014, 0.012, 0.01, 0.055), a, 0.018); spoke(bar(0.014, 0.012, -0.01, -0.055), a, 0.018); });
  else if (st.spokes === 'turbine') around(12, (a) => spoke(bar(0.022, 0.034, -0.012, 0.045), a, 0.016));
  else around(8, (a) => spoke(bar(0.04, 0.046), a, 0.02));

  const hubX = face - dish - 0.018;
  rim.color(st.rimColor).add(new THREE.CylinderGeometry(0.06, 0.074, 0.05, n / 2).rotateZ(-HALF).translate(hubX - 0.012, 0, 0));
  rim.color('#141517').add(new THREE.CylinderGeometry(0.03, 0.033, 0.018, 20).rotateZ(-HALF).translate(hubX + 0.022, 0, 0));
  if (fine) around(5, (a) => rim.color('#b9bcc0').add(new THREE.CylinderGeometry(0.0085, 0.0095, 0.02, 6).rotateZ(-HALF).translate(hubX + 0.018, 0.047, 0).rotateX(a + 0.6)));

  // Vented, cross-drilled disc on its hat. It turns with the wheel; the caliper does not.
  const dr = rr * 0.83, dx = tw * 0.06;
  rim.color('#8b8d90').add(lathe([[dr * 0.56, dx + 0.016], [dr, dx + 0.016], [dr, dx - 0.016], [dr * 0.56, dx - 0.016]], n));
  rim.color('#2a2c2e').add(new THREE.CylinderGeometry(dr * 0.56, dr * 0.56, 0.05, n / 2).rotateZ(-HALF).translate(dx + 0.002, 0, 0));
  if (fine) around(14, (a) => { for (let k = 0; k < 4; k++) rim.color('#0c0d0e').add(new THREE.CircleGeometry(0.0058, 6).rotateY(HALF).translate(dx + 0.0168, 0, 0).translate(0, dr * (0.63 + k * 0.095), 0).rotateX(a + k * 0.1)); });

  const arc = new THREE.Shape(), a0 = -0.52, a1 = 0.52, ro = dr * 1.05, ri = dr * 0.63;
  arc.absarc(0, 0, ro, a0, a1, false); arc.absarc(0, 0, ri, a1, a0, true);
  brake.color(st.caliper).add(new THREE.ExtrudeGeometry(arc, { depth: 0.062, bevelEnabled: true, bevelSize: 0.007, bevelThickness: 0.007, bevelSegments: 2, curveSegments: 10 }).rotateY(HALF).translate(dx - 0.026, 0, 0).rotateX(0.35));
  for (const k of [-0.3, 0, 0.3]) brake.color('#d9dadb').add(new THREE.CylinderGeometry(0.013, 0.013, 0.012, 10).rotateZ(-HALF).translate(dx + 0.05, 0, 0).translate(0, 0, -(ro + ri) / 2).rotateX(-k + 0.35));
  return { tyre: tyre.geometry(), rim: rim.geometry(), caliper: brake.geometry() };
}
