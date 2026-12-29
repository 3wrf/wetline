import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, smoothstep } from '@shared/math.ts';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { NO_REFLECT } from '../render/planarReflection.ts';
import { scan } from './assets.ts';
import { instanced, type Placement } from './instancing.ts';
import type { Site } from './kit.ts';
import * as tex from './textures.ts';

const up = new THREE.Vector3(0, 1, 0);
/** One leaf card with a chosen normal and shade, hinged at its left edge. */
function card(w: number, h: number, normal: THREE.Vector3, shade: number, tf: THREE.Matrix4) {
  const g = new THREE.PlaneGeometry(w, h).translate(w / 2, 0, 0).applyMatrix4(tf), n = g.getAttribute('normal'), c = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) n.setXYZ(i, normal.x, normal.y, normal.z);
  g.setAttribute('color', new THREE.BufferAttribute(c.fill(shade), 3));
  return g;
}
/** Tapered limb between two points, with bark running along it. */
function limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, n = 7) {
  const d = b.clone().sub(a), len = d.length(), g = new THREE.CylinderGeometry(r1, r0, len, n, 1, true), uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(r0 * 5)), uv.getY(i) * len * 0.45);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize())).translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
}

function conifer(rand: () => number) {
  const cards: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), e = new THREE.Euler(), H = 12;
  for (let y = 1.1, k = 0; y < H - 0.3; y += 0.4 + 0.1 * rand()) {
    const t = y / H, reach = (2.9 * (1 - t) ** 0.85 + 0.35) * (0.78 + rand() * 0.34), n = t < 0.6 ? 7 : 5;
    for (let i = 0; i < n; i++, k++) {
      const a = k * 2.4 + rand() * 0.5;
      m.makeRotationFromEuler(e.set(i % 2 ? 1.2 : 0.55, a, -0.36 + 0.5 * t + (rand() - 0.5) * 0.2, 'YZX')).setPosition(0, y, 0);
      cards.push(card(reach, Math.max(0.9, reach * 0.8), new THREE.Vector3(Math.cos(a) * 0.8, 0.6, -Math.sin(a) * 0.8).normalize(), 0.55 + 0.45 * t, m));
    }
  }
  // Leader.
  for (const a of [0, 1.57]) { m.makeRotationFromEuler(e.set(0, a, Math.PI / 2, 'YZX')).setPosition(0, H - 1.5, 0); cards.push(card(1.9, 1.0, up, 1, m)); }
  return { leaves: mergeGeometries(cards)!, wood: limb(new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, H - 0.8, 0), 0.24, 0.03) };
}

/** A spreading crown: boughs leave the trunk, each ending in its own cloud of leaves. */
function broadleaf(rand: () => number) {
  const cards: THREE.BufferGeometry[] = [], wood: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  const fork = new THREE.Vector3((rand() - 0.5) * 0.4, 2.3 + rand() * 0.5, (rand() - 0.5) * 0.4), centre = new THREE.Vector3(0, 5, 0);
  wood.push(limb(new THREE.Vector3(0, -0.4, 0), fork, 0.3, 0.2, 9));
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i / (n - 1)) * 6.283 + rand() * 0.6, top = i === n - 1, r = top ? 0.3 : 1.5 + rand() * 0.9, c = new THREE.Vector3(Math.cos(a) * r, top ? 6.6 + rand() * 0.5 : 4.1 + rand() * 1.9, Math.sin(a) * r), size = 1.15 + rand() * 0.55;
    wood.push(limb(fork.clone().addScaledVector(up, -0.2 * rand()), c, 0.13, 0.03, 5));
    for (let k = 0; k < 13; k++) {
      const u = rand() * 1.7 - 0.7, b = rand() * 6.283, s = Math.sqrt(Math.max(0, 1 - u * u)), dir = new THREE.Vector3(Math.cos(b) * s, u, Math.sin(b) * s);
      q.setFromEuler(new THREE.Euler(rand() * 6, rand() * 6, rand() * 6));
      const p = c.clone().addScaledVector(dir, size * (0.55 + rand() * 0.45)), w = 1.5 + rand() * 0.5;
      // Light as if on the crown as a whole, with this clump's own roundness; shade the underside and the core.
      const normal = p.clone().sub(centre).normalize().addScaledVector(dir, 0.7).add(new THREE.Vector3(0, 0.3, 0)).normalize();
      const shade = 0.42 + 0.58 * smoothstep(-0.7, 0.8, u * 0.6 + (p.y - 5) * 0.22 + p.clone().sub(centre).length() * 0.12);
      cards.push(card(w, w, normal, shade, m.compose(p.clone().add(new THREE.Vector3(-w / 2, 0, 0).applyQuaternion(q)), q, one)));
    }
  }
  return { leaves: mergeGeometries(cards)!, wood: mergeGeometries(wood)! };
}

