/**
 * Converts "Car Concept" (CC BY 4.0, see CREDITS.md) into the game's own car format: parts by material,
 * colours the garage can change, no logos, three levels of detail, and a coarse map of the bodywork
 * so spoilers, skirts and numbers can be fitted to it.
 *   node scripts/buildCar.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';

const glb = readFileSync('assets-src/cars/CarConcept.glb'), size = glb.readUInt32LE(12), doc = JSON.parse(glb.toString('utf8', 20, 20 + size)), bin = glb.subarray(28 + size);
const SHIFT = [0, -0.019, -0.065], SWATCH = { seat: 0, belt: 1, dash: 2, cage: 3 };
const read = (i) => {
  const a = doc.accessors[i], v = doc.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], T = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
  const step = v.byteStride ?? n * T.BYTES_PER_ELEMENT, out = new Float64Array(a.count * n), at = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), d = new DataView(bin.buffer);
  const get = { 5121: (o) => d.getUint8(o), 5123: (o) => d.getUint16(o, true), 5125: (o) => d.getUint32(o, true), 5126: (o) => d.getFloat32(o, true) }[a.componentType];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = get(at + k * step + c * T.BYTES_PER_ELEMENT);
  return out;
};
const grey = (v) => [v, v, v], swatch = (i) => [1, (i + 0.5) / 16, 0], BODY = [1, 1, 1], SECOND = [1, 1, 0], ROOF = [0, 1, 0], HOOD = [1, 0, 0], MIRROR = [0, 0, 1];
/** Which part of our car a piece belongs to, and its colour. Null drops it. */
function role(node, mat) {
  if (/Emblem|License|^Wheel|Axles|Floormats/.test(node)) return null;
  if (/^Paint 1/.test(mat)) return ['paint', /Mirror/.test(node) ? MIRROR : /^BodyHood/.test(node) ? HOOD : BODY];
  if (/^Paint 2/.test(mat)) return ['paint', /RoofPanel/.test(node) ? ROOF : SECOND];
  if (mat === 'Glass') return ['glass', BODY];
  if (mat === 'Mirror') return ['metal', grey(0.55)];
  if (mat === 'Hardware') return ['metal', grey(0.35)];
  if (mat === 'Headlight') return ['head', BODY];
  if (mat === 'Brakelight') return ['tail', BODY];
  if (mat === 'Signallight') return ['trim', [0.5, 0.12, 0.01]];
  if (/^Interior 3/.test(mat)) return ['trim', swatch(SWATCH.seat)];
  if (/Seats/.test(node) && mat === 'Interior 2') return ['trim', swatch(SWATCH.belt)];
  if (/^(Interior 1|Interior 2|Panel Sides|Dashboard)/.test(mat)) return ['trim', swatch(SWATCH.dash)];
  if (/Cage|Pillar/.test(node)) return ['trim', swatch(SWATCH.cage)];
  if (mat === 'Mechanical') return ['trim', grey(0.03)];
  return ['trim', grey(0.008)];
}
const parts = {}, rimParts = [], seat = { pos: [], nor: [], col: [], idx: [] }, steering = { pos: [], nor: [], col: [], idx: [] };
/** The steering wheel turns, so it is stored about its own hub, straightened and facing +z. */
const HUB = new THREE.Vector3(0, 0.5513 + SHIFT[1], 1.1625 + SHIFT[2]), FACE = new THREE.Matrix4().makeRotationX(-0.3783).multiply(new THREE.Matrix4().makeTranslation(-HUB.x, -HUB.y, -HUB.z));
const matrixOf = (n) => (n.matrix ? new THREE.Matrix4().fromArray(n.matrix) : new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation ?? [0, 0, 0])), new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new THREE.Vector3(...(n.scale ?? [1, 1, 1]))));
const push = (to, prim, m, color) => {
  const p = read(prim.attributes.POSITION), n = read(prim.attributes.NORMAL), idx = read(prim.indices), nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), base = to.pos.length / 3;
  for (let i = 0; i < p.length; i += 3) { v.fromArray(p, i).applyMatrix4(m); to.pos.push(...v.toArray()); v.fromArray(n, i).applyMatrix3(nm).normalize(); to.nor.push(...v.toArray()); to.col.push(...color); }
  const flip = m.determinant() < 0;
  for (let i = 0; i < idx.length; i += 3) to.idx.push(base + idx[i], base + idx[i + (flip ? 2 : 1)], base + idx[i + (flip ? 1 : 2)]);
};
const empty = () => ({ pos: [], nor: [], col: [], idx: [] });
(function walk(i, parent) {
  const n = doc.nodes[i], m = parent.clone().multiply(matrixOf(n));
  if (n.mesh !== undefined) for (const prim of doc.meshes[n.mesh].primitives) {
    const mat = doc.materials[prim.material]?.name ?? '', name = n.name ?? '';
    // One rear wheel's rim is kept as a design any car can wear.
    if (name === 'WheelRearLRim') rimParts.push([prim, matrixOf(n), mat]);
    const r = role(name, mat);
    if (/^InteriorSteeringWheel/.test(name)) { push(steering, prim, FACE.clone().multiply(m), r[1]); continue; }
    if (r) push((parts[r[0]] ??= empty()), prim, m, r[1]);
    // One seat, on its own, furnishes the other cars. The front one sits on the centreline.
    if (/^InteriorSeats/.test(name)) { const g = empty(); push(g, prim, m, r[1]); for (let k = 0; k < g.idx.length; k += 3) { const t = g.idx.slice(k, k + 3); if (t.every((v) => g.pos[v * 3 + 2] > 0 && Math.abs(g.pos[v * 3]) < 0.33)) for (const v of t) { seat.idx.push(seat.pos.length / 3); seat.pos.push(g.pos[v * 3], g.pos[v * 3 + 1] - 0.08, g.pos[v * 3 + 2] - 0.15); seat.nor.push(...g.nor.slice(v * 3, v * 3 + 3)); seat.col.push(...g.col.slice(v * 3, v * 3 + 3)); } } }
  }
  for (const c of n.children ?? []) walk(c, m);
})(doc.scenes[0].nodes[0], new THREE.Matrix4().makeTranslation(...SHIFT));
const rim = empty();
for (const [prim, m, mat] of rimParts) push(rim, prim, m, swatch(mat === 'Rim1' ? 4 : 5));
{ let r = 0; for (let i = 0; i < rim.pos.length; i += 3) r = Math.max(r, Math.hypot(rim.pos[i + 1], rim.pos[i + 2])); for (let i = 0; i < rim.pos.length; i++) rim.pos[i] /= r; const xs = rim.pos.filter((_, i) => i % 3 === 0); console.log('rim radius', r.toFixed(3), 'x', Math.min(...xs).toFixed(2), Math.max(...xs).toFixed(2), rim.idx.length / 3); }

