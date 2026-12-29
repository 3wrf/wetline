import * as THREE from 'three';
import { patchLit } from '../render/patch.ts';
import { scan } from './assets.ts';
import { instanced, type Placement } from './instancing.ts';
import { box, build, cyl, glow, type Site } from './kit.ts';
import * as tex from './textures.ts';

const STOREY = 3.4, BAY = 2.6;

/**
 * Walls from scanned brick and concrete. Behind each window is a room, traced
 * in the shader: the view ray is intersected with a box the size of the bay, so
 * ceilings, side walls and furniture shift correctly as you pass, with no geometry.
 */
function facade(dense: boolean) {
  const brick = scan('brick'), concrete = scan('concrete');
  return patchLit(new THREE.MeshStandardMaterial({ roughness: 0.85 }), {
    key: `facade${dense}`,
    uniforms: { tBrick: { value: brick.map }, tBrickN: { value: brick.normalMap }, tConcrete: { value: concrete.map } },
    vertexHead: 'attribute float aExtra; varying vec3 vCell; varying vec3 vFace; varying vec3 vFaceW; varying float vSeed;',
    vertex: /* glsl */ `
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vCell = vec3((abs(normal.x) > .5 ? position.z * size.z : position.x * size.x), position.y * size.y, size.y);
      vFace = normal; vFaceW = normalize(mat3(instanceMatrix) * (normal / size)); vSeed = aExtra;`,
    fragmentHead: /* glsl */ `varying vec3 vCell; varying vec3 vFace; varying vec3 vFaceW; varying float vSeed;
      uniform sampler2D tBrick, tBrickN, tConcrete;
      float gWin, gBrick; vec3 gRoom; vec2 gUv;
      float inside(vec2 f, vec4 r, vec2 w){ vec2 a = smoothstep(r.xy - w, r.xy + w, f) * smoothstep(r.zw + w, r.zw - w, f); return a.x * a.y; }`,
    color: /* glsl */ `
      {
        float kind = fract(vSeed * 3.7), y = vCell.y - 1.5, ground = step(y, 4.2), side = step(abs(vFace.y), .5);
        gBrick = step(kind, .55);
        // Bays: narrow windows upstairs, wide glass at street level.
        vec2 bay = mix(vec2(${BAY}, ${STOREY}), vec2(5.2, 4.2), ground), cell = vec2(vCell.x + 100., mix(y - 4.2, y, ground)) / bay, f = fract(cell), id = floor(cell) + ground * 77.;
        vec2 w = fwidth(cell) + .002;
        vec4 hole = mix(mix(vec4(.2, .24, .8, .84), vec4(.1, .3, .9, .88), gBrick * 0. + step(.8, kind)), vec4(.07, .12, .93, .78), ground);
        float open = inside(f, hole, w) * side * step(vCell.y, vCell.z - 1.2) * step(0., y);
        // Frames and a glazing bar, fading out before they alias.
        vec2 g = (f - hole.xy) / (hole.zw - hole.xy), bar = abs(fract(g * vec2(ground > .5 ? 3. : 2., 1.)) - .5) * vec2(1., 1.);
        float frame = max(step(.47, bar.x), step(.465, abs(g.y - .5))) * smoothstep(.12, .04, w.x);
        gWin = open * (1. - frame);

        gUv = vCell.xy / 3.;
        vec3 wall = mix(texture2D(tConcrete, gUv * .7).rgb * vec3(1.05, 1.05, 1.1), texture2D(tBrick, gUv).rgb * mix(vec3(.75), vec3(1.05, .85, .8), fract(vSeed * 9.1)), gBrick);
        wall *= diffuseColor.rgb * 2.1;
        // Rain streaks under sills, grime toward the pavement, a stone band above the shops.
        wall *= .72 + .4 * vnoise(vec2(vCell.x * 2.2, vCell.y * .18) + vSeed) ;
        wall *= .55 + .45 * smoothstep(0., 5., y);
        float band = side * max(step(abs(y - 4.35), .28), step(vCell.z - 1.2, vCell.y));
        wall = mix(wall, texture2D(tConcrete, gUv).rgb * .55, band);
        // The reveal: shadow at the head of each opening and a pale sill below it.
        float sill = side * step(hole.x - .03, f.x) * step(f.x, hole.z + .03) * step(hole.y - .06, f.y) * step(f.y, hole.y) * (1. - ground);
        wall = mix(wall, vec3(.34, .33, .31), sill * smoothstep(.3, .1, w.x));
        wall = mix(wall, vec3(.1), open * frame);
        diffuseColor.rgb = mix(wall, vec3(.01), gWin);

        gRoom = vec3(0.);
        if (gWin > .01) {
          float h = hash21(id + floor(vSeed * 7.)), lit = step(${dense ? '.52' : '.55'}, h);
          if (ground > .5) lit = step(.22, h);
          vec3 tone = mix(mix(vec3(1., .62, .32), vec3(1., .78, .52), fract(h * 31.)), vec3(.7, .85, 1.), step(.84, fract(h * 17.)));
          float power = lit * (.35 + .9 * fract(h * 53.)) * mix(1., 1.5, ground);
          vec3 T = normalize(cross(vec3(0., 1., 0.), vFaceW)); if (abs(vFace.x) > .5 ? vFace.x > 0. : vFace.z < 0.) T = -T;
          vec3 rd = normalize(vWorld - cameraPosition), r = vec3(dot(rd, T), rd.y, max(-dot(rd, vFaceW), .02));
          vec3 room = vec3(bay, 3.6), p = vec3(f * bay, 0.), to = (step(0., r) * room - p) / (r + vec3(1e-5));
          float t = min(to.x, min(to.y, to.z));
          vec3 q = p + r * t, n = q / room;
          vec3 c = t == to.z ? vec3(.55, .5, .46) : t == to.y ? (r.y > 0. ? vec3(.75) : vec3(.24, .17, .12)) : vec3(.5, .47, .44);
          // Furniture against the back wall, a picture, and falloff from the ceiling lamp.
          if (t == to.z) { float u = hash21(vec2(floor(n.x * 4.), h * 90.)); c *= mix(1., .28, step(n.y, .12 + .42 * u)); if (ground > .5) c *= .5 + 1.1 * step(.5, hash21(floor(vec2(n.x * 14., n.y * 6.)) + h * 50.)); }
          c *= 1.3 / (1. + 1.4 * dot(n - vec3(.5, .95, .5), n - vec3(.5, .95, .5)) * 4.);
          if (t == to.y && r.y > 0.) c += vec3(3.) * step(length(n.xz - .5), .14);
          // Some have curtains or blinds drawn.
          float drawn = step(.6, fract(h * 97.)) * (1. - ground);
          c = mix(c, vec3(.5) * (.8 + .2 * sin(f.x * 60.)), drawn * step(.25, abs(g.x - .5) + drawn * .1 * h));
          vec3 far = tone * .42;
          gRoom = mix(c * tone, far, smoothstep(.08, .4, w.x)) * power + vec3(.004, .005, .008) * (1. - lit);
        }
      }`,
    surface: /* glsl */ `
      roughnessFactor = mix(roughnessFactor - .3 * uWetness, .07, gWin);
      if (gBrick > .5 && gWin < .5 && abs(vFace.y) < .5) {
        vec3 b = texture2D(tBrickN, gUv).xyz * 2. - 1.;
        vec3 T = normalize(cross(vec3(0., 1., 0.), vFaceW));
        normal = normalize(normal + mat3(viewMatrix) * (T * b.x + vec3(0., b.y, 0.)) * .8 * smoothstep(90., 20., distance(vWorld, cameraPosition)));
      }`,
    emissive: 'totalEmissiveRadiance += gRoom * gWin * 1.25;',
  });
}

