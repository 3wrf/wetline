import * as THREE from 'three';
import { START_S } from '@shared/track/track.ts';
import { patchLit } from '../render/patch.ts';
import { instanced, type Placement } from './instancing.ts';
import { box, build, cyl, glow, type Part, type Site } from './kit.ts';
import * as tex from './textures.ts';

/** A place on the ground beside the road, clear of every other part of the circuit. */
function clearing(site: Site, s: number, side: number, away: number, along: number, deep: number, steep = 1.6, joined = false): Placement | null {
  const { ground, track } = site, p = track.at(s, side * (track.barrier + away)), yaw = p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2), c = Math.cos(yaw), n = Math.sin(yaw);
  let low = Infinity, high = -Infinity;
  // Local +z looks at the road; the footprint runs back from it.
  for (const x of [-along / 2, 0, along / 2]) for (const z of [0, -deep / 2, -deep]) {
    const g = ground.sample(p.x + x * c + z * n, p.z - x * n + z * c);
    if (g.dist < track.barrier + Math.min(1.6, away * 0.6)) return null;
    low = Math.min(low, g.height); high = Math.max(high, g.height);
  }
  const mid = { x: p.x - (deep / 2) * n, z: p.z - (deep / 2) * c }, r = Math.max(along, deep) / 2;
  if (high - low > steep || (!joined && site.taken.some((t) => Math.hypot(t.x - mid.x, t.z - mid.z) < t.r + r * 0.9))) return null;
  if (r > 2) site.taken.push({ ...mid, r: r + 1 });
  return { x: p.x, y: low, z: p.z, yaw };
}
/** World position of a point given in the frame of something placed. */
const from = (p: Placement, x: number, y: number, z: number) => ({ x: p.x + x * Math.cos(p.yaw) + z * Math.sin(p.yaw), y: p.y + y, z: p.z - x * Math.sin(p.yaw) + z * Math.cos(p.yaw) });

/** Banner rows as geometry, so the shared atlas dresses any flat panel. */
const banner = (w: number, h: number, row: number) => {
  const g = new THREE.PlaneGeometry(w, h), uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / tex.BANNERS);
  return g;
};