/** Merge vertices that share a cell, facing and colour. Drops whatever collapses. */
function simplify(g, cell) {
  const map = new Map(), out = empty(), to = new Int32Array(g.pos.length / 3), sum = [];
  for (let i = 0; i < to.length; i++) {
    const p = g.pos.slice(i * 3, i * 3 + 3), n = g.nor.slice(i * 3, i * 3 + 3), c = g.col.slice(i * 3, i * 3 + 3), a = n.map(Math.abs), axis = a.indexOf(Math.max(...a));
    const key = [...p.map((x) => Math.round(x / cell)), axis * 2 + (n[axis] < 0 ? 1 : 0), ...c.map((x) => x.toFixed(2))].join();
    let k = map.get(key);
    if (k === undefined) { map.set(key, (k = sum.length)); sum.push([0, 0, 0, 0, 0, 0, 0, c]); }
    const s = sum[k]; for (let j = 0; j < 3; j++) { s[j] += p[j]; s[j + 3] += n[j]; } s[6]++;
    to[i] = k;
  }
  for (const s of sum) { out.pos.push(s[0] / s[6], s[1] / s[6], s[2] / s[6]); const l = Math.hypot(s[3], s[4], s[5]) || 1; out.nor.push(s[3] / l, s[4] / l, s[5] / l); out.col.push(...s[7]); }
  const seen = new Set();
  for (let i = 0; i < g.idx.length; i += 3) { const t = [to[g.idx[i]], to[g.idx[i + 1]], to[g.idx[i + 2]]]; if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue; const k = [...t].sort((a, b) => a - b).join(); if (seen.has(k)) continue; seen.add(k); out.idx.push(...t); }
  return out;
}
const levels = [Object.fromEntries(Object.entries(parts).map(([k, g]) => [k, simplify(g, k === 'trim' ? 0.006 : 0.0008)])), Object.fromEntries(Object.entries(parts).map(([k, g]) => [k, simplify(g, k === 'trim' ? 0.035 : 0.02)])), Object.fromEntries(Object.entries(parts).map(([k, g]) => [k, simplify(g, k === 'trim' ? 0.14 : 0.07)]))];