/** The same trees seen from far off: a few large cards. */
function farTree(kind: 'pine' | 'leaf', rand: () => number, detail = 1) {
  const cards: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), e = new THREE.Euler();
  if (kind === 'pine') for (let y = 1.4, k = 0; y < 11.6; y += detail < 1 ? 1.5 : 0.8) {
    const t = y / 12, reach = 2.9 * (1 - t) ** 0.85 + 0.5;
    for (let i = 0; i < (detail < 1 ? 2 : 4); i++, k++) { const a = k * 2.4 + rand() * 0.4; m.makeRotationFromEuler(e.set(i % 2 ? 1.0 : 0.25, a, -0.34 + 0.4 * t, 'YZX')).setPosition(0, y + (i - 1.5) * 0.2, 0); cards.push(card(reach, Math.max(1.7, reach * 1.25), new THREE.Vector3(Math.cos(a) * 0.8, 0.6, -Math.sin(a) * 0.8).normalize(), 0.5 + 0.45 * t, m)); }
  } else {
    const q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), centre = new THREE.Vector3(0, 5, 0);
    for (let i = 0; i < 26 * detail; i++) {
      const u = rand() * 1.8 - 0.8, b = i * 2.4, s = Math.sqrt(Math.max(0, 1 - u * u)), p = new THREE.Vector3(Math.cos(b) * s * 2.3, 5.1 + u * 1.9, Math.sin(b) * s * 2.3);
      q.setFromEuler(new THREE.Euler(rand() * 6, rand() * 6, rand() * 6));
      cards.push(card(detail < 1 ? 4.4 : 2.9, detail < 1 ? 4.4 : 2.9, p.clone().sub(centre).normalize().add(new THREE.Vector3(0, 0.3, 0)).normalize(), 0.5 + 0.45 * smoothstep(-0.7, 0.8, u), m.compose(p.add(new THREE.Vector3(detail < 1 ? -2.2 : -1.45, 0, 0).applyQuaternion(q)), q, one)));
    }
    cards.push(card(3.2, 0.5, up, 0.12, m.makeRotationZ(Math.PI / 2)), card(3.2, 0.5, up, 0.12, m.makeRotationFromEuler(e.set(0, 1.57, 1.57, 'YXZ'))));
  }
  return mergeGeometries(cards)!;
}

/** A tree that died standing: crooked limbs, no leaves. */
export function deadTree(rand: () => number) {
  const wood: THREE.BufferGeometry[] = [];
  const grow = (a: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, depth: number) => {
    let at = a, d = dir.clone();
    for (let i = 0; i < 2; i++) { const b = at.clone().addScaledVector(d, len / 2); wood.push(limb(at, b, r * (1 - i * 0.3), r * (0.7 - i * 0.3), depth > 1 ? 7 : 4)); at = b; d = d.clone().add(new THREE.Vector3(rand() - 0.5, (rand() - 0.35) * 0.6, rand() - 0.5).multiplyScalar(0.55)).normalize(); }
    if (depth) for (let i = 0; i < 3; i++) { const t = 0.45 + rand() * 0.55; grow(a.clone().lerp(at, t), d.clone().add(new THREE.Vector3(rand() - 0.5, rand() * 0.5 - 0.05, rand() - 0.5).multiplyScalar(2.1)).normalize(), len * (0.45 + rand() * 0.25), r * 0.48, depth - 1); }
  };
  grow(new THREE.Vector3(0, -0.4, 0), new THREE.Vector3((rand() - 0.5) * 0.2, 1, (rand() - 0.5) * 0.2).normalize(), 7.5, 0.3, 3);
  return mergeGeometries(wood)!;
}