/** Buildings, rooftops, neon signs that colour the street through the light field, and strings of lamps overhead. */
export function city(site: Site) {
  const { ground, track, def, group, rand, lamps, place, startZone, outside, paint, density } = site;
  const dense = def.urban > 0.8, blocks: Placement[] = [], signs: Placement[] = [];
  const tones = ['#8a8480', '#74787e', '#97897a', '#65686d', '#7f7268'].map((c) => new THREE.Color(c)), taken: [number, number, number][] = site.taken.map((t) => [t.x, t.z, t.r]);
  const clear = (x: number, z: number, r: number) => ground.sample(x, z).dist > track.barrier + r + 1.5;
  const add = (x: number, z: number, w: number, d: number, h: number, yaw: number) => {
    const r = Math.hypot(w, d) / 2;
    if (taken.some(([a, b, c]) => Math.hypot(a - x, b - z) < (c + r) * 0.82)) return;
    taken.push([x, z, r]);
    // Whole storeys and whole bays, so windows never meet a corner half-way.
    const W = Math.round(w / BAY / 2) * BAY * 2, D = Math.round(d / BAY / 2) * BAY * 2, H = Math.round((h - 5.7) / STOREY) * STOREY + 6.9;
    blocks.push({ x, y: ground.sample(x, z).height - 1.5, z, yaw, sx: W, sy: H, sz: D, color: tones[Math.floor(rand() * tones.length)], extra: rand() * 50 });
  };
  if (dense) for (const side of [1, -1]) for (let s = 0; s < track.length; s += 9) {
    if (startZone(s) && side === outside) continue;
    const w = 15 + rand() * 12, d = 14 + rand() * 8, p = track.at(s, side * (track.barrier + 4.5 + w / 2));
    // Corners of the footprint must also clear any other stretch of road.
    if (clear(p.x, p.z, w / 2 + 1.5)) add(p.x, p.z, w, d, 11 + rand() ** 2 * 38, p.yaw);
  }
  for (let i = 0; i < (dense ? 240 : 190); i++) {
    const a = rand() * 6.283, far = dense ? 60 + rand() * 380 : 440 + rand() * 300;
    const x = ground.min.x + ground.size / 2 + Math.cos(a) * far, z = ground.min.y + ground.size / 2 + Math.sin(a) * far, w = 18 + rand() * 22;
    if (ground.sample(x, z).dist > track.barrier + w) add(x, z, w, 18 + rand() * 20, 18 + rand() ** 2 * 95, rand() * 6.283);
  }
  group.add(instanced(box(1, 1, 1).translate(0, 0.5, 0), facade(dense), blocks, { cast: false, tile: 220 }));

  // --- Rooftops: parapet, plant, water tanks, masts with warning lights
  const trimMat = patchLit(new THREE.MeshStandardMaterial({ ...scan('concrete'), color: '#8d8a86', roughness: 0.85 }), { key: 'cornice', surface: 'roughnessFactor *= 1. - .3 * uWetness;' });
  const caps = blocks.map((b): Placement => ({ ...b, y: b.y + b.sy!, sx: b.sx! + 0.7, sz: b.sz! + 0.7, sy: 0.55, color: undefined, extra: undefined }));
  group.add(instanced(box(1, 1, 1).translate(0, -0.2, 0), trimMat, caps, { tile: 220 }));
  const units: Placement[] = [], tanks: Placement[] = [], masts: Placement[] = [];
  for (const b of blocks) {
    const c = Math.cos(b.yaw), n = Math.sin(b.yaw), top = b.y + b.sy! + 0.3, on = (u: number, v: number): Placement => { const lx = u * b.sx!, lz = v * b.sz!; return { x: b.x + lx * c + lz * n, y: top, z: b.z - lx * n + lz * c, yaw: b.yaw }; };
    for (let k = 0; k < 3; k++) if (rand() < 0.6) units.push({ ...on(rand() * 0.7 - 0.35, rand() * 0.7 - 0.35), sx: 0.8 + rand() * 0.9 });
    if (rand() < 0.22 && b.sy! < 45) tanks.push(on(rand() * 0.5 - 0.25, rand() * 0.5 - 0.25));
    if (b.sy! > 48) masts.push(on(0, 0));
  }
  group.add(instanced(build([{ g: box(2.2, 1.2, 1.6), at: [0, 0.6, 0], color: '#5e6265' }, { g: cyl(0.5, 0.5, 0.12, 12), at: [0, 1.25, 0], color: '#26282a' }, { g: box(0.4, 0.5, 2.6), at: [1.5, 0.3, 0], color: '#74787a' }]), paint, units, { tile: 220 }));
  group.add(instanced(build([{ g: cyl(1.4, 1.4, 2.4, 14), at: [0, 3.4, 0], color: '#5a4030' }, { g: new THREE.ConeGeometry(1.6, 1, 14), at: [0, 5.1, 0], color: '#3a3533' }, ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => ({ g: cyl(0.08, 0.08, 2.4, 5), at: [x! * 0.85, 1.2, z! * 0.85] as [number, number, number], color: '#2c2d2f' }))]), paint, tanks, { tile: 220 }));
  group.add(instanced(cyl(0.05, 0.22, 11, 6).translate(0, 5.5, 0), paint, masts, { tile: 400 }), instanced(new THREE.SphereGeometry(0.42, 8, 6).translate(0, 11.1, 0), glow('#ff2a1a', 12), masts, { tile: 400, receive: false }));

  // --- Blade signs hang over the pavement and face oncoming drivers
  const colors = ['#ff3b52', '#ffb02e', '#39d7ff', '#ff5bd0', '#7dff8a', '#ffd84a', '#a77bff', '#ff6a3a'];
  for (let s = 20; s < track.length - 10; s += (dense ? 22 : 150) * (0.75 + rand() * 0.5)) {
    const side = rand() < 0.5 ? 1 : -1, row = Math.floor(rand() * tex.SIGNS);
    if (startZone(s) && side === outside) continue;
    const p = place(s, side * (track.barrier + 1.9), { extra: row });
    p.yaw += Math.PI;
    signs.push(p);
    lamps.push({ x: p.x, y: p.y + 5, z: p.z, color: new THREE.Color(colors[row]!), power: 4.4, height: 5.2 });
  }
  const neon = new THREE.ShaderMaterial({
    uniforms: { map: { value: tex.neonAtlas() }, uTime: { value: 0 } }, side: THREE.DoubleSide,
    vertexShader: 'attribute float aExtra; varying vec2 vUv; varying float vRow; varying vec3 vI; void main(){ vUv = uv; vRow = aExtra; vI = instanceMatrix[3].xyz; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform sampler2D map; uniform float uTime; varying vec2 vUv; varying float vRow; varying vec3 vI;
      void main(){
        vec2 q = vec2((vRow + (gl_FrontFacing ? vUv.x : 1. - vUv.x)) / ${tex.SIGNS}., vUv.y);
        // One tube in six is failing.
        float bad = step(.83, fract(vI.x * .371)), f = 1. - bad * step(.92, fract(sin(floor(uTime * 14.) * 12.9 + vI.z) * 43758.5)) * .8;
        gl_FragColor = vec4(texture2D(map, q).rgb * 6.5 * f + .003, 1.);
      }`,
  });
  neon.onBeforeRender = () => { neon.uniforms.uTime!.value = performance.now() / 1000; };
  group.add(instanced(new THREE.PlaneGeometry(1.35, 5.4).translate(0, 5.2, 0.1), neon, signs, { receive: false }));
  group.add(instanced(build([{ g: cyl(0.08, 0.1, 8.2, 6), at: [0.85, 4.1, 0], color: '#2a2c2e' }, { g: box(1.5, 5.55, 0.14), at: [0, 5.2, 0], color: '#0c0d0e' }, { g: box(1.0, 0.09, 0.09), at: [0.4, 7.6, 0], color: '#2a2c2e' }]), paint, signs.map(({ extra: _, ...p }) => p), { cast: true }));
  if (!dense) return;

  // --- Lantern strings sagging across the street
  const bulbs: Placement[] = [], cables: THREE.BufferGeometry[] = [], posts: Placement[] = [], shades = ['#ffb45a', '#ff6a5a', '#ffd08a'].map((c) => new THREE.Color(c).multiplyScalar(7));
  for (let s = 95; s < track.length - 60; s += 58 + rand() * 40) for (let k = 0; k < 3; k++) {
    const at = s + k * 7, a = track.at(at, track.barrier + 1.4), b = track.at(at + 3, -track.barrier - 1.4), n = 13, pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push(new THREE.Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + 7.6 - 4 * 1.3 * t * (1 - t), a.z + (b.z - a.z) * t)); }
    cables.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.018, 3));
    pts.slice(1, -1).forEach((p, i) => bulbs.push({ x: p.x, y: p.y - 0.16, z: p.z, yaw: 0, sx: 1, color: shades[(i + k) % 3] }));
    posts.push({ x: a.x, y: a.y, z: a.z, yaw: a.yaw }, { x: b.x, y: b.y, z: b.z, yaw: b.yaw });
    const mid = track.at(at, 0);
    lamps.push({ x: mid.x, y: mid.y + 6, z: mid.z, color: new THREE.Color('#ff9a50'), power: 1.5, height: 6 });
  }
  for (const g of cables) group.add(new THREE.Mesh(g, paintedBlack));
  group.add(instanced(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ toneMapped: false }), bulbs, { receive: false, tile: 120 }));
  group.add(instanced(cyl(0.05, 0.08, 7.8, 6).translate(0, 3.9, 0), paint, posts.map((p) => ({ ...p, color: new THREE.Color('#2a2c2e') })), { tile: 160 }));

  // --- The old foundry: stacks over the rooftops, banded and lit from below, with steam drifting off
  const cx = ground.min.x + ground.size / 2, cz = ground.min.y + ground.size / 2, stacks: Placement[] = [], steam: Placement[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (Math.floor(i / 3) / 3) * 6.283 + 0.6, r = 250 + (i % 3) * 20, x = cx + Math.cos(a) * r + (i % 3) * 14, z = cz + Math.sin(a) * r;
    if (ground.sample(x, z).dist < track.barrier + 16) continue;
    const sy = 1 + rand() * 0.25;
    stacks.push({ x, y: -1, z, yaw: 0, sx: 1, sy });
    for (let k = 0; k < Math.round(14 * density) + 4; k++) steam.push({ x, y: 74 * sy, z, yaw: 0, sx: 1, extra: k + rand() });
  }
  group.add(instanced(build([{ g: cyl(2.4, 4.2, 74, 20), at: [0, 37, 0], color: '#5b3a30' }, { g: cyl(2.75, 2.8, 3, 20), at: [0, 72, 0], color: '#c9c3b8' }, { g: cyl(3.0, 3.05, 3, 20), at: [0, 62, 0], color: '#8a1f1a' }]), paint, stacks));
  group.add(instanced(new THREE.TorusGeometry(2.95, 0.16, 5, 24).rotateX(Math.PI / 2).translate(0, 66, 0), glow('#ff3a20', 9), stacks, { receive: false }));
  const cloud = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute float aExtra; varying vec2 vUv; varying float vAge; uniform float uTime;
      void main(){ vUv = uv; vAge = fract(aExtra / 18. + uTime * .022); vec4 c = viewMatrix * vec4(instanceMatrix[3].xyz + vec3(vAge * 70. + sin(aExtra * 7.) * 6. * vAge, vAge * 34., vAge * 26. + cos(aExtra * 5.) * 6. * vAge), 1.);
        c.xy += (uv - .5) * (7. + vAge * 46.); gl_Position = projectionMatrix * c; }`,
    fragmentShader: 'varying vec2 vUv; varying float vAge; void main(){ float d = length(vUv - .5) * 2.; float a = smoothstep(1., 0., d); a *= a * .2 * smoothstep(0., .06, vAge) * (1. - vAge); gl_FragColor = vec4(mix(vec3(.2, .1, .08), vec3(.05, .045, .07), vAge) * 1.3, a); }',
  });
  cloud.onBeforeRender = () => { cloud.uniforms.uTime!.value = performance.now() / 1000; };
  const puffs = instanced(new THREE.PlaneGeometry(1, 1), cloud, steam, { receive: false, tile: 1000 });
  puffs.traverse((o) => { o.frustumCulled = false; });
  group.add(puffs);
}
const paintedBlack = new THREE.MeshBasicMaterial({ color: '#050506' });
