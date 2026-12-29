import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '@shared/track/track.ts';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { NO_REFLECT } from '../render/planarReflection.ts';
import { scan } from './assets.ts';
import { instanced, type Placement } from './instancing.ts';
import { box, build, cyl, glow, type Part, type Site } from './kit.ts';

const UP = new THREE.Vector3(0, 1, 0);
/** A straight round bar between two points. */
const rod = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1 = r0, n = 8) => {
  const d = b.clone().sub(a);
  return new THREE.CylinderGeometry(r1, r0, d.length(), n).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};
/** A cross-section carried along the road. Each face keeps its own normals, so edges stay crisp. */
function sweep(track: Track, profile: readonly (readonly [number, number])[], from: number, to: number, step = 4) {
  const n = Math.ceil((to - from) / step), pos: number[] = [], uv: number[] = [], index: number[] = [];
  let run = 0;
  for (let k = 0; k < profile.length - 1; k++) {
    const [a, b] = [profile[k]!, profile[k + 1]!], len = Math.hypot(b[0] - a[0], b[1] - a[1]), base = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const s = from + ((to - from) * i) / n;
      for (const [q, u] of [[a, run], [b, run + len]] as const) { const p = track.at(s, q[0]); pos.push(p.x, p.y + q[1], p.z); uv.push(u / 3, (s - from) / 3); }
      if (i < n) { const v = base + i * 2; index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
    }
    run += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The bridge over the lake, the tunnel under the mountain, and what one passes between them. */
export function openRoad(site: Site) {
  const { track, group, lamps, rand, paint, ground, density } = site, terrain = track.terrain, [b0, b1] = track.bridge!, [t0, t1] = track.tunnel!, hw = track.halfWidth, edge = track.barrier;
  const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; group.add(o); return o; };
  /** Lamps that only show once it is getting dark. */
  const dimmed: [THREE.MeshBasicMaterial, THREE.Color][] = [];
  const nightGlow = (color: string, power: number) => { const m = glow(color, power); dimmed.push([m, m.color.clone()]); return m; };
  const warm = new THREE.Color('#ffc890');

  // --- Bridge: a concrete deck hung from two pylons
  const concrete = patchLit(new THREE.MeshStandardMaterial({ ...scan('concrete'), color: '#d2d0ca', side: THREE.DoubleSide }), { key: 'deck', snow: 0.9, color: 'diffuseColor.rgb *= .8 + .3 * vnoise(vWorld.xz * .25 + vWorld.y * .2);' });
  const W = edge + 2.2, x0 = b0 - 9, x1 = b1 + 9;
  const deck: [number, number][] = [[hw + 0.98, -0.02], [hw + 1, 0.16], [W, 0.16], [W, -1.2], [3, -2.6], [-3, -2.6], [-W, -1.2], [-W, 0.16], [-hw - 1, 0.16], [-hw - 0.98, -0.02]];
  add(sweep(track, deck, x0, x1), concrete);
  for (const s of [1, -1]) add(sweep(track, [[s * (edge + 0.1), 0.1], [s * (edge + 0.14), 0.62], [s * (edge + 0.36), 0.62], [s * (edge + 0.42), 0.1]], x0, x1), concrete);
  const posts: Placement[] = [], strips: Placement[] = [];
  for (let s = x0; s < x1; s += 2) for (const side of [1, -1]) { const p = track.at(s, side * (edge + 0.25)); posts.push({ x: p.x, y: p.y + 0.6, z: p.z, yaw: p.yaw }); if (Math.round(s - x0) % 6 === 0) { const q = track.at(s, side * (edge + 0.09)); strips.push({ x: q.x, y: q.y + 0.42, z: q.z, yaw: q.yaw }); } }
  group.add(instanced(build([{ g: cyl(0.035, 0.035, 0.62, 6), at: [0, 0.3, 0], color: '#c9ced2' }, { g: box(0.07, 0.05, 2.04), at: [0, 0.6, 1], color: '#d5dade' }, { g: box(0.03, 0.03, 2.04), at: [0, 0.32, 1], color: '#aab0b5' }]), paint, posts, { tile: 110 }));
  group.add(instanced(box(0.03, 0.06, 2.2), nightGlow('#ffcf96', 7), strips, { receive: false, tile: 160 }));
  for (let s = x0; s < x1; s += 9) for (const side of [1, -1]) { const p = track.at(s, side * edge); lamps.push({ x: p.x, y: p.y + 1, z: p.z, color: warm, power: 0.9, height: 2.6 }); }
  const tower: THREE.BufferGeometry[] = [], cables: THREE.BufferGeometry[] = [], beacons: Placement[] = [], v = (s: number, lat: number, up: number) => { const p = track.at(s, lat); return new THREE.Vector3(p.x, p.y + up, p.z); };
  for (const s of [b0 + (b1 - b0) * 0.27, b0 + (b1 - b0) * 0.73]) {
    for (const k of [1, -1]) {
      tower.push(rod(v(s, k * 8, -44), v(s, k * (W + 1.5), -1), 2.0, 1.5, 6), rod(v(s, k * (W + 1.5), -1.2), v(s, k * 1.5, 52), 1.5, 0.95, 6));
      for (let i = 1; i <= 7; i++) for (const d of [1, -1]) cables.push(rod(v(s, k * (2.6 - i * 0.14), 32 + i * 2.6), v(s + d * i * 10.4, k * (W - 0.25), 0.1), 0.075, 0.075, 5));
    }
    tower.push(rod(v(s, -W - 1, -3.6), v(s, W + 1, -3.6), 1.1, 1.1, 6), rod(v(s, -3, 40), v(s, 3, 40), 0.7, 0.7, 6), rod(v(s, 0, 49), v(s, 0, 56), 1.5, 0.5, 6));
    const p = v(s, 0, 56.4); beacons.push({ x: p.x, y: p.y, z: p.z, yaw: 0 });
  }
  add(mergeGeometries(tower)!, concrete);
  add(mergeGeometries(cables)!, patchLit(new THREE.MeshStandardMaterial({ color: '#e4e6e6', roughness: 0.45, metalness: 0.3 }), { key: 'cable' }));
  const red = glow('#ff2a1a', 9);
  group.add(instanced(new THREE.SphereGeometry(0.35, 10, 8), red, beacons, { receive: false }));
  for (const s of [b0 - 2, b1 + 2]) { const p = track.at(s), o = add(box(W * 2 + 5, 9, 16), concrete); o.position.set(p.x, p.y - 4.95, p.z); o.rotation.y = p.yaw; }

  // --- Water
  const l = terrain.lake!, water = patchLit(new THREE.MeshStandardMaterial({ color: '#0d2a33', roughness: 0.07, metalness: 0 }), {
    key: 'lake',
    fragmentHead: 'vec2 slope(vec2 p, float t){ float e = .6; float a = fbm2(p * .22 + t * .11) + .5 * fbm2(p * .9 - t * .2), b = fbm2((p + vec2(e, 0.)) * .22 + t * .11) + .5 * fbm2((p + vec2(e, 0.)) * .9 - t * .2), c = fbm2((p + vec2(0., e)) * .22 + t * .11) + .5 * fbm2((p + vec2(0., e)) * .9 - t * .2); return vec2(b - a, c - a) / e; }',
    color: 'float frozen = uSeason.x * smoothstep(.0, .5, .55 + vnoise(vWorld.xz * .06) - .3); diffuseColor.rgb = mix(diffuseColor.rgb * (.7 + .6 * vnoise(vWorld.xz * .02)), mix(vec3(.38, .52, .62), vec3(.82, .87, .93), smoothstep(.35, .65, fbm2(vWorld.xz * .05))), frozen);',
    surface: 'vec2 w = slope(vWorld.xz, uTime) * mix(.42, .06, frozen) * smoothstep(900., 60., distance(cameraPosition, vWorld)); normal = normalize(mat3(viewMatrix) * vec3(-w.x, 1., -w.y)); roughnessFactor = mix(.07 + .1 * smoothstep(100., 700., distance(cameraPosition, vWorld)), .35, frozen);',
  });
  const lake = add(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2).scale(l.long * 1.3, 1, l.wide * 1.35), water, false);
  lake.position.set(l.x, l.level, l.z); lake.rotation.y = Math.atan2(-l.az, l.ax); lake.layers.set(NO_REFLECT);

  // --- Tunnel
  const R = 8.2, H = 3.1, arch: [number, number][] = [[-R, -0.2], [-R, H]];
  for (let i = 1; i < 14; i++) { const a = Math.PI - (i / 14) * Math.PI; arch.push([Math.cos(a) * R, H + Math.sin(a) * 4.4]); }
  arch.push([R, H], [R, -0.2]);
  const lining = patchLit(new THREE.MeshStandardMaterial({ ...scan('concrete'), color: '#c8c6c0', side: THREE.DoubleSide }), {
    key: 'lining', vertexHead: 'varying vec2 vRun;', vertex: 'vRun = uv * 3.;', fragmentHead: 'varying vec2 vRun;',
    color: /* glsl */ `{
      // Pale enamel panels up the walls, bare concrete overhead, joints every few metres.
      float up = min(vRun.x, ${(arch.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - arch[i]![0], p[1] - arch[i]![1]), 0)).toFixed(2)} - vRun.x), panel = step(up, 3.2);
      vec2 f = vec2(fract(vRun.y / 2.4), fract(up / 1.62)); float w = fwidth(vRun.y) / 2.4, joint = (1. - smoothstep(0., .006 + w, min(f.x, 1. - f.x)) * smoothstep(0., .01 + w, min(f.y, 1. - f.y))) * smoothstep(.4, .1, w);
      diffuseColor.rgb = mix(diffuseColor.rgb * .55, vec3(.78, .79, .74) * (.86 + .14 * vnoise(vec2(vRun.y * .2, up))), panel);
      diffuseColor.rgb *= 1. - .6 * joint * panel; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55, .2, .04), step(abs(up - 1.05), .09) * panel);
      diffuseColor.rgb *= mix(.45, 1., smoothstep(.2, 1.3, up));
    }`,
    surface: 'roughnessFactor = mix(roughnessFactor, .28, .6); normal = normalize(mix(normal, nonPerturbedNormal, .6));',
  });
  add(sweep(track, arch, t0 - 1, t1 + 1, 6), lining);
  const tubes: Placement[] = [], guides: Placement[] = [];
  for (let s = t0 + 5; s < t1 - 2; s += 8) {
    for (const lat of [-2.6, 2.6]) { const p = track.at(s, lat); tubes.push({ x: p.x, y: p.y + 7.08, z: p.z, yaw: p.yaw }); }
    for (const lat of [-R + 0.05, R - 0.05]) { const p = track.at(s, lat); guides.push({ x: p.x, y: p.y + 0.55, z: p.z, yaw: p.yaw, color: new THREE.Color(lat > 0 ? '#ffffff' : '#ffb050') }); }
    if (Math.round((s - t0 - 5) / 8) % 2 === 0) { const p = track.at(s); lamps.push({ x: p.x, y: p.y + 7, z: p.z, color: new THREE.Color('#ffd2a0'), power: 11, height: 7 }); }
  }
  group.add(instanced(box(0.34, 0.08, 2.6), glow('#ffdcb4', 13), tubes, { receive: false, tile: 130 }), instanced(box(0.05, 0.1, 0.22), glow('#ffffff', 3), guides, { receive: false, tile: 130 }));
  const face = new THREE.Shape([[-17, -3], [17, -3], [17, 9], [12, 13.5], [-12, 13.5], [-17, 9]].map(([x, y]) => new THREE.Vector2(x, y))), hole = new THREE.Path(arch.map(([x, y]) => new THREE.Vector2(x, y < 0 ? -2.9 : y)));
  face.holes.push(hole);
  const ring = new THREE.Shape([...arch.map(([x, y]) => new THREE.Vector2(x * 1.1, y > H ? H + (y - H) * 1.15 : y)), ...arch.map(([x, y]) => new THREE.Vector2(x, y)).reverse()]);
  const stone = scan('mossrock'), wall = patchLit(new THREE.MeshStandardMaterial({ ...scan('brick'), color: '#a39c90' }), { key: 'portal', snow: 1, uniforms: { tStone: { value: stone.map } }, fragmentHead: 'uniform sampler2D tStone;', color: '{ vec2 q = vec2(vMapUv.x * 1.1 + step(.5, fract(vMapUv.y * .8)) * .5, vMapUv.y * 1.6), f = abs(fract(q) - .5); diffuseColor.rgb = texture2D(tStone, vMapUv * .5).rgb * (.6 + .5 * hash21(floor(q))) * (1. - .55 * smoothstep(.44, .49, max(f.x, f.y))); }' });
  const cut = (shape: THREE.Shape, depth: number) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), uv = g.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 3, uv.getY(i) / 3); return g; };
  for (const [s, d] of [[t0, -1], [t1, 1]] as const) {
    const p = track.at(s), g = new THREE.Group();
    g.position.set(p.x, p.y, p.z); g.rotation.y = p.yaw + (d < 0 ? Math.PI : 0);
    const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); };
    mesh(cut(face, 1.4), wall, 0, 0, -0.4); mesh(cut(ring, 0.5), concrete, 0, 0, 1);
    mesh(box(26, 0.6, 2.4), concrete, 0, 13.6, 0.3);
    for (const k of [1, -1]) { mesh(cut(new THREE.Shape([[0, -3], [13, -3], [13, 0.9], [0, 9]].map(([x, y]) => new THREE.Vector2(x, y))), 7).rotateY(-Math.PI / 2).translate(k > 0 ? 16.8 : -9.8, 0, 0.8), wall); }
    group.add(g);
  }
  const mid = track.at(t0), end = track.at(t1);
  G.uTunnel.value[0]!.set(mid.x, Math.min(mid.y, end.y), mid.z, 14); G.uTunnel.value[1]!.set(end.x, end.y, end.z, 1);

  // --- Guard rails where the open country narrows toward them, and markers along the rest
  const rails: Placement[] = [], marks: Placement[] = [];
  for (const [a, b, skip] of [[b0, b1, 9], [t0, t1, 1]] as const) for (const dir of [-1, 1]) for (let q = skip; q < 90; q += 4) {
    const s = dir < 0 ? a - q : b + q, lim = track.limitAt(s) + 0.3, next = track.limitAt(s + dir * 4) + 0.3;
    if (skip === 1 && q < 14) continue;
    for (const side of [1, -1]) {
      const p = track.at(s, side * lim), e = track.at(s + dir * 4, side * next), g = ground.sample(p.x, p.z), h = ground.sample(e.x, e.z), mx = (p.x + e.x) / 2, mz = (p.z + e.z) / 2, near = lim < edge + 3;
      rails.push({ x: mx, y: near ? (track.at(s).y + track.at(s + dir * 4).y) / 2 : (g.height + h.height) / 2, z: mz, yaw: Math.atan2(e.x - p.x, e.z - p.z), sx: 1, sy: 1, sz: Math.hypot(e.x - p.x, e.z - p.z) + 0.05 });
    }
  }
  group.add(instanced(build([{ g: box(0.08, 0.3, 1), at: [0, 0.62, 0], color: '#a3a8ab' }, { g: box(0.13, 0.08, 1), at: [0, 0.62, 0], color: '#8a8f92' }, { g: box(0.12, 0.8, 0.03), at: [0, 0.35, 0], color: '#5c5f60' }]), patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.42 }), { key: 'rail', snow: 0.9 }), rails, { cast: true, tile: 160 }));
  for (let s = 0; s < track.length; s += 36) if (!(s > b0 - 12 && s < b1 + 12) && !(s > t0 - 12 && s < t1 + 12)) for (const side of [1, -1]) { const p = track.at(s, side * (hw + 1.7)); marks.push({ x: p.x, y: p.y - 0.05, z: p.z, yaw: p.yaw }); }
  const lod = { list: site.lod, to: 420 };
  group.add(instanced(build([{ g: box(0.11, 0.95, 0.05), at: [0, 0.47, 0], color: '#e8e6de' }, { g: box(0.115, 0.2, 0.055), at: [0, 0.78, 0], color: '#16181a' }]), paint, marks, { tile: 160, lod }));
  group.add(instanced(box(0.05, 0.12, 0.062).translate(0, 0.78, 0), nightGlow('#ffb45a', 2.2), marks, { receive: false, tile: 160, lod }));

  // --- Wind turbines on the high ground
  const mills: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < 900 && mills.length < 11; i++) {
    const p = track.at(rand() * track.length, (rand() < 0.5 ? 1 : -1) * (170 + rand() * 230)), g = ground.sample(p.x, p.z);
    if (g.dist < 160 || g.height < track.at(track.locate(p.x, p.z, -1, { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 }).s).y + 12 || mills.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 210)) continue;
    mills.push({ x: p.x, y: g.height - 1, z: p.z });
  }
  const white = '#e9ebea', mast = build([{ g: cyl(0.9, 1.9, 62, 14), at: [0, 31, 0], color: white }, { g: box(2.4, 2.6, 7), at: [0, 62.6, -0.6], color: white }]);
  const blade = new THREE.CylinderGeometry(0.12, 1.0, 29, 8, 1).scale(1, 1, 0.22).translate(0, 15.5, 0), rotorGeo = build([{ g: new THREE.SphereGeometry(1.3, 12, 10), color: white }, ...[0, 1, 2].map((k): Part => ({ g: blade.clone().rotateZ((k * Math.PI * 2) / 3), color: white }))]);
  const rotors = mills.map((m, i) => { const g = new THREE.Group(), tower = new THREE.Mesh(mast, paint), r = new THREE.Mesh(rotorGeo, paint); g.position.set(m.x, m.y, m.z); g.rotation.y = 0.6; r.position.set(0, 62.6, 3.6); r.rotation.z = i * 1.3; g.add(tower, r); group.add(g); return r; });

  // --- Balloons drifting over the valley by day
  const bag = (() => { const p: THREE.Vector2[] = []; for (let i = 0; i <= 18; i++) { const t = i / 18; p.push(new THREE.Vector2(Math.max(0.6, 7.2 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14)) ** 0.75 * (t < 0.35 ? 0.35 + t * 1.86 : 1)), t * 17)); } p.push(new THREE.Vector2(0.01, 17.05)); return new THREE.LatheGeometry(p, 28); })();
  const balloons = ([['#b03a2e', '#ecd9b0'], ['#1f5f7a', '#e8e4da'], ['#d08a1e', '#7a2430'], ['#3d6b4a', '#eadfc0'], ['#5b3a72', '#e6b85a']] as const).map(([a, b], i) => {
    const g = new THREE.Group(), ca = new THREE.Color(a), cb = new THREE.Color(b), geo = bag.clone(), uv = geo.getAttribute('uv'), col = new Float32Array(uv.count * 3);
    for (let k = 0; k < uv.count; k++) (Math.floor(uv.getX(k) * 13.99) % 2 ? ca : cb).toArray(col, k * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const skin = new THREE.Mesh(geo, patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.7 }), { key: 'balloon', uniforms: { uSunC: G.uSunLight }, fragmentHead: 'uniform vec3 uSunC;', emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uSunC * .9;' })), basket = new THREE.Mesh(build([{ g: box(1.7, 1.3, 1.7), at: [0, -4.4, 0], color: '#6b4a2a' }, ...[-0.75, 0.75].flatMap((x) => [-0.75, 0.75].map((z): Part => ({ g: cyl(0.03, 0.03, 4.4, 4), at: [x, -1.8, z], color: '#3a2c1c' })))]), paint);
    g.add(skin, basket); group.add(g);
    const at = track.at((track.length * (i + 0.35)) / 5, 160 * (i % 2 ? 1 : -1));
    return { g, x: at.x, y: at.y + 85 + i * 17, z: at.z, phase: i * 2.1 };
  });

  // --- Birds wheeling over the water and the start meadow
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.16, 0, 0, -0.22, -0.62, 0.04, 0, 0, 0, 0.16, 0.62, 0.04, 0, 0, 0, -0.22, 0, 0, 0.42, 0.07, 0, -0.35, -0.07, 0, -0.35], 3));
  const flock: Placement[] = [], where = [new THREE.Vector3(l.x, l.level + 34, l.z), new THREE.Vector3(track.at(400).x, track.at(400).y + 30, track.at(400).z)];
  for (const c of where) for (let i = 0; i < 26 * density + 6; i++) flock.push({ x: c.x + (rand() - 0.5) * 30, y: c.y + rand() * 14, z: c.z + (rand() - 0.5) * 30, yaw: 0, sx: 1.1 + rand() * 0.5, extra: rand() * 6.28 });
  const birds = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: G.uTime, uSkyLight: G.uSkyLight },
    vertexShader: `attribute float aExtra; uniform float uTime; void main(){ float t = uTime * .16 + aExtra * .35, r = 46. + sin(aExtra * 5.) * 20.; vec3 p = position * length(instanceMatrix[0].xyz); p.y += abs(p.x) * sin(uTime * (7. + aExtra) + aExtra * 9.) * .75 * smoothstep(-.4, .3, sin(uTime * .7 + aExtra * 3.));
      float a = -t; p.xz = vec2(p.x * cos(a) + p.z * sin(a), -p.x * sin(a) + p.z * cos(a)); vec3 c = instanceMatrix[3].xyz + vec3(cos(t) * r, sin(t * 2.3 + aExtra) * 4., sin(t) * r); gl_Position = projectionMatrix * viewMatrix * vec4(c + p, 1.); }`,
    fragmentShader: 'uniform vec3 uSkyLight; void main(){ gl_FragColor = vec4(uSkyLight * .35 + .004, 1.); }',
  });
  const swarm = instanced(wing, birds, flock, { receive: false, tile: 4000 });
  swarm.traverse((o) => { o.frustumCulled = false; o.layers.set(NO_REFLECT); });
  group.add(swarm);

  let clock = 0;
  site.live.push((dt) => {
    clock += dt;
    const dark = G.uLamps.value;
    for (const [m, c] of dimmed) m.color.copy(c).multiplyScalar(dark);
    red.color.set('#ff2a1a').multiplyScalar(Math.sin(clock * 2.2) > 0.2 ? 9 : 0.4);
    rotors.forEach((r, i) => { r.rotation.z += dt * (0.75 + (i % 3) * 0.12); });
    for (const b of balloons) { b.g.visible = dark < 0.85; b.g.position.set(b.x + Math.sin(clock * 0.013 + b.phase) * 120, b.y + Math.sin(clock * 0.05 + b.phase) * 8, b.z + Math.cos(clock * 0.011 + b.phase) * 120); b.g.rotation.y += dt * 0.03; }
  });
}