/** A boulder: a sphere pushed about by layered noise, facets kept fairly sharp. */
function boulder(seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 4), p = g.getAttribute('position'), r = mulberry32(seed), planes = Array.from({ length: 11 }, () => { const u = r() * 2 - 1, a = r() * 6.283, s = Math.sqrt(1 - u * u); return new THREE.Vector4(Math.cos(a) * s, u, Math.sin(a) * s, 0.62 + r() * 0.3); }), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Cut by random planes, as fractured rock is.
    let d = 1.05;
    for (const q of planes) { const c = v.x * q.x + v.y * q.y + v.z * q.z; if (c > 0.05) d = Math.min(d, q.w / c); }
    v.multiplyScalar(d + 0.03 * Math.sin(v.x * 9 + seed) * Math.sin(v.y * 8) * Math.sin(v.z * 10));
    p.setXYZ(i, v.x, v.y * 0.75, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Trees, undergrowth, boulders and grass, scattered by noise so they grow in stands instead of evenly. */
export function foliage(site: Site) {
  const built = (x: number, z: number, r: number) => site.taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r);
  const { ground, track, def, density, group, rand, place, startZone } = site, pine = def.urban === 0, free = !!def.free, lake = track.terrain.lake, sun = G.uSunDir, sunC = G.uSunLight;
  /** Under water, or in the lining of the tunnel. */
  const drowned = (y: number) => !!lake && y < lake.level + 0.6;
  const leafy = (kind: 'pine' | 'leaf') => patchLit(new THREE.MeshStandardMaterial({ map: tex.foliageCard(kind), alphaTest: 0.42, alphaToCoverage: true, vertexColors: true, side: THREE.DoubleSide, roughness: 0.75 }), {
    key: `foliage-${kind}`, uniforms: { uSunW: sun, uSunC: sunC },
    fragmentHead: 'uniform vec3 uSunW, uSunC; varying float vTree;', vertexHead: 'varying float vTree;',
    vertex: 'vTree = fract(sin(dot(instanceMatrix[3].xz, vec2(12.99, 78.23))) * 43758.5); transformed.xz += (sin(uTime * 1.1 + instanceMatrix[3].x * .4 + position.y * .5) * .012 * position.y + sin(uTime * 3.7 + position.x * 3. + position.z * 2.) * .018) * vec2(1., .6);',
    // Small mip levels average alpha away; add it back so distant crowns stay full.
    color: 'diffuseColor.a *= 1. + .28 * max(0., log2(max(length(dFdx(vMapUv)), length(dFdy(vMapUv))) * 512.));'
      + (kind === 'leaf' ? /* glsl */ `{
        float l = dot(diffuseColor.rgb, vec3(.3, .6, .1)), when = smoothstep(vTree * .5, vTree * .5 + .5, uSeason.y);
        // Each tree turns in its own time and to its own colour, then stands bare but for frost.
        vec3 turned = vTree < .3 ? vec3(1.7, .95, .16) : vTree < .55 ? vec3(1.75, .52, .1) : vTree < .75 ? vec3(1.35, .2, .07) : vec3(1.25, 1.05, .22);
        diffuseColor.rgb = mix(diffuseColor.rgb, l * 1.55 * turned, when);
        if (vTree > .42) diffuseColor.rgb = mix(diffuseColor.rgb, (l * 1.1 + .22) * (vTree > .74 ? vec3(1.6, 1.42, 1.5) : vec3(1.65, .92, 1.16)), uSeason.z * .92);
        else diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.05, 1.3, .7), uSeason.z);
        diffuseColor.a *= 1. - uSeason.x * smoothstep(.35, .6, vnoise(vWorld.xz * 2.1 + vWorld.y * 1.7));
      }` : ''),
    // Cards seen from behind keep the canopy's outward normal.
    surface: `normal = normalize(vNormal); diffuseColor.rgb *= .8 + .35 * vnoise(vWorld.xz * .2);
      if (uSeason.x > .01) {
        float up = inverseTransformDirection(normal, viewMatrix).y, load = smoothstep(${kind === 'pine' ? '.3, .72' : '-.5, .4'}, up * .7 + vnoise(vWorld.xz * 3.1 + vWorld.y * 2.3) * .75 - (1. - uSeason.x) + (vColor.r - .6) * .5);
        diffuseColor.rgb = mix(diffuseColor.rgb * mix(1., .75, uSeason.x), vec3(.78, .83, .9), load * .93);
      }`,
    // Sun glowing through leaves between it and the viewer.
    emissive: '{ float s = max(dot(normalize(vWorld - cameraPosition), uSunW), 0.); totalEmissiveRadiance += diffuseColor.rgb * uSunC * (.3 + 2.4 * pow(s, 5.)) * (1. - .8 * uSeason.x); }',
  });
  const barkOf = (kind: 'pine' | 'leaf') => patchLit(new THREE.MeshStandardMaterial({ ...scan(kind === 'pine' ? 'pinebark' : 'bark'), metalness: 0 }), { key: 'bark', snow: 0.8, color: 'diffuseColor.rgb *= mix(.35, .9, smoothstep(0., 1.2, vWorld.y + 100.));' });

  // --- Trees
  const seed = def.seed % 97, spot = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 };
  const kinds = free ? (['pine', 'leaf'] as const) : pine ? (['pine'] as const) : (['leaf'] as const), want = (free ? 15000 : pine ? 1700 : 1050) * def.trees * density, trees: Record<'pine' | 'leaf', Placement[]> = { pine: [], leaf: [] };
  const wild = (near: number, reach: number) => {
    if (rand() < near) return track.at(rand() * track.length, (rand() < 0.5 ? 1 : -1) * (track.barrier + 5 + rand() ** (free ? 1.5 : 2) * reach));
    return { x: ground.min.x - 120 + rand() * (ground.size + 240), z: ground.min.y - 120 + rand() * (ground.size + 240) };
  };
  const tone = new THREE.Color();
  for (let tries = 0, planted = 0; planted < want && tries < want * 14; tries++) {
    const { x, z } = wild(free ? 0.86 : pine ? 0.66 : 0.6, free ? 400 : pine ? 95 : 60), g = ground.sample(x, z), stand = Math.sin(x * 0.03 + seed) * Math.cos(z * 0.027 - seed);
    let kind: 'pine' | 'leaf' = pine ? 'pine' : 'leaf';
    if (free) {
      if (built(x, z, 3.5) || g.dist < track.barrier + 7 || drowned(g.height)) continue;
      // Meadows with a tree here and there by the road, closing into woods toward the hills.
      const woods = Math.sin(x * 0.009 + 2) * Math.cos(z * 0.0083 + 1) * 0.55 + stand * 0.25;
      if (woods + smoothstep(60, 220, g.dist) * 0.75 + rand() * 0.9 < 0.82 && rand() > 0.05) continue;
      kind = Math.sin(x * 0.0061 + 5) + Math.cos(z * 0.0057) + (rand() - 0.5) * 1.1 + (g.height - 45) * 0.016 > 0.35 ? 'pine' : 'leaf';
    } else {
      if (built(x, z, 3.5) || g.dist < track.barrier + 5.5) continue;
      if (stand + rand() * 1.1 < (def.haunted ? -0.35 : pine ? 0.02 : 0.25)) continue;
      if (startZone(track.locate(x, z, -1, spot).s) && g.dist < 34) continue;
    }
    // Each tree its own green; a few broadleaves have begun to turn.
    if (kind === 'pine') tone.setHSL(0.3 + rand() * 0.06, 0.12 + rand() * 0.16, (def.haunted ? 0.5 : 0.72) + rand() * 0.2);
    else tone.setHSL(!free && rand() < 0.16 ? 0.1 + rand() * 0.05 : 0.2 + rand() * 0.08, 0.3 + rand() * 0.25, 0.62 + rand() * 0.2);
    const p = { x, y: g.height - 0.15, z, yaw: rand() * 6.283, sx: 0.75 + rand() * 0.8, sy: (def.haunted ? 1.05 : 0.8) + rand() * 0.85, color: tone.clone() };
    trees[kind].push(p); planted++;
    if (free && g.dist < 130) site.trunks.push({ x, z, r: 0.28 * p.sx });
  }
  const NEAR = density < 0.5 ? 110 : density < 1 ? 160 : 210, list = site.lod, tile = 120;
  for (const kind of kinds) {
    const leaves = leafy(kind), bark = barkOf(kind), n = 3, all = trees[kind];
    for (let v = 0; v < n; v++) {
      const t = kind === 'pine' ? conifer(rand) : broadleaf(rand), at = all.filter((_, i) => i % n === v);
      group.add(instanced(t.leaves, leaves, at, { cast: true, tile, lod: { list, to: NEAR } }), instanced(t.wood, bark, at.map(({ color: _, ...p }) => p), { cast: true, tile, lod: { list, to: NEAR } }));
    }
    // Beyond half a kilometre whole blocks of wood are drawn at once, each tree a handful of cards.
    const BLOCK = tile * 4, FAR = 640;
    group.add(instanced(farTree(kind, rand), leaves, all, { tile, lod: { list, from: NEAR, block: { size: BLOCK, far: FAR } } }));
    if (track.terrain.size > 1200) group.add(instanced(farTree(kind, rand, 0.3), leaves, all, { tile: BLOCK, layer: NO_REFLECT, lod: { list, from: FAR } }));
  }
  if (def.haunted) {
    // The dead stand closest to the road.
    const bark = barkOf('leaf'), dead: Placement[] = [];
    for (let i = 0; i < 520 * density; i++) {
      const { x, z } = wild(0.95, 40), g = ground.sample(x, z);
      if (built(x, z, 1) || g.dist < track.barrier + 4.2 || (startZone(track.locate(x, z, -1, spot).s) && g.dist < 20)) continue;
      dead.push({ x, y: g.height - 0.1, z, yaw: rand() * 6.283, sx: 0.8 + rand() * 0.8, sy: 0.75 + rand() * 0.9 });
    }
    for (let v = 0; v < 3; v++) group.add(instanced(deadTree(rand), bark, dead.filter((_, i) => i % 3 === v), { cast: true, tile, lod: { list, to: 300 } }));
  }
  if (def.urban > 0.8) return;

  // --- Undergrowth along the tree line
  {
    const cards: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < 15; i++) {
      const a = rand() * 6.283, u = rand(), dir = new THREE.Vector3(Math.cos(a) * (1 - u * 0.6), u, Math.sin(a) * (1 - u * 0.6));
      q.setFromEuler(new THREE.Euler(rand() * 6, rand() * 6, rand() * 6));
      cards.push(card(1.1, 1.1, dir.clone().add(new THREE.Vector3(0, 0.5, 0)).normalize(), 0.45 + 0.5 * u, m.compose(dir.multiplyScalar(0.62).add(new THREE.Vector3(-0.55, 0, 0).applyQuaternion(q)).add(new THREE.Vector3(0, 0.15, 0)), q, one)));
    }
    const bushes: Placement[] = [];
    for (let i = 0; i < (free ? 4200 : 1500) * density; i++) {
      const { x, z } = wild(0.92, free ? 90 : 34), g = ground.sample(x, z);
      if (built(x, z, 0) || drowned(g.height) || g.dist < track.barrier + 3.2 || (!free && startZone(track.locate(x, z, -1, spot).s) && g.dist < 34)) continue;
      tone.setHSL(0.17 + rand() * 0.12, 0.3 + rand() * 0.25, 0.5 + rand() * 0.22);
      bushes.push({ x, y: g.height - 0.1, z, yaw: rand() * 6.283, sx: 0.7 + rand() * 1.1, sy: 0.6 + rand() * 0.9, color: tone.clone() });
    }
    group.add(instanced(mergeGeometries(cards)!, leafy('leaf'), bushes, { tile: 90, lod: { list, to: 230 } }));
  }

  // --- Boulders, thickest on the mountain
  {
    const stone = scan(pine ? 'mossrock' : 'rock');
    const mat = patchLit(new THREE.MeshStandardMaterial({ ...stone, metalness: 0 }), {
      key: 'boulder', snow: 1, fragmentHead: 'uniform sampler2D tBump; vec3 gBlend; vec3 tri(sampler2D t, vec3 p, vec3 b){ return texture2D(t, p.zy).rgb * b.x + texture2D(t, p.xz).rgb * b.y + texture2D(t, p.xy).rgb * b.z; }', uniforms: { tBump: { value: stone.normalMap } },
      color: '{ vec3 nW = inverseTransformDirection(normalize(vNormal), viewMatrix); gBlend = pow(abs(nW), vec3(4.)); gBlend /= gBlend.x + gBlend.y + gBlend.z; diffuseColor.rgb = tri(map, vWorld * .45, gBlend); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.55, .72, .3), smoothstep(.5, .95, nW.y) * vnoise(vWorld.xz * 1.7)); }',
      surface: '{ vec3 b = tri(tBump, vWorld * .45, gBlend) * 2. - 1.; normal = normalize(vNormal + mat3(viewMatrix) * vec3(b.x, 0., -b.y) * .9); roughnessFactor = mix(.9, .45, uWetness * .7); diffuseColor.rgb *= 1. - .35 * uWetness; }',
    });
    const rocks: Placement[][] = [[], [], []];
    for (let i = 0; i < (free ? 2400 : pine ? 900 : 220) * density; i++) {
      const { x, z } = wild(0.8, free ? 160 : 40), size = 0.35 + rand() ** 4 * (pine ? 3.4 : 1.6), g = ground.sample(x, z);
      if (built(x, z, size) || g.dist < track.barrier + 3 + size * 1.4 || (!free && startZone(track.locate(x, z, -1, spot).s) && g.dist < 34)) continue;
      if (free && size > 0.7) site.trunks.push({ x, z, r: size * 0.8 });
      rocks[i % 3]!.push({ x, y: g.height - 0.2 * size, z, yaw: rand() * 6.283, sx: size, sy: size * (0.7 + rand() * 0.6), sz: size * (0.8 + rand() * 0.5) });
    }
    rocks.forEach((r, i) => { if (r.length) group.add(instanced(boulder(def.seed + i * 7), mat, r, { cast: true, tile: 150, lod: { list, to: 420 } })); });
  }

  // --- Grass. A tuft is nine tapering blades: three triangles each, no texture.
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (let b = 0; b < 9; b++) {
    const a = rand() * 6.283, r = rand() * 0.2, x = Math.cos(a * 3) * r, z = Math.sin(a * 3) * r, h = 0.18 + rand() * 0.3, w = 0.016, lx = Math.cos(a) * 0.14, lz = Math.sin(a) * 0.14, dx = -Math.sin(a) * w, dz = Math.cos(a) * w;
    const P = [[x - dx, 0, z - dz], [x + dx, 0, z + dz], [x - dx * 0.7 + lx * 0.35, h * 0.6, z - dz * 0.7 + lz * 0.35], [x + dx * 0.7 + lx * 0.35, h * 0.6, z + dz * 0.7 + lz * 0.35], [x + lx, h, z + lz]];
    for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) { pos.push(...P[i]!); nor.push(0, 1, 0); const v = 0.35 + (P[i]![1]! / h) * 0.75; col.push(0.21 * v, 0.25 * v, 0.085 * v); }
  }
  const tuft = new THREE.BufferGeometry();
  for (const [name, d] of [['position', pos], ['normal', nor], ['color', col]] as const) tuft.setAttribute(name, new THREE.Float32BufferAttribute(d, 3));
  const tufts: Placement[] = [];
  for (let i = 0; i < (free ? 120000 : 42000) * density; i++) {
    const s = rand() * track.length, side = rand() < 0.5 ? 1 : -1, inside = rand() < 0.4, lat = inside ? track.halfWidth + 1.4 + rand() * (def.runoff - 1.5) : track.barrier + 0.9 + rand() ** 1.5 * (free ? 26 : 7);
    // Bare patches between clumps.
    if (Math.sin(s * 0.31) * Math.sin(s * 0.113 + lat) + rand() < 0.12) continue;
    if (track.bridge && [track.bridge, track.tunnel!].some(([a, b]) => s > a - 3 && s < b + 3)) continue;
    const p = place(s, side * lat, { yaw: rand() * 6.283, sx: inside ? 0.45 + rand() * 0.35 : 0.8 + rand() * 0.9 });
    if (lat > track.barrier + 3.5) { const g = ground.sample(p.x, p.z); if (g.dist < track.barrier + 2) continue; p.y = g.height - 0.03; } else p.y -= 0.04 + smoothstep(track.barrier + 1.5, track.barrier + 4, lat) * 0.35;
    tone.setHSL(0.14 + rand() * 0.13, 0.25 + rand() * 0.3, 0.6 + rand() * 0.25);
    p.color = tone.clone();
    tufts.push(p);
  }
  const blade = patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }), {
    key: 'grass-blades', uniforms: { uSunW: sun, uSunC: sunC }, fragmentHead: 'uniform vec3 uSunW, uSunC;',
    vertex: 'transformed.y *= 1. - .7 * uSeason.x; float sway = sin(uTime * 2.1 + instanceMatrix[3].x * .8 + instanceMatrix[3].z * .6) * .22 * position.y; transformed.xz += vec2(sway, sway * .6);',
    surface: 'normal = normalize(vNormal * (gl_FrontFacing ? 1. : -1.)); diffuseColor.rgb = mix(diffuseColor.rgb * mix(mix(vec3(1.), vec3(1.6, 1.05, .5), uSeason.y), vec3(.85, 1.2, .6), uSeason.z), vec3(.6, .63, .66), uSeason.x * .75);',
    emissive: '{ float s = max(dot(normalize(vWorld - cameraPosition), uSunW), 0.); totalEmissiveRadiance += vColor.rgb * uSunC * 1.8 * pow(s, 4.) * (1. - uSeason.x); }',
  });
  group.add(instanced(tuft, blade, tufts, { tile: 55, layer: NO_REFLECT, lod: { list, to: density < 1 ? 110 : 150 } }));
}
