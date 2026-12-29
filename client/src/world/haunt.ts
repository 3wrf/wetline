import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { instanced, type Placement } from './instancing.ts';
import { box, build, cyl, glow, type Part, type Site } from './kit.ts';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
/** A tapered limb or trunk segment with rounded ends. */
function bone(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, n = 9) {
  const d = b.clone().sub(a), q = new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize());
  return mergeGeometries([new THREE.CylinderGeometry(r1, r0, d.length(), n, 1, true).applyQuaternion(q).translate(...a.clone().add(b).multiplyScalar(0.5).toArray()), new THREE.SphereGeometry(r0, n, 6).translate(...a.toArray()), new THREE.SphereGeometry(r1, n, 6).translate(...b.toArray())].map((g) => g.toNonIndexed()))!;
}
/** A gaunt wolf facing +z. `howl` throws the head back. Legs carry a phase in `aLeg` so the shader can run them. */
function wolf(howl: boolean) {
  const head = howl ? V(0, 1.18, 0.74) : V(0, 0.92, 0.92), nose = howl ? V(0, 1.44, 0.9) : V(0, 0.83, 1.2);
  const parts: [THREE.BufferGeometry, number][] = [
    [bone(V(0, 0.76, 0.34), V(0, 0.7, -0.28), 0.185, 0.135, 12), 0], [bone(V(0, 0.7, -0.26), V(0, 0.71, -0.48), 0.14, 0.13, 10), 0],
    [bone(V(0, 0.83, 0.4), head, 0.165, 0.1), 0], [bone(head, nose, 0.095, 0.035), 0], [bone(V(0, 0.93, 0.24), V(0, 0.8, 0.5), 0.13, 0.12), 0],
    [bone(V(0, 0.73, -0.52), V(0, 0.42, -0.88), 0.055, 0.075), 0], [bone(V(0, 0.42, -0.88), V(0, 0.28, -0.98), 0.075, 0.012), 0],
  ];
  const back = nose.clone().sub(head).normalize().multiplyScalar(-0.05);
  for (const s of [-1, 1]) {
    parts.push([new THREE.ConeGeometry(0.035, 0.12, 5).rotateX(howl ? -1.1 : -0.3).translate(s * 0.055, head.y + 0.1 + (howl ? -0.03 : 0), head.z + back.z * 2), 0]);
    // Front leg, then a hind leg with its hock.
    parts.push([mergeGeometries([bone(V(s * 0.1, 0.72, 0.36), V(s * 0.1, 0.36, 0.38), 0.07, 0.038, 7), bone(V(s * 0.1, 0.36, 0.38), V(s * 0.1, 0.03, 0.36), 0.036, 0.034, 7), bone(V(s * 0.1, 0.03, 0.36), V(s * 0.1, 0.025, 0.42), 0.036, 0.03, 6)])!, s > 0 ? 1 : 1.7]);
    parts.push([mergeGeometries([bone(V(s * 0.1, 0.7, -0.42), V(s * 0.1, 0.42, -0.34), 0.1, 0.055, 7), bone(V(s * 0.1, 0.42, -0.34), V(s * 0.1, 0.24, -0.52), 0.05, 0.032, 7), bone(V(s * 0.1, 0.24, -0.52), V(s * 0.1, 0.03, -0.46), 0.032, 0.032, 7), bone(V(s * 0.1, 0.03, -0.46), V(s * 0.1, 0.025, -0.4), 0.034, 0.03, 6)])!, s > 0 ? 4 : 4.7]);
  }
  return mergeGeometries(parts.map(([g, leg]) => { const x = g.index ? g.toNonIndexed() : g; x.setAttribute('aLeg', new THREE.BufferAttribute(new Float32Array(x.getAttribute('position').count).fill(leg), 1)); return x; }))!;
}
/** Where the eyes of a standing wolf are. */
const EYES = V(0, 0.965, 1.0);