/** What a race weekend brings with it: pit garages, arches over the road, corner stands, team trucks, tents and flags. */
export function venue(site: Site, seat: (p: Placement, rows: number, width: number) => void) {
  const { track, def, group, rand, paint, lamps, outside, lit, startZone, place } = site, country = def.urban === 0, printed = patchLit(new THREE.MeshStandardMaterial({ map: tex.bannerAtlas(), roughness: 0.55, side: THREE.DoubleSide }), { key: 'print', snow: 0.4 });
  const bright = new THREE.MeshBasicMaterial({ map: tex.bannerAtlas(), color: new THREE.Color().setScalar(lit ? 1.5 : 0.75), side: THREE.DoubleSide });

  // Pit garages opposite the grandstands, lights on and doors up.
  const bays: Placement[] = [], tight = def.urban > 0.8;
  if (!tight) for (let i = 0; i < 9; i++) { const p = clearing(site, START_S + 42 - i * 10.02, -outside, 6.5, 10, 9, 2.2, true); if (p) bays.push(p); }
  if (bays.length > 3) {
    const y = Math.max(...bays.map((b) => track.at(track.locate(b.x, b.z, -1, { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 }).s, 0).y));
    for (const b of bays) b.y = y;
    const shell: Part[] = [
      { g: box(10.04, 3, 9), at: [0, -1.5, -4.5], color: '#4c4f51' }, { g: box(0.3, 3.7, 9), at: [-4.87, 1.85, -4.5], color: '#c9c8c3' }, { g: box(10.04, 3.7, 0.3), at: [0, 1.85, -8.85], color: '#8d8f90' },
      { g: box(10.04, 0.35, 9.4), at: [0, 3.85, -4.4], color: '#d6d5d0' }, { g: box(10.04, 0.3, 11), at: [0, 7.3, -3.8], color: '#24282b' }, { g: box(10.04, 3.2, 0.3), at: [0, 5.6, -8.8], color: '#8d8f90' },
      { g: box(0.14, 3.3, 0.2), at: [-4.9, 5.6, -1.1], color: '#24282b' }, { g: box(0.14, 3.3, 0.2), at: [0, 5.6, -1.1], color: '#24282b' }, { g: box(10.04, 0.06, 0.06), at: [0, 5.05, 0.2], color: '#a6abae' }, { g: box(10.04, 0.06, 0.06), at: [0, 4.6, 0.2], color: '#a6abae' },
      // Inside a garage: benches, tyre stacks and tool chests.
      { g: box(3.4, 0.9, 0.7), at: [2.4, 0.45, -8.2], color: '#7a1f1c' }, { g: box(1.4, 1.3, 0.6), at: [-1.4, 0.65, -8.2], color: '#2b2f33' },
      ...[0.16, 0.48, 0.8, 1.12].flatMap((h) => [-4.1, 4.2].map((x): Part => ({ g: cyl(0.36, 0.36, 0.29, 14), at: [x, h, -2.4], color: '#141516' }))),
    ];
    group.add(instanced(build(shell), paint, bays, { cast: true }));
    group.add(instanced(build([{ g: box(8.8, 0.05, 0.14), at: [0, 3.62, -2.2] }, { g: box(8.8, 0.05, 0.14), at: [0, 3.62, -5.8] }]), glow('#fff4e0', 6), bays, { receive: false }));
    group.add(instanced(box(9.9, 3.1, 0.05).translate(0, 5.6, -1.2), new THREE.MeshPhysicalMaterial({ color: '#26323a', roughness: 0.06, metalness: 0.6, emissive: '#ffcf94', emissiveIntensity: lit ? 0.22 : 0.05 }), bays));
    for (let r = 0; r < 3; r++) group.add(instanced(banner(9.6, 0.95, [7, 0, 4][r]!).translate(0, 4.42, 0.34), printed, bays.filter((_, i) => i % 3 === r)));
    for (const b of bays) { const q = from(b, 0, 3.4, -2); lamps.push({ ...q, color: new THREE.Color('#fff0d8'), power: 1.5, height: 3.4 }); }
  }

  // Arches across the road, each a few corners from the next.
  const w = track.barrier + 1.1, arch: Part[] = [];
  for (const x of [-w, w]) for (const [dx, dz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]] as const) arch.push({ g: cyl(0.06, 0.06, 7.4, 6), at: [x + dx, 3.5, dz], color: '#8f969a' });
  for (const x of [-w, w]) for (let y = 0.4; y < 6.6; y += 0.85) arch.push({ g: box(1.0, 0.05, 0.05).rotateZ(y % 1.7 < 0.85 ? 0.7 : -0.7), at: [x, y, 0.35], color: '#8f969a' }, { g: box(1.0, 0.05, 0.05).rotateZ(y % 1.7 < 0.85 ? -0.7 : 0.7), at: [x, y, -0.35], color: '#8f969a' });
  for (const y of [5.6, 7.1]) for (const z of [-0.35, 0.35]) arch.push({ g: box(w * 2 + 0.8, 0.1, 0.1), at: [0, y, z], color: '#8f969a' });
  const arches: Placement[] = [];
  for (const f of [0.24, 0.5, 0.74]) {
    // The straightest metre nearby, so nobody meets a leg at the exit of a corner.
    let best = 0, flat = Infinity;
    for (let d = -90; d <= 90; d += 6) { const s = (track.length * f + d + track.length) % track.length, k = Math.abs(track.curvature[Math.floor(s / track.step) % track.count]!); if (k < flat && !startZone(s)) { flat = k; best = s; } }
    if (flat < 0.006) arches.push(place(best, 0));
  }
  if (!def.haunted) {
    group.add(instanced(build(arch), paint, arches, { cast: true }));
    arches.forEach((a, i) => { for (const face of [1, -1]) group.add(instanced(banner(Math.min(w * 1.7, 14), 1.35, [3, 5, 1][i]!).rotateY(face > 0 ? 0 : Math.PI).translate(0, 6.35, face * 0.44), bright, [a], { receive: false })); });
  }
  if (def.haunted) return;

  // Small stands on the outside of the tightest corners.
  const corners: { s: number; k: number }[] = [], stands: Placement[] = [];
  for (let i = 0; i < track.count; i++) corners.push({ s: i * track.step, k: track.curvature[i]! });
  corners.sort((a, b) => Math.abs(b.k) - Math.abs(a.k));
  const used: number[] = [];
  const free = (s: number, gap: number) => !startZone(s) && used.every((u) => Math.min(Math.abs(u - s), track.length - Math.abs(u - s)) > gap);
  for (const c of corners) {
    if (tight || stands.length >= 4 || Math.abs(c.k) < 0.009) break;
    const s = (c.s + 14) % track.length;
    if (!free(s, 190)) continue;
    const p = clearing(site, s, -Math.sign(c.k), country ? 5 : 3.4, 18, 7, 3);
    if (!p) continue;
    p.y = Math.max(p.y, track.at(s, 0).y - 0.4); used.push(s); stands.push(p); seat(p, 6, 18);
  }
  const bench: Part[] = [];
  for (let r = 0; r < 6; r++) bench.push({ g: box(18, 0.12, 0.9), at: [0, 0.5 + r * 0.46, -r * 0.92], color: '#74797c' }, { g: box(18, 0.08, 0.36), at: [0, 0.82 + r * 0.46, -r * 0.92 - 0.2], color: r % 2 ? '#8c2f22' : '#a33a2b' });
  for (let x = -9; x <= 9; x += 3) bench.push({ g: box(0.09, 5.4, 0.09).rotateX(-1.1), at: [x, 1.1, -2.4], color: '#596064' }, { g: box(0.09, 5.4, 0.09), at: [x, 0.2, -4.8], color: '#596064' }, { g: box(0.09, 3.2, 0.09), at: [x, -1.1, 0.3], color: '#596064' });
  bench.push({ g: box(18, 0.07, 0.07), at: [0, 1.5, 0.44], color: '#c9ccce' }, { g: box(18, 0.07, 0.07), at: [0, 4.3, -5.1], color: '#c9ccce' });
  group.add(instanced(build(bench), paint, stands, { cast: true }));

  // Team trucks and hospitality tents gather where there is room behind the fence.
  const trucks: Placement[] = [], tents: Placement[] = [], flags: Placement[] = [];
  const colors = ['#d8d6cf', '#1d3350', '#8c2320', '#2d3a34', '#c79a1f'].map((c) => new THREE.Color(c));
  if (!tight) for (let s = 40; s < track.length; s += 26) {
    if (rand() > (country ? 0.42 : 0.6) || !free(s, 26)) continue;
    const side = rand() < 0.5 ? 1 : -1, p = clearing(site, s, side, 9 + rand() * 6, 14, 9, 1.5);
    if (!p) continue;
    p.color = colors[Math.floor(rand() * colors.length)]!;
    if (rand() < 0.4) trucks.push({ ...p, extra: Math.floor(rand() * 7) }); else { tents.push(p); if (lit) lamps.push({ ...from(p, 0, 2.6, -2), color: new THREE.Color('#ffd9a0'), power: 1.2, height: 2.6 }); }
  }
  // Feather flags along the straights.
  for (let s = 0; s < track.length; s += 13) {
    const k = Math.abs(track.curvature[Math.floor(s / track.step) % track.count]!), run = Math.floor(s / 156) % 2 === 0;
    if (k > 0.004 || !run) continue;
    for (const side of [1, -1]) { const p = clearing(site, s, side, 1.7, 0.5, 0.5, 2); if (p) flags.push({ ...p, y: p.y - 0.1, extra: rand() * 20, color: colors[Math.floor(s / 156) % colors.length]! }); }
  }
  const tint = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide }), { key: 'tint', snow: 0.95 });
  group.add(instanced(build([
    { g: box(2.5, 0.5, 2.5), at: [6.6, 0.75, -2], color: '#1c1e20' }, ...[-5, -3.7, 3.4, 6.9].flatMap((x) => [-0.95, -3.05].map((z): Part => ({ g: cyl(0.5, 0.5, 0.32, 14).rotateX(Math.PI / 2), at: [x, 0.5, z], color: '#111213' }))),
    { g: box(11, 0.25, 2.3), at: [-0.6, 1.0, -2], color: '#2a2d30' }, { g: box(0.1, 0.9, 2.1), at: [7.86, 2.3, -2], color: '#0e1316' }, { g: box(1.1, 0.7, 2.44), at: [7.0, 2.3, -2], color: '#0e1316' },
  ]), paint, trucks, { cast: true }));
  group.add(instanced(build([{ g: box(11.4, 2.75, 2.5), at: [-0.7, 2.5, -2], color: '#fff' }, { g: box(2.2, 2.3, 2.42), at: [6.65, 2.1, -2], color: '#fff' }]), tint, trucks, { cast: true }));
  for (let row = 0; row < 7; row++) { const t = trucks.filter((q) => q.extra === row).map(({ extra: _, color: __, ...q }) => q); if (t.length) group.add(instanced(banner(8.6, 1.07, row).translate(-0.7, 2.6, -0.73), printed, t)); }
  const roof = new THREE.ConeGeometry(3.7, 1.5, 4, 1).rotateY(Math.PI / 4);
  group.add(instanced(build([-2.6, 2.6].flatMap((x): Part[] => [{ g: roof.clone(), at: [x, 3.25, -2.8], color: '#fff' }, { g: box(5.2, 0.4, 0.04), at: [x, 2.4, -0.2], color: '#fff' }, { g: box(5.2, 2.5, 0.04), at: [x, 1.3, -5.4], color: '#fff' }])), tint, tents, { cast: true }));
  group.add(instanced(build([...[-5.2, 0, 5.2].flatMap((x) => [-0.2, -5.4].map((z): Part => ({ g: cyl(0.05, 0.05, 2.6, 6), at: [x, 1.3, z], color: '#d9dadb' }))), { g: box(3, 0.95, 0.7), at: [-2.4, 0.48, -1.4], color: '#d8d4ca' }, { g: box(1.6, 0.8, 0.9), at: [2.6, 0.4, -2.6], color: '#4b4f52' }]), paint, tents));
  if (lit) group.add(instanced(build([{ g: box(9.6, 0.05, 0.05), at: [0, 2.52, -0.3] }]), glow('#ffe2b0', 5), tents, { receive: false }));

  const cloth = new THREE.PlaneGeometry(0.72, 2.9, 5, 8), q = cloth.getAttribute('position');
  // A feather: straight at the pole, swept in towards the bottom and round at the top.
  for (let i = 0; i < q.count; i++) { const u = q.getX(i) / 0.72 + 0.5, v = q.getY(i) / 2.9 + 0.5; q.setXYZ(i, u * 0.72 * Math.min(1, 0.35 + v * 1.1) * Math.sqrt(1 - Math.max(0, v - 0.78) ** 2 * 18), 1 + v * 2.9, 0); }
  cloth.computeVertexNormals();
  group.add(instanced(cloth, patchLit(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), {
    key: 'feather', vertexHead: 'attribute float aExtra;',
    vertex: 'transformed.z += sin(uTime * 4.2 + aExtra + position.x * 5. - position.y * 1.3) * .16 * position.x * (1.1 + sin(uTime * .7 + aExtra));',
  }), flags, { receive: false }));
  group.add(instanced(cyl(0.02, 0.035, 4, 5).translate(0, 2, 0), paint, flags.map(({ extra: _, color: __, ...f }) => f)));
}