// --- Where the bodywork is, seen from the side, the ends and above
const solid = ['paint', 'trim', 'glass'].map((k) => parts[k]), GRID = { side: [220, 72], front: [72, 72], rear: [72, 72], top: [72, 220] }, Z = [-2.02, 2.36], Y = [0.05, 1.15], X = [0, 1.12];
const map = (w, h, a, b, ra, rb, depth, start, better) => {
  const g = new Float32Array(w * h).fill(NaN), p = [0, 1, 2].map(() => new THREE.Vector3());
  for (const s of solid) for (let i = 0; i < s.idx.length; i += 3) {
    p.forEach((v, k) => v.fromArray(s.pos, s.idx[i + k] * 3));
    const A = p.map((v) => (v[a] - ra[0]) / (ra[1] - ra[0]) * (w - 1)), B = p.map((v) => (v[b] - rb[0]) / (rb[1] - rb[0]) * (h - 1)), D = p.map((v) => v[depth]);
    const den = (B[1] - B[2]) * (A[0] - A[2]) + (A[2] - A[1]) * (B[0] - B[2]);
    if (Math.abs(den) < 1e-9) continue;
    for (let y = Math.max(0, Math.ceil(Math.min(...B) - 0.02)); y <= Math.min(h - 1, Math.max(...B) + 0.02); y++) for (let x = Math.max(0, Math.ceil(Math.min(...A) - 0.02)); x <= Math.min(w - 1, Math.max(...A) + 0.02); x++) {
      const u = ((B[1] - B[2]) * (x - A[2]) + (A[2] - A[1]) * (y - B[2])) / den, v = ((B[2] - B[0]) * (x - A[2]) + (A[0] - A[2]) * (y - B[2])) / den;
      if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
      const d = u * D[0] + v * D[1] + (1 - u - v) * D[2], o = y * w + x;
      if (Number.isNaN(g[o]) || better(d, g[o])) g[o] = d;
    }
  }
  // Holes such as wheel arches take the nearest value along the row.
  for (let y = 0; y < h; y++) { const row = []; for (let x = 0; x < w; x++) if (!Number.isNaN(g[y * w + x])) row.push(x); for (let x = 0; x < w; x++) if (Number.isNaN(g[y * w + x])) g[y * w + x] = row.length ? g[y * w + row.reduce((m, r) => (Math.abs(r - x) < Math.abs(m - x) ? r : m))] : start; }
  return Int16Array.from(g, (x) => Math.round(x * 10000));
};
const surface = {
  X, Y, Z, grid: GRID,
  side: map(...GRID.side, 'z', 'y', Z, Y, 'x', 1, (d, o) => d > o),
  front: map(...GRID.front, 'x', 'y', X, Y, 'z', 1.6, (d, o) => d > o),
  rear: map(...GRID.rear, 'x', 'y', X, Y, 'z', -1.6, (d, o) => d < o),
  top: map(...GRID.top, 'x', 'z', X, Z, 'y', 0.6, (d, o) => d > o),
};