/** What waits in the wood. All of it keeps its distance: it is seen at the edge of the headlights, and gone when one gets there. */
export function haunt(site: Site) {
  const { track, group, ground, rand, paint, density, lamps, startZone } = site;
  /** A spot in the trees beside the road, facing it. */
  const beside = (s: number, away: number, side = rand() < 0.5 ? 1 : -1): Placement => {
    const p = track.at(s, side * (track.barrier + away)), g = ground.sample(p.x, p.z);
    return { x: p.x, y: g.height, z: p.z, yaw: p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2) };
  };
  const flat = (p: Placement) => ground.sample(p.x, p.z).dist > track.barrier + 1;

  // --- Eyes. They open and close, and shut for good as the car comes near.
  const eyes: Placement[] = [];
  for (let i = 0; i < 150 * density + 30; i++) {
    const p = beside(rand() * track.length, 5 + rand() ** 1.6 * 34);
    if (!flat(p)) continue;
    p.y += 0.45 + rand() ** 2 * 1.5; p.yaw += (rand() - 0.5) * 0.7; p.sx = 0.8 + rand() * 0.6; p.extra = rand() * 100;
    eyes.push(p);
  }
  const pair = mergeGeometries([-1, 1].map((s) => new THREE.PlaneGeometry(0.075, 0.05).translate(s * 0.062, 0, 0)))!;
  const eyeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: G.uTime },
    vertexShader: `attribute float aExtra; uniform float uTime; varying vec2 vUv; varying float vOpen, vRed; void main(){ vUv = uv * 2. - 1.; vRed = step(.86, fract(aExtra * 1.37));
      vec4 w = instanceMatrix * vec4(position, 1.); float d = distance(cameraPosition, instanceMatrix[3].xyz), t = uTime * .11 + aExtra;
      float look = smoothstep(.12, .2, fract(t)) * smoothstep(.98, .9, fract(t)), blink = 1. - smoothstep(.94, .97, fract(uTime * .31 + aExtra * 3.)) * smoothstep(1., .985, fract(uTime * .31 + aExtra * 3.));
      vOpen = look * blink * smoothstep(13., 24., d) * smoothstep(150., 90., d); w.xyz += (w.xyz - instanceMatrix[3].xyz) * clamp(d * .022 - .4, 0., 1.6); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: 'varying vec2 vUv; varying float vOpen, vRed; void main(){ float lid = abs(vUv.y) / max(vOpen, .01), r = length(vec2(vUv.x, lid)); if (vOpen < .02 || r > 1.) discard; float slit = smoothstep(.05, .22, abs(vUv.x)); gl_FragColor = vec4(mix(vec3(1., .72, .16), vec3(1., .06, .02), vRed) * (1. - r * r) * (.25 + .75 * slit) * 5. * vOpen, 1.); }',
  });
  group.add(instanced(pair, eyeMat, eyes, { receive: false, tile: 160 }));

  // --- Figures standing between the trunks. They thin into mist when approached.
  const cloak: THREE.Vector2[] = [[0.01, 2.02], [0.1, 2.0], [0.14, 1.9], [0.12, 1.76], [0.24, 1.62], [0.27, 1.35], [0.25, 1.0], [0.31, 0.5], [0.4, 0.0]].map(([x, y]) => new THREE.Vector2(x, y));
  const figure = mergeGeometries([new THREE.LatheGeometry(cloak, 14).scale(1, 1, 0.72).toNonIndexed(), ...[-1, 1].flatMap((s) => [bone(V(s * 0.25, 1.55, 0), V(s * 0.31, 0.98, 0.05), 0.065, 0.045), bone(V(s * 0.31, 0.98, 0.05), V(s * 0.27, 0.42, 0.13), 0.042, 0.02)])])!;
  const ghost = (color: string) => patchLit(new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide }), {
    key: 'ghost', vertexHead: 'varying float vNear;', vertex: 'vNear = distance(cameraPosition, instanceMatrix[3].xyz); transformed.x += sin(uTime * .8 + position.y * 2. + instanceMatrix[3].x) * .012 * position.y;',
    fragmentHead: 'varying float vNear;', color: 'if (smoothstep(17., 34., vNear) < .02 + .98 * fract(vnoise(vWorld.xy * 9. + vWorld.z * 7. + uTime * .6) + hash21(floor(gl_FragCoord.xy * .5)) * .35)) discard;',
  });
  const figures: Placement[] = [];
  for (let s = 260; s < track.length - 60; s += 95 + rand() * 130) {
    if (startZone(s)) continue;
    const side = rand() < 0.5 ? 1 : -1, n = rand() < 0.22 ? 4 : 1, away = 1.7 + rand() * 1.5;
    for (let i = 0; i < n; i++) { const p = beside(s + i * 2.6, away + rand() * 0.8, side); if (flat(p)) figures.push({ ...p, y: p.y - 0.05, sx: 0.95 + rand() * 0.15, sy: 1.05 + rand() * 0.25 }); }
  }
  // Under the hood, something pale with no eyes in it.
  const mask = new THREE.SphereGeometry(0.105, 12, 10, 0, Math.PI * 2, 0, Math.PI).scale(0.8, 1.25, 0.5), mc = mask.getAttribute('position'), shade = new Float32Array(mc.count * 3);
  for (let i = 0; i < mc.count; i++) { const x = Math.abs(mc.getX(i)), y = mc.getY(i), eye = Math.hypot((x - 0.034) / 0.022, (y - 0.022) / 0.028) < 1 || Math.hypot(x / 0.018, (y + 0.062) / 0.034) < 1; shade.fill(eye ? 0.02 : 1, i * 3, i * 3 + 3); }
  mask.setAttribute('color', new THREE.BufferAttribute(shade, 3)); mask.translate(0, 1.83, 0.1);
  const pale = ghost('#a8a496'); pale.vertexColors = true; pale.emissive.set('#8a8c80'); pale.emissiveIntensity = 0.035;
  group.add(instanced(figure, ghost('#15171a'), figures, { cast: true, tile: 160 }), instanced(mask, pale, figures, { tile: 160 }));

  // --- Wolves: some on rocks with the moon behind them, and a pack that runs beside the car now and then
  const stride = { value: 0 }, fur = (run: boolean) => patchLit(new THREE.MeshStandardMaterial({ color: '#6a655c', roughness: 0.95 }), {
    key: `fur${run}`, vertexHead: `attribute float aLeg; ${run ? 'uniform float uStride;' : ''}`, uniforms: run ? { uStride: stride } : {},
    vertex: run ? 'if (aLeg > .5) { float w = sin(uStride + aLeg * 1.9) * .75, y = transformed.y - .7, z0 = aLeg > 3. ? -.42 : .36, z = transformed.z - z0; transformed.z = z0 + z * cos(w) - y * sin(w); transformed.y = .7 + z * sin(w) + y * cos(w); } transformed.y += sin(uStride * 1. + position.z * 2.2) * .06;' : '',
    color: 'diffuseColor.rgb *= .55 + .9 * vnoise(vec2(vWorld.x * 23. + vWorld.z * 19., vWorld.y * 60.));',
  });
  const howlers: Placement[] = [], watchers: Placement[] = [], stones: Placement[] = [];
  for (let s = 330, i = 0; s < track.length - 80; s += 170 + rand() * 120, i++) {
    const p = beside(s, 2.4 + rand() * 1.4), h = 0.9 + rand() * 0.7;
    if (!flat(p) || startZone(s)) continue;
    stones.push({ x: p.x, y: p.y - 0.4, z: p.z, yaw: rand() * 6, sx: 1.5, sy: h + 0.25, sz: 1.3 });
    (i % 2 ? watchers : howlers).push({ ...p, y: p.y + h - 0.32, yaw: p.yaw + (rand() - 0.5) * 1.4, sx: 1.2 });
  }
  const still = fur(false), stare = mergeGeometries([-1, 1].map((k) => new THREE.SphereGeometry(0.019, 6, 5).translate(k * 0.052, EYES.y, EYES.z)))!;
  group.add(instanced(wolf(true), still, howlers, { cast: true }), instanced(wolf(false), still, watchers, { cast: true }), instanced(stare, glow('#ffc23a', 6), watchers, { receive: false }));
  group.add(instanced(new THREE.DodecahedronGeometry(1, 1), patchLit(new THREE.MeshStandardMaterial({ color: '#33352f', roughness: 1, flatShading: true }), { key: 'plinth' }), stones, { cast: true }));

  const running = wolf(false), coat = fur(true), pack = Array.from({ length: 4 }, () => { const g = new THREE.Group(), m = new THREE.Mesh(running, coat); m.castShadow = true; g.add(m, new THREE.Mesh(stare, glow('#ffc23a', 6))); g.scale.setScalar(1.25); g.visible = false; group.add(g); return g; });
  let wait = 9, run = 0, at = 0, side = 1, off = 0;
  const seen = V(0, 0, 0), tp = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 };
  let pace = 0;
  site.live.push((dt, eye) => {
    if (dt <= 0) return;
    const moved = Math.hypot(eye.x - seen.x, eye.z - seen.z) / dt; seen.copy(eye);
    pace += ((moved < 120 ? moved : 0) - pace) * Math.min(1, dt * 2);
    if (run <= 0) {
      if (pace > 9 && (wait -= dt) <= 0) { run = 9; side = rand() < 0.5 ? 1 : -1; at = track.locate(eye.x, eye.z, -1, tp).s - 6; off = 9; }
      else return;
    }
    run -= dt; stride.value += dt * (7 + Math.min(pace, 26) * 0.32);
    // They draw level, keep with the car a while, then turn off into the dark.
    const goal = track.locate(eye.x, eye.z, -1, tp).s + 17 - (run < 2.5 ? (2.5 - run) * 9 : 0), gap = ((goal - at + track.length * 1.5) % track.length) - track.length / 2;
    at += Math.min(30, Math.max(6, pace + gap * 0.8)) * dt; off += ((run > 2.5 ? 2.3 : 22) - off) * Math.min(1, dt * (run > 2.5 ? 1.1 : 0.7));
    pack.forEach((g, i) => {
      const s = at - i * 3.4 - (i % 2) * 1.2, lat = side * (track.barrier + off + (i % 2) * 1.7 + Math.sin(stride.value * 0.13 + i * 2) * 0.5), p = track.at(s, lat);
      g.visible = run > 0; g.position.set(p.x, ground.sample(p.x, p.z).height + 0.05 + Math.abs(Math.sin(stride.value * 0.5 + i)) * 0.12, p.z); g.rotation.y = p.yaw + (run < 2.5 ? side * 0.7 : 0);
    });
    if (run <= 0) { wait = 28 + rand() * 35; for (const g of pack) g.visible = false; }
  });

  // --- A graveyard by the road, and a chapel with its roof gone and a light still burning
  const yard = track.length * 0.47, graveSide = -1, stonesA: Placement[] = [], crosses: Placement[] = [];
  for (let i = 0; i < 46; i++) { const p = beside(yard + (i % 12) * 3.1 + (rand() - 0.5), 4 + Math.floor(i / 12) * 3.2 + rand(), graveSide); if (flat(p)) (rand() < 0.6 ? stonesA : crosses).push({ ...p, y: p.y - 0.12, yaw: p.yaw + (rand() - 0.5) * 0.5, sx: 0.85 + rand() * 0.4 }); }
  const slab = new THREE.Shape(); slab.moveTo(-0.32, 0); slab.lineTo(-0.32, 0.72); slab.absarc(0, 0.72, 0.32, Math.PI, 0, true); slab.lineTo(0.32, 0);
  const grey = '#5c5e58';
  group.add(instanced(build([{ g: new THREE.ExtrudeGeometry(slab, { depth: 0.13, bevelEnabled: false }).rotateX(-0.09), color: grey }, { g: box(0.9, 0.12, 0.36), at: [0, 0.05, 0.06], color: '#474943' }]), paint, stonesA, { cast: true }));
  group.add(instanced(build([{ g: box(0.13, 1.35, 0.11), at: [0, 0.66, 0], color: grey }, { g: box(0.72, 0.13, 0.11), at: [0, 0.98, 0], color: grey }]), paint, crosses, { cast: true }));
  const c = beside(yard + 17, 22, graveSide), wall = '#4d4c47', chapel: Part[] = [];
  for (let i = 0; i < 34; i++) { const z = -6 + (i % 17) * 0.75, side2 = i < 17 ? -3.4 : 3.4, h = 3.4 + Math.sin(i * 1.7) * 0.8 + (i % 17 > 11 ? -1.6 : 0); chapel.push({ g: box(0.5, h, 0.76), at: [side2, h / 2 - 0.3, z], color: i % 3 ? wall : '#43423e' }); }
  for (let i = 0; i < 9; i++) { const x = -3.2 + i * 0.8, h = 4.2 + (3.4 - Math.abs(x)) * 1.15; if (i >= 3 && i <= 5) chapel.push({ g: box(0.81, h - 4.6, 0.5), at: [x, 4.6 + (h - 4.6) / 2, 6.3], color: wall }); else chapel.push({ g: box(0.81, h, 0.5), at: [x, h / 2 - 0.3, 6.3], color: wall }); chapel.push({ g: box(0.81, h * 0.8, 0.5), at: [x, h * 0.4 - 0.3, -6.3], color: '#43423e' }); }
  chapel.push({ g: box(0.16, 1.5, 0.14), at: [0, 8.6, 6.3], color: '#24231f' }, { g: box(0.8, 0.16, 0.14), at: [0, 8.8, 6.3], color: '#24231f' }, { g: box(0.3, 0.3, 7.6).rotateX(0.35), at: [1.4, 3.4, -1], color: '#2b2118' }, { g: box(0.3, 0.3, 7).rotateX(-0.22), at: [-1.6, 4.1, 1.5], color: '#2b2118' });
  group.add(instanced(build(chapel), paint, [c], { cast: true }));
  const candle = glow('#ff7a2a', 6);
  group.add(instanced(box(1.9, 2.3, 0.05).translate(0, 1.4, 0.4), candle, [c], { receive: false }));
  lamps.push({ x: c.x, y: c.y + 2, z: c.z, color: new THREE.Color('#ff6a24'), power: 3.2, height: 4 });

  // --- A car left with its lights on, doors open, nobody in it
  const w = beside(track.length * 0.72, 2.6, 1), rust = '#4a3a30';
  w.yaw += 1.1;
  group.add(instanced(build([
    { g: box(1.7, 0.55, 4.1), at: [0, 0.6, 0], color: rust }, { g: new THREE.CylinderGeometry(0.75, 1.15, 0.58, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 1.35), at: [0, 1.14, -0.25], color: '#16181a' }, { g: box(1.16, 0.05, 1.5), at: [0, 1.44, -0.25], color: rust },
    { g: box(0.06, 0.62, 1.0).rotateY(-0.95), at: [1.12, 0.72, 0.36], color: '#54443a' }, { g: box(1.5, 0.3, 0.08), at: [0, 0.62, 2.06], color: '#1c1a18' },
    ...[[-0.78, 1.35], [0.78, 1.35], [-0.78, -1.3], [0.78, -1.3]].map(([x, z]): Part => ({ g: cyl(0.32, 0.32, 0.22, 14).rotateZ(Math.PI / 2), at: [x!, 0.3, z!], color: '#0d0d0d' })),
  ]), paint, [w], { cast: true }));
  const dying = glow('#ffe2a8', 14), hazard = glow('#ff8a10', 8);
  group.add(instanced(mergeGeometries([-0.6, 0.6].map((x) => new THREE.CircleGeometry(0.12, 12).translate(x, 0.66, 2.11)))!, dying, [w], { receive: false }), instanced(mergeGeometries([-0.74, 0.74].map((x) => box(0.16, 0.1, 0.06).translate(x, 0.7, -2.07)))!, hazard, [w], { receive: false }));
  const beamAt = V(w.x, w.y + 0.66, w.z), dir = V(Math.sin(w.yaw), -0.04, Math.cos(w.yaw)), beam = { pos: beamAt.addScaledVector(dir, 2.1), dir, range: 26, cosAngle: Math.cos(0.24), color: new THREE.Color('#ffe0a4'), power: 9 };
  site.beams.push(beam);

  // --- Lanterns on crooked posts, and twig figures hanging from the branches
  const posts: Placement[] = [], dolls: Placement[] = [];
  for (let s = 120; s < track.length; s += 210 + rand() * 60) { const p = beside(s, 1.4); if (startZone(s)) continue; posts.push({ ...p, y: p.y - 0.1 }); lamps.push({ x: p.x, y: p.y + 2.3, z: p.z, color: new THREE.Color('#ff9a48'), power: 1.5, height: 2.6 }); }
  for (let i = 0; i < 40; i++) { const p = beside(rand() * track.length, 1.8 + rand() * 3); dolls.push({ ...p, y: p.y + 2.6 + rand() * 1.4, extra: rand() * 10, sx: 0.8 + rand() * 0.5 }); }
  group.add(instanced(build([{ g: cyl(0.05, 0.08, 2.9, 6).rotateX(0.06), at: [0, 1.45, 0], color: '#2c2219' }, { g: box(0.06, 0.06, 0.7), at: [0, 2.7, 0.3], color: '#2c2219' }, { g: box(0.22, 0.05, 0.22), at: [0, 2.52, 0.6], color: '#1a1714' }, { g: box(0.2, 0.04, 0.2), at: [0, 2.2, 0.6], color: '#1a1714' }]), paint, posts, { cast: true }));
  const flame = glow('#ff9440', 7);
  group.add(instanced(cyl(0.07, 0.08, 0.24, 8).translate(0, 2.36, 0.6), flame, posts, { receive: false }));
  const twig = (a: [number, number], b: [number, number]) => bone(V(a[0], a[1], 0), V(b[0], b[1], 0), 0.014, 0.011, 5), doll = mergeGeometries([twig([0, 0.4], [0, -0.1]), twig([-0.26, 0.24], [0.26, 0.2]), twig([0, -0.1], [-0.18, -0.46]), twig([0, -0.1], [0.18, -0.46]), new THREE.TorusGeometry(0.09, 0.013, 5, 12).translate(0, 0.49, 0).toNonIndexed(), twig([0, 0.58], [0, 3.4])])!;
  group.add(instanced(doll, patchLit(new THREE.MeshStandardMaterial({ color: '#4a3826', roughness: 1 }), { key: 'doll', vertexHead: 'attribute float aExtra;', vertex: '{ float a = sin(uTime * .9 + aExtra) * .13, t = sin(uTime * .37 + aExtra * 2.) * 1.4; transformed.xz = vec2(transformed.x * cos(t) - transformed.z * sin(t), transformed.x * sin(t) + transformed.z * cos(t)); transformed.x += (3.4 - transformed.y) * a; }' }), dolls, { cast: true }));

  let clock = 0;
  site.live.push((dt) => {
    clock += dt;
    const flick = 0.75 + 0.25 * Math.sin(clock * 11) * Math.sin(clock * 7.3 + 1);
    flame.color.set('#ff9440').multiplyScalar(7 * flick); candle.color.set('#ff7a2a').multiplyScalar(5 * (0.8 + 0.2 * Math.sin(clock * 9) * Math.sin(clock * 5.1)));
    // The battery is nearly flat: the lamps stutter and sometimes go out.
    const on = Math.sin(clock * 0.9) > -0.55 ? (Math.sin(clock * 31) * Math.sin(clock * 3.7) > 0.72 ? 0.15 : 1) : 0;
    dying.color.set('#ffe2a8').multiplyScalar(0.05 + 14 * on); beam.power = 9 * on; hazard.color.set('#ff8a10').multiplyScalar(clock % 1.1 < 0.5 ? 8 : 0.1);
  });
}
