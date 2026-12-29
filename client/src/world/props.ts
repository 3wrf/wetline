import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '@shared/math.ts';
import { START_S } from '@shared/track/track.ts';
import type { Lamp } from '../render/lightField.ts';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { NO_REFLECT } from '../render/planarReflection.ts';
import type { Ground } from './ground.ts';
import { instanced, type Placement } from './instancing.ts';
import { scan } from './assets.ts';
import { city } from './city.ts';
import { foliage } from './foliage.ts';
import { box, build, cyl, glow, type Beam, type Part, type Site } from './kit.ts';
import { fences, landmarks, mountains } from './landmarks.ts';
import { haunt } from './haunt.ts';
import { openRoad } from './openRoad.ts';
import { SKIES } from './sky.ts';
import * as tex from './textures.ts';
import { venue } from './venue.ts';

export interface Props { group: THREE.Group; lamps: Lamp[]; beams: Beam[]; setStartLights(lit: number, go: boolean): void; animate(dt: number, eye: THREE.Vector3): void; trunks: Site['trunks'] }

const painted = () => patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.15 }), { key: 'painted', snow: 0.95 });

export function buildProps(ground: Ground, density: number): Props {
  const track = ground.track, def = track.def, group = new THREE.Group(), rand = mulberry32(def.seed ^ 0x5bd1e995);
  const lamps: Lamp[] = [], beams: Beam[] = [];
  const paint = painted();
  // Net turning tells which side is outside of the loop.
  const outside = track.curvature.reduce((a, k) => a + k, 0) > 0 ? -1 : 1;
  const place = (s: number, lat: number, extra: Partial<Placement> = {}): Placement => {
    const p = track.at(s, lat);
    return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, ...extra };
  };
  const startZone = (s: number) => Math.abs(s - START_S + 10) < 130;
  const warm = new THREE.Color(def.urban > 0.8 ? '#ffc98f' : '#ffd9ae');

  const lit = SKIES[def.sky].dark > 0.9 && !def.haunted, site: Site = { ground, track, def, density, group, lamps, beams, rand, paint, outside, lit, place, startZone, lod: [], trunks: [], taken: [], live: [] };
  G.uTunnel.value[1]!.w = 0;
  if (def.free) openRoad(site); else { barriers(); streetLamps(); floodlights(); if (!def.haunted) stands(); trackside(); }
  foliage(site); fences(site); mountains(site);
  if (def.urban > 0) city(site);
  if (def.haunted) haunt(site);
  const mark = landmarks(site), setStartLights = def.free ? () => {} : gantry();
  const animate = (dt: number, eye: THREE.Vector3) => {
    mark?.(dt);
    for (const f of site.live) f(dt, eye);
    for (const l of site.lod) { const d = Math.hypot(l.x - eye.x, l.z - eye.z); l.object.visible = d >= l.from && d < l.to && !(l.block && Math.hypot(l.block.x - eye.x, l.block.z - eye.z) >= l.block.far); }
  };
  return { group, lamps, beams, setStartLights, animate, trunks: site.trunks };

  /** Concrete barrier or steel guard rail all the way round, tyre walls on the outside of tight corners, and sponsor boards. */
  function barriers() {
    const jersey = new THREE.Shape([[-0.32, 0], [0.32, 0], [0.32, 0.14], [0.14, 0.4], [0.1, 1.0], [-0.1, 1.0], [-0.14, 0.4], [-0.32, 0.14]].map(([x, y]) => new THREE.Vector2(x, y)));
    const wall = new THREE.ExtrudeGeometry(jersey, { depth: 1, bevelEnabled: false });
    wall.translate(0, 0, -0.5);
    const rail = build([
      { g: box(0.07, 0.13, 1), at: [0, 0.78, 0], color: '#a3a8ab' }, { g: box(0.13, 0.07, 1), at: [0.03, 0.68, 0], color: '#7d8285' }, { g: box(0.07, 0.13, 1), at: [0, 0.58, 0], color: '#a3a8ab' },
      { g: box(0.07, 0.13, 1), at: [0, 0.38, 0], color: '#a3a8ab' }, { g: box(0.13, 0.07, 1), at: [0.03, 0.28, 0], color: '#7d8285' }, { g: box(0.07, 0.13, 1), at: [0, 0.18, 0], color: '#a3a8ab' },
      { g: box(0.12, 1.0, 0.035), at: [0.1, 0.42, 0], color: '#5c5f60' },
    ]);
    const stack = build([0.13, 0.38, 0.63, 0.88].map((y) => ({ g: new THREE.TorusGeometry(0.21, 0.125, 5, 9).rotateX(Math.PI / 2), at: [0, y, 0] as [number, number, number], color: '#131313' })));
    const country = def.urban === 0;
    const walls: Placement[] = [], tyres: Placement[] = [], belts: Placement[] = [], boards: Placement[] = [];
    const seg = 2;
    for (const side of [1, -1]) {
      for (let i = 0; i < track.count; i += seg) {
        const s = (i + seg / 2) * track.step, k = track.curvature[(i + 1) % track.count]!;
        const len = seg * track.step * (1 - k * side * track.barrier) + 0.06;
        const tight = Math.abs(k) > 0.014 && Math.sign(k) !== side;
        if (tight) {
          for (let q = 0; q < Math.floor(len / 0.62); q++) tyres.push(place(s + ((q * 0.62 - len / 2 + 0.3) / len) * seg * track.step, side * (track.barrier + 0.42), { yaw: rand() * 6 }));
          belts.push(place(s, side * (track.barrier + 0.06), { sz: len, color: new THREE.Color((i / seg) % 2 ? '#a41c1c' : '#d8d8d4') }));
        } else {
          const p = place(s, side * (track.barrier + 0.3), { sz: len });
          if (side < 0) p.yaw += Math.PI;
          walls.push({ ...p, sx: 1, sy: 1 });
          if (!country && (startZone(s) || (i / seg) % 9 < 5)) boards.push({ ...place(s, side * (track.barrier + 0.04), { sz: len, extra: (Math.floor(i / seg / 9) + (side > 0 ? 3 : 0)) % tex.BANNERS }), yaw: p.yaw });
        }
      }
    }
    const concrete = patchLit(new THREE.MeshStandardMaterial({ ...scan('concrete'), color: '#b9b8b6' }), {
      key: 'barrier', snow: 0.95, color: 'diffuseColor.rgb *= .75 + .35 * vnoise(vWorld.xz * .3); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03), .5 * smoothstep(.35, .0, fract(vWorld.y)) * vnoise(vWorld.xz * .8));',
      surface: 'roughnessFactor *= 1. - .35 * uWetness;',
    });
    group.add(instanced(country ? rail : wall, country ? patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.42 }), { key: 'rail', snow: 0.9 }) : concrete, walls, { cast: true }));
    group.add(instanced(stack, paint, tyres, { layer: NO_REFLECT }));
    group.add(instanced(box(0.05, 1.0, 1).translate(0, 0.52, 0), patchLit(new THREE.MeshStandardMaterial({ roughness: 0.5 }), { key: 'belt', snow: 0.8 }), belts));
    if (boards.length) {
      const board = new THREE.PlaneGeometry(1, 0.62).rotateY(-Math.PI / 2).translate(-0.02, 0.62, 0);
      const mat = patchLit(new THREE.MeshStandardMaterial({ map: tex.bannerAtlas(), roughness: 0.45, side: THREE.DoubleSide }), {
        key: 'board', vertexHead: 'attribute float aExtra; varying float vRow;', vertex: 'vRow = aExtra;', fragmentHead: 'varying float vRow;',
        color: `diffuseColor.rgb = texture2D(map, vec2(gl_FrontFacing ? vMapUv.x : 1. - vMapUv.x, 1. - (vRow + 1. - vMapUv.y) / ${tex.BANNERS}.)).rgb;`,
      });
      group.add(instanced(board, mat, boards));
    }
  }

  function streetLamps() {
    const spacing = def.urban > 0.8 ? 34 : def.urban > 0 ? 46 : 0;
    const pole = build([
      { g: cyl(0.07, 0.13, 9.4), at: [0, 4.7, 0], color: '#3b3e41' }, { g: cyl(0.045, 0.06, 4.2, 6), at: [-2.0, 9.6, 0], rot: [0, 0, Math.PI / 2 - 0.09], color: '#3b3e41' },
      { g: box(0.95, 0.12, 0.34), at: [-4.2, 9.78, 0], color: '#2a2c2e' }, { g: cyl(0.2, 0.24, 0.6), at: [0, 0.3, 0], color: '#2e3032' },
    ]);
    const lens = box(0.78, 0.05, 0.26).translate(-4.2, 9.7, 0);
    const places: Placement[] = [];
    const n = spacing ? Math.round(track.length / spacing) : 0;
    for (let i = 0; i < n; i++) {
      const s = ((i + 0.5) * track.length) / n, side = i % 2 ? 1 : -1;
      const p = place(s, side * (track.barrier + 1.1));
      if (side < 0) p.yaw += Math.PI;
      places.push(p);
      const head = track.at(s, side * (track.barrier + 1.1 - 4.2));
      lamps.push({ x: head.x, y: p.y + 9.7, z: head.z, color: warm, power: 2.6, height: 9.7 });
      beams.push({ pos: new THREE.Vector3(head.x, p.y + 9.7, head.z), dir: new THREE.Vector3(0, -1, 0), range: 11, cosAngle: Math.cos(0.72), color: warm, power: 7 });
    }
    if (!n) return;
    group.add(instanced(pole, paint, places, { cast: true }), instanced(lens, glow(`#${warm.getHexString()}`, 9), places));
  }

  /** Stadium towers: a truss mast with a bank of lamps aimed at the road. */
  function floodlights() {
    if (!lit) return;
    const H = 27, tall: Part[] = [{ g: box(6.4, 3.6, 0.3), at: [0, H, 0.15], rot: [0.5, 0, 0], color: '#26282a' }];
    for (const [x, z] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) tall.push({ g: cyl(0.09, 0.13, H, 6), at: [x, H / 2, z], color: '#4a4e51' });
    for (let y = 1.5; y < H; y += 2.6) for (const z of [-0.8, 0.8]) tall.push({ g: cyl(0.04, 0.04, 2.9, 4), at: [0, y, z], rot: [0, 0, y % 5.2 < 2.6 ? 0.62 : -0.62], color: '#4a4e51' });
    // The panel above was rotated about the origin before moving; lamps follow the same tilt.
    const bulbs = mergeGeometries(Array.from({ length: 24 }, (_, i) => new THREE.CircleGeometry(0.36, 10).translate(((i % 6) - 2.5) * 1.02, (Math.floor(i / 6) - 1.5) * 0.84, 0.32).rotateX(0.5).translate(0, H, 0)))!;
    const places: Placement[] = [];
    const spots = [START_S - 70, START_S + 10, START_S + 90, track.length * 0.34, track.length * 0.52, track.length * 0.76];
    spots.forEach((s, i) => {
      const side = i < 3 ? -outside : i % 2 ? 1 : -1;
      const p = track.at(s, side * (track.barrier + 7)), aim = track.at(s + 6, -side * 1);
      if (ground.sample(p.x, p.z).dist < track.barrier + 5) return;
      const y = ground.sample(p.x, p.z).height, yaw = Math.atan2(aim.x - p.x, aim.z - p.z);
      places.push({ x: p.x, y, z: p.z, yaw });
      const color = new THREE.Color('#dfe9ff'), pos = new THREE.Vector3(p.x, y + H, p.z);
      beams.push({ pos, dir: new THREE.Vector3(aim.x, aim.y, aim.z).sub(pos).normalize(), range: 44, cosAngle: Math.cos(0.3), color, power: 26 });
      lamps.push({ x: aim.x, y: y + H, z: aim.z, color, power: 3.4, height: 15 });
    });
    group.add(instanced(build(tall), paint, places, { cast: true }), instanced(bulbs, glow('#e8f0ff', 16), places));
  }

  /** Grandstands on the main straight, each seat filled by an instanced, individually animated spectator. */
  function stands() {
    const W = 34, rows = 9, parts: Part[] = [];
    for (let r = 0; r < rows; r++) {
      parts.push({ g: box(W, 0.5 + r * 0.46, 0.92), at: [0, (0.5 + r * 0.46) / 2, -r * 0.92], color: '#6b6e70' });
      parts.push({ g: box(W, 0.1, 0.4), at: [0, 0.5 + r * 0.46 + 0.32, -r * 0.92 - 0.2], color: r % 2 ? '#23405c' : '#2a4a69' });
    }
    parts.push({ g: box(W + 1, 0.22, 11), at: [0, 9.2, -4.4], rot: [-0.09, 0, 0], color: '#2c3033' }, { g: box(W, 9, 0.25), at: [0, 4.5, -8.9], color: '#3a3e41' });
    for (const x of [-W / 2, -W / 6, W / 6, W / 2]) parts.push({ g: cyl(0.13, 0.13, 9.3, 8), at: [x, 4.6, -7.6], color: '#45494c' }, { g: box(0.18, 0.3, 9), at: [x, 8.9, -4.4], color: '#45494c' });
    const strip = box(W - 1, 0.07, 0.16).translate(0, 8.55, -1.2);
    const places: Placement[] = [], people: Placement[] = [];
    const seat = (p: Placement, rows: number, W: number) => {
      const c = Math.cos(p.yaw), n = Math.sin(p.yaw);
      for (let r = 0; r < rows; r++) for (let x = -W / 2 + 0.5; x < W / 2 - 0.4; x += 0.56) {
        if (rand() > 0.82 * density + 0.08) continue;
        const lx = x + (rand() - 0.5) * 0.12, lz = -r * 0.92 + 0.12;
        people.push({ x: p.x + lx * c + lz * n, y: p.y + 0.5 + r * 0.46, z: p.z - lx * n + lz * c, yaw: p.yaw + (rand() - 0.5) * 0.7, sx: 0.92 + rand() * 0.14, color: shirts[Math.floor(rand() * shirts.length)], extra: rand() * 100 });
      }
    };
    const shirts = ['#8a2a2a', '#c9c4b8', '#20364f', '#2f4a36', '#b98a2c', '#55585c', '#1b1c1e', '#77401f', '#8fa3b0'].map((c) => new THREE.Color(c));
    const count = def.urban > 0.8 ? 3 : 4;
    for (let i = 0; i < count; i++) {
      const s = START_S + 62 - i * 38, p = track.at(s, outside * (track.barrier + 3.2));
      // Face the road.
      const yaw = p.yaw + (outside > 0 ? -Math.PI / 2 : Math.PI / 2);
      places.push({ x: p.x, y: p.y - 0.35, z: p.z, yaw });
      if (lit) lamps.push({ x: p.x, y: p.y + 8, z: p.z, color: new THREE.Color('#fff0da'), power: 1.2, height: 7 });
      seat(places[i]!, rows, W);
    }
    venue(site, seat);
    // Knots of people behind the fence elsewhere.
    for (let i = 0; i < 26 * density; i++) {
      const s = rand() * track.length, side = rand() < 0.5 ? 1 : -1, face = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      if (startZone(s)) continue;
      for (let k = 0; k < 9; k++) people.push(place(s + rand() * 9, side * (track.barrier + 1.5 + rand() * 1.6), { color: shirts[Math.floor(rand() * shirts.length)], extra: rand() * 100, sx: 0.95 + rand() * 0.12 }));
      for (const q of people.slice(-9)) { q.yaw += face + (rand() - 0.5); q.y -= 0.12; }
    }
    group.add(instanced(build(parts), paint, places, { cast: true }), instanced(strip, glow('#fff2de', 5), places));

    const person = build([
      { g: box(0.3, 0.72, 0.2), at: [0, 0.4, 0], color: '#23262b' }, { g: new THREE.CapsuleGeometry(0.19, 0.34, 1, 6), at: [0, 1.06, 0], color: '#ffffff' },
      { g: new THREE.SphereGeometry(0.115, 6, 4), at: [0, 1.52, 0], color: '#9a6b4f' },
      { g: box(0.09, 0.56, 0.09), at: [-0.25, 1.06, 0.02], color: '#fefefe' }, { g: box(0.09, 0.56, 0.09), at: [0.25, 1.06, 0.02], color: '#fefefe' },
    ]);
    const crowd = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.9 }), {
      key: 'crowd',
      // Only clothing takes the instance colour: white vertices are clothes.
      vertexHead: 'attribute float aExtra; attribute vec3 color; varying vec3 vCloth;',
      vertex: /* glsl */ `
        float excite = smoothstep(.45, .9, .5 + .5 * sin(uTime * .35 + aExtra * .7 + instanceMatrix[3].x * .05));
        float beat = uTime * (5. + fract(aExtra) * 2.) + aExtra;
        transformed.y += abs(sin(beat)) * .13 * excite * step(.05, position.y);
        if (abs(position.x) > .2 && position.y > .75) {
          // Raise an arm about the shoulder.
          float lift = excite * (2.3 + .5 * sin(beat)) * step(.35, fract(aExtra * 7.3 + step(0., position.x) * .37));
          vec2 arm = transformed.yz - vec2(1.32, 0.);
          float cs = cos(lift), sn = sin(lift);
          transformed.yz = vec2(1.32, 0.) + vec2(arm.x * cs - arm.y * sn, -arm.x * sn + arm.y * cs);
        }
        vCloth = color;
        #ifdef USE_INSTANCING_COLOR
          vCloth = mix(color, instanceColor, step(.98, color.r));
        #endif`,
      fragmentHead: 'varying vec3 vCloth;',
      color: 'diffuseColor.rgb = vCloth;',
    });
    // Instance colour is applied by hand above; stop three from also multiplying it in.
    const base = crowd.onBeforeCompile;
    crowd.onBeforeCompile = (sh, r) => {
      base.call(crowd, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '');
    };
    group.add(instanced(person, crowd, people, { tile: 60, layer: NO_REFLECT }));
  }

  /** Corner chevrons, cones and marshal posts. */
  function trackside() {
    const chev: Placement[] = [], cones: Placement[] = [], posts: Placement[] = [];
    for (let i = 0, last = -99; i < track.count; i++) {
      const k = track.curvature[i]!, side = -Math.sign(k);
      if (Math.abs(k) > 0.017 && i - last > 7) {
        last = i;
        const p = place(i * track.step, side * (track.barrier + 0.95), { extra: side });
        p.yaw += Math.PI + side * 0.5;
        chev.push(p);
        if (lit) lamps.push({ x: p.x, y: p.y + 2, z: p.z, color: new THREE.Color('#ffb01a'), power: 0.8, height: 2.4 });
      }
      if (i % 70 === 35) posts.push(place(i * track.step, outside * (track.barrier + 2.6)));
      const next = Math.abs(track.curvature[(i + 1) % track.count]!);
      if (Math.abs(k) < 0.012 && next >= 0.012) for (let c = 0; c < 4; c++) cones.push(place(i * track.step - c * 2.2, side * -1 * (track.halfWidth + 1.5), { yaw: rand() * 6 }));
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex.chevron() } }, side: THREE.DoubleSide,
      vertexShader: 'attribute float aExtra; varying vec2 vUv; void main(){ vUv = vec2(aExtra > 0. ? uv.x : 1. - uv.x, uv.y); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }',
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main(){ gl_FragColor = vec4(pow(texture2D(map, vUv).rgb, vec3(1.4)) * 3.2 + .004, 1.); }',
    });
    group.add(instanced(new THREE.PlaneGeometry(2.6, 1.15).translate(0, 1.85, 0), mat, chev, { receive: false }));
    group.add(instanced(build([{ g: cyl(0.035, 0.16, 0.5, 10), at: [0, 0.28, 0], color: '#c8420f' }, { g: cyl(0.085, 0.115, 0.12, 10), at: [0, 0.32, 0], color: '#dcdcd6' }, { g: box(0.36, 0.04, 0.36), at: [0, 0.02, 0], color: '#1a1a1a' }]), paint, cones, { cast: true }));
    group.add(instanced(build([{ g: box(1.6, 2.3, 1.6), at: [0, 1.15, 0], color: '#8a3a12' }, { g: box(1.9, 0.12, 1.9), at: [0, 2.36, 0], color: '#26282a' }, { g: box(1.62, 0.7, 1.2), at: [0, 1.6, 0], color: '#0c0e10' }]), paint, posts, { cast: true }));
  }

  /** Start gantry with five working red lights. */
  function gantry() {
    const p = track.at(START_S + 1), w = track.barrier + 1, g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.yaw;
    const frame = new THREE.Mesh(build([
      { g: box(0.5, 7.2, 0.5), at: [-w, 3.6, 0], color: '#303437' }, { g: box(0.5, 7.2, 0.5), at: [w, 3.6, 0], color: '#303437' },
      { g: box(w * 2 + 0.5, 0.16, 0.5), at: [0, 7.1, 0], color: '#303437' }, { g: box(w * 2 + 0.5, 0.16, 0.5), at: [0, 5.7, 0], color: '#303437' },
      { g: box(w * 2, 1.3, 0.12), at: [0, 6.4, 0.1], color: '#0d0f11' }, { g: box(4.6, 1.0, 0.3), at: [0, 5.15, -0.1], color: '#090a0b' },
    ]), paint);
    frame.castShadow = true;
    const face = new THREE.PlaneGeometry(9.6, 1.2), uv = face.getAttribute('uv');
    // The bottom row of the shared atlas carries the game's own name.
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) / tex.BANNERS);
    const banner = new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: tex.bannerAtlas(), color: new THREE.Color(1.5, 1.5, 1.5) }));
    banner.position.set(0, 6.4, -0.02);
    banner.rotation.y = Math.PI;
    g.add(frame, banner);
    const bulbs = Array.from({ length: 5 }, (_, i) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.32, 20), new THREE.MeshBasicMaterial({ color: '#160303' }));
      m.position.set((2 - i) * 0.86, 5.15, -0.27);
      m.rotation.y = Math.PI;
      g.add(m);
      return m;
    });
    group.add(g);
    return (lit: number, go: boolean) => bulbs.forEach((b, i) => b.material.color.set(go ? '#0c2a10' : '#160303').multiplyScalar(1).lerp(go ? new THREE.Color(0.4, 9, 1.4) : new THREE.Color(14, 0.5, 0.3), go || i < lit ? 1 : 0));
  }
}