// --- Pack: positions to a tenth of a millimetre, facings and colours in bytes
const chunks = [], { side, front, rear: tail, top, ...frame } = surface, meta = { levels: [], surface: frame };
let at = 0;
const put = (a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength), pad = (4 - (b.length % 4)) % 4, o = at; chunks.push(b, Buffer.alloc(pad)); at += b.length + pad; return o; };
const store = (g) => {
  const n = g.pos.length / 3;
  return { n, i: g.idx.length, pos: put(Int16Array.from(g.pos, (x) => Math.round(x * 10000))), nor: put(Int8Array.from(g.nor, (x) => Math.round(x * 127))), col: put(Uint8Array.from(g.col, (x) => Math.round(Math.sqrt(x) * 255))), idx: put(Uint32Array.from(g.idx)) };
};
Object.assign(meta.surface, { side: put(side), front: put(front), rear: put(tail), top: put(top) });
for (const l of levels) { meta.levels.push(Object.fromEntries(Object.entries(l).map(([k, g]) => [k, store(g)]))); console.log(Object.entries(l).map(([k, g]) => `${k} ${g.idx.length / 3}`).join(', ')); }
meta.rims = [simplify(rim, 0.004), simplify(rim, 0.05), simplify(rim, 0.14)].map(store);
for (let i = 0, a = 0.2618; i < steering.pos.length; i += 3) for (const l of [steering.pos, steering.nor]) { const [x, y] = [l[i], l[i + 1]]; l[i] = x * Math.cos(a) - y * Math.sin(a); l[i + 1] = x * Math.sin(a) + y * Math.cos(a); }
const box = (g) => [0, 1, 2].map((k) => { let a = 9, b = -9; for (let i = k; i < g.pos.length; i += 3) { a = Math.min(a, g.pos[i]); b = Math.max(b, g.pos[i]); } return `${a.toFixed(3)}..${b.toFixed(3)}`; }).join('  ');
console.log('seat', box(seat), '| steering', box(steering));
meta.seat = [simplify(seat, 0.003), simplify(seat, 0.03)].map(store); meta.steering = store(simplify(steering, 0.0008)); meta.hub = HUB.toArray();
console.log('seat', meta.seat.map((r) => r.i / 3).join(' '), 'steering', meta.steering.i / 3, 'rims', meta.rims.map((r) => r.i / 3).join(' '));
mkdirSync('client/public/cars', { recursive: true });
writeFileSync('client/public/cars/meridian.bin', Buffer.concat(chunks));
writeFileSync('client/public/cars/meridian.json', JSON.stringify(meta));
console.log((at / 1e6).toFixed(2), 'MB');
// Printed for the fitting code: how deep the flank is, column by column.
for (const y of [4, 14, 24, 34, 44, 54, 62]) console.log('y', (Y[0] + (y / 71) * (Y[1] - Y[0])).toFixed(2), 'side', Array.from({ length: 23 }, (_, i) => (side[y * 220 + i * 9.9 | 0] / 1e4).toFixed(2)).join(' '), '| nose', (front[y * 72] / 1e4).toFixed(2), (front[y * 72 + 50] / 1e4).toFixed(2), 'tail', (tail[y * 72] / 1e4).toFixed(2), (tail[y * 72 + 50] / 1e4).toFixed(2));
console.log('z', Array.from({ length: 23 }, (_, i) => (Z[0] + (i * 9.9 / 219) * (Z[1] - Z[0])).toFixed(2)).join(' '));
console.log('roofline', Array.from({ length: 23 }, (_, i) => (top[(i * 9.9 | 0) * 72] / 1e4).toFixed(2)).join(' '));
