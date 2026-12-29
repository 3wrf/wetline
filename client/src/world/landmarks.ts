import * as THREE from 'three';
import { mulberry32, smoothstep } from '@shared/math.ts';
import { patchLit } from '../render/patch.ts';
import { scan } from './assets.ts';
import { instanced, type Placement } from './instancing.ts';
import { box, build, cyl, glow, type Part, type Site } from './kit.ts';

/** Ridges on the horizon, so the world never just stops. */
export function mountains(site: Site) {
  const { ground, def, group } = site;
  if (def.urban > 0.8) return;
  const alpine = def.urban === 0, r = mulberry32(def.seed + 5), amp = def.id === 'frosthorn' ? 900 : def.free ? 680 : def.haunted ? 190 : alpine ? 330 : 95, cx = ground.min.x + ground.size / 2, cz = ground.min.y + ground.size / 2;
  const phase = Array.from({ length: 40 }, () => r() * 6.283);
  /** Sums of folded sines round the ring make sharp crests that join up seamlessly. */
  const ridge = (a: number, k0: number) => { let v = 0, w = 1, t = 0; for (let i = 0; i < 6; i++) { v += (1 - Math.abs(Math.sin(a * (k0 * 2 ** i) / 2 + phase[i + k0]!))) * w; t += w; w *= 0.5; } return v / t; };
  const grand = def.id === 'frosthorn' || !!def.free, N = def.id === 'frosthorn' || def.free ? 460 : 300, R = def.id === 'frosthorn' || def.free ? 80 : 26, r0 = ground.size / 2 + 330, r1 = Math.max(2050, r0 + 1500), pos: number[] = [], index: number[] = [];
  for (let j = 0; j <= R; j++) for (let i = 0; i <= N; i++) {
    const a = ((i % N) / N) * 6.283185, t = j / R, rad = r0 + (r1 - r0) * t ** 1.25;
    const near = ridge(a, 5) * Math.exp(-(((t - 0.33) / 0.17) ** 2)) * 0.5, far = ridge(a + t * (grand ? 0.45 : 0.2), 7) ** (grand ? 2.1 : 1.2) * (grand ? 1.5 : 1) * smoothstep(0.35, 0.85, t), rough = grand ? (ridge(a * 2 + t * 5, 11) - 0.5) * 0.34 * smoothstep(0.1, 0.45, t) + (ridge(a * 5 - t * 11, 13) - 0.5) * 0.12 * smoothstep(0.1, 0.4, t) : ridge(a * 1 + t * 3, 9) * 0.1 * smoothstep(0, 0.3, t);
    pos.push(cx + Math.cos(a) * rad, (def.free ? 6 : -14) + amp * (near + far + rough) , cz + Math.sin(a) * rad);
    if (j < R && i < N) { const v = j * (N + 1) + i; index.push(v, v + 1, v + N + 1, v + 1, v + N + 2, v + N + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const rock = scan('rock'), forest = scan('forest');
  const mat = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide }), {
    key: `mountain${alpine}${!!def.free}`, uniforms: { tRock: { value: rock.map }, tForest: { value: forest.map } }, fragmentHead: 'uniform sampler2D tRock, tForest;',
    color: /* glsl */ `{
      vec3 n = inverseTransformDirection(normalize(vNormal), viewMatrix); if (n.y < 0.) n = -n;
      vec3 stone = texture2D(tRock, vWorld.xz / 160.).rgb * .55 + texture2D(tRock, vec2(vWorld.x + vWorld.z, vWorld.y) / 90.).rgb * .45;
      // Dark conifer forest low down, bare rock where steep or high, snow on what is left.
      float trees = smoothstep(.62, .8, n.y + (vnoise(vWorld.xz * .02) - .5) * .3) * smoothstep(${alpine ? '190., 110.' : '400., 300.'}, vWorld.y + 60. * vnoise(vWorld.xz * .012));
      vec3 wood = mix(vec3(.022, .036, .022), vec3(.05, .066, .034), vnoise(vWorld.xz * .15)) * (.6 + .8 * vnoise(vWorld.xz * .6));
      diffuseColor.rgb = mix(stone * .5, wood, trees);
      float sheer = smoothstep(.45, .68, n.y + (vnoise(vWorld.xz * .05) - .5) * .3 + (vnoise(vWorld.xz * .013 + vWorld.y * .01) - .5) * .25);
      if (uSeason.y > 0. || uSeason.z > 0.) diffuseColor.rgb = mix(diffuseColor.rgb, wood.g * mix(vec3(1.), mix(vec3(5., 2., .5), vec3(4., 3., .6), vnoise(vWorld.xz * .3)), uSeason.y) + uSeason.z * vec3(.012, .03, .004), trees * step(.45, vnoise(vWorld.xz * .035)) * max(uSeason.y, uSeason.z));
      ${alpine ? 'float snow = smoothstep(195., 245., vWorld.y + 330. * uSeason.x + 50. * vnoise(vWorld.xz * .02)) * smoothstep(.5, .72, n.y + .15 * vnoise(vWorld.xz * .05)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.8, .85, .93), max(snow, uSeason.x * smoothstep(.5, .66, n.y + (vnoise(vec2(vWorld.x + vWorld.z, vWorld.y * .35) * .06) - .5) * .28 + (vnoise(vWorld.xz * .11) - .5) * .12) * mix(1., .55 + .45 * vnoise(vWorld.xz * .5), trees))); ' : ''}
    }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  group.add(mesh);
}

/** Something to look for on each lap. */
export function landmarks(site: Site): ((dt: number) => void) | null {
  const { ground, track, def, group, lamps, rand, paint, startZone } = site;
  if (def.id === 'harrow') {
    // An observation wheel behind the far corners, its rim running with light.
    const best = { x: 0, z: 0, d: 0 };
    for (let i = 0; i < 400; i++) {
      const p = track.at(rand() * track.length, (rand() < 0.5 ? 1 : -1) * (50 + rand() * 40)), d = ground.sample(p.x, p.z).dist, from = track.at(0, 0), away = Math.hypot(p.x - from.x, p.z - from.z);
      if (d > 44 && d + away * 0.12 > best.d) Object.assign(best, { x: p.x, z: p.z, d: d + away * 0.12 });
    }
    const y = ground.sample(best.x, best.z).height, R = 27, H = 31, look = track.at(track.locate(best.x, best.z, -1, { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 }).s, 0), root = new THREE.Group(), wheel = new THREE.Group();
    root.position.set(best.x, y, best.z);
    root.rotation.y = Math.atan2(look.x - best.x, look.z - best.z) + 0.5;
    wheel.position.y = H;
    const steel = '#aeb4ba', spokes = 24;
    wheel.add(new THREE.Mesh(build([
      ...[-1.1, 1.1].flatMap((z) => [{ g: new THREE.TorusGeometry(R, 0.17, 6, 96), at: [0, 0, z] as [number, number, number], color: steel }, { g: new THREE.TorusGeometry(R - 2.4, 0.11, 5, 96), at: [0, 0, z] as [number, number, number], color: steel }]),
      ...Array.from({ length: spokes }, (_, i) => ({ g: new THREE.CylinderGeometry(0.05, 0.05, R, 4).translate(0, R / 2, i % 2 ? 0.8 : -0.8).rotateZ((i / spokes) * 6.283), color: steel })),
      { g: cyl(1.1, 1.1, 3.4, 16), rot: [Math.PI / 2, 0, 0], color: '#d8dade' },
    ]), paint));
    const rim = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } }, vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float uTime; varying vec2 vP; void main(){ float a = atan(vP.y, vP.x) / 6.28318, r = length(vP);
        vec3 c = .5 + .5 * cos(6.28318 * (a * 2. + uTime * .06 + r * .02 + vec3(0., .36, .7)));
        gl_FragColor = vec4(mix(c, vec3(1., .8, .55), .3) * (2.6 + 3.4 * smoothstep(.6, 1., sin(a * 6.28318 * 12. - uTime * 2.4))), 1.); }`,
    });
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(R + 0.25, 0.11, 5, 120), rim));
    for (let i = 0; i < spokes / 2; i++) wheel.add(new THREE.Mesh(new THREE.BoxGeometry(0.09, R - 3, 0.09).translate(0, R / 2 + 0.6, 0).rotateZ((i / (spokes / 2)) * 6.283), rim));
    const pods: THREE.Object3D[] = [], podG = build([{ g: new THREE.SphereGeometry(1.25, 14, 10).scale(1, 0.95, 1.35), at: [0, -1.5, 0], color: '#e4e2dc' }, { g: box(0.12, 1.4, 2.4), at: [0, -0.4, 0], color: '#54585c' }]), glassG = new THREE.SphereGeometry(1.28, 14, 5, 0, 6.283, 1.05, 0.7).scale(1, 0.95, 1.35).translate(0, -1.5, 0), glassM = glow('#ffd9a0', 3);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283, o = new THREE.Group(); o.position.set(Math.cos(a) * R, Math.sin(a) * R, 0); o.add(new THREE.Mesh(podG, paint), new THREE.Mesh(glassG, glassM)); wheel.add(o); pods.push(o); }
    const legs = new THREE.Mesh(build([-1, 1].flatMap((s) => [-1, 1].map((k): Part => ({ g: new THREE.CylinderGeometry(0.4, 0.6, Math.hypot(H, 12), 8).rotateZ(k * Math.atan2(12, H)).translate(k * 6, H / 2, s * 2.6), color: '#d8dade' }))).concat([{ g: box(32, 1.6, 12).translate(0, 0.4, 0), color: '#6b6e70' }])), paint);
    legs.castShadow = true;
    root.add(wheel, legs);
    group.add(root);
    lamps.push({ x: best.x, y: y + 12, z: best.z, color: new THREE.Color('#ff9ad0'), power: 1.6, height: 14 });
    return (dt) => { wheel.rotation.z += dt * 0.035; rim.uniforms.uTime!.value += dt; for (const p of pods) p.rotation.z = -wheel.rotation.z; };
  }
  if (def.id === 'cinder' || def.id === 'frosthorn' || def.free) {
    // Log cabins with their lamps lit, set back among the pines.
    const cabins: Placement[] = [], smoke: Placement[] = [];
    for (let s = 60; s < track.length && cabins.length < (def.free ? 22 : 9); s += 40) {
      const side = rand() < 0.5 ? 1 : -1, p = track.at(s + rand() * 30, side * (track.barrier + (def.free ? 34 : 15) + rand() * (def.free ? 60 : 9))), g = ground.sample(p.x, p.z);
      if ((!def.free && startZone(s)) || (track.terrain.lake && g.height < track.terrain.lake.level + 4) || (track.tunnel && s > track.tunnel[0] - 60 && s < track.tunnel[1] + 60) || g.dist < track.barrier + 12 || site.taken.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < t.r + 7) || Math.abs(ground.sample(p.x + 6, p.z).height - ground.sample(p.x - 6, p.z).height) > 4) continue;
      s += def.free ? 330 : 150;
      if (def.free) site.trunks.push({ x: p.x, z: p.z, r: 5 });
      cabins.push({ x: p.x, y: g.height, z: p.z, yaw: p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2) + (rand() - 0.5) * 0.6 });
      lamps.push({ x: p.x, y: g.height + 3, z: p.z, color: new THREE.Color('#ffb060'), power: 3, height: 4 });
      for (let k = 0; k < 7; k++) smoke.push({ x: p.x, y: g.height + 7, z: p.z, yaw: 0, sx: 1, extra: k + rand() });
    }
    const roof = (s: number) => ({ g: box(8.6, 0.2, 4.4).rotateX(s * 0.68).translate(0, 4.75, s * 1.75), color: '#2b2a2c' });
    const gable = new THREE.ExtrudeGeometry(new THREE.Shape([[-3, 0], [3, 0], [0, 2.4]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 7, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-3.5, 3.3, 0);
    group.add(instanced(build([
      ...Array.from({ length: 9 }, (_, i) => [-3, 3].map((z) => ({ g: cyl(0.21, 0.21, 7.6, 8).rotateZ(Math.PI / 2).translate(0, 0.2 + i * 0.38, z), color: i % 2 ? '#5a3a22' : '#674329' }))).flat(),
      ...Array.from({ length: 9 }, (_, i) => [-3.5, 3.5].map((x) => ({ g: cyl(0.21, 0.21, 6.6, 8).rotateX(Math.PI / 2).translate(x, 0.38 + i * 0.38, 0), color: i % 2 ? '#674329' : '#5a3a22' }))).flat(),
      { g: gable, color: '#54361f' }, roof(1), roof(-1), { g: box(0.9, 4.4, 0.9), at: [2.2, 4.4, -1], color: '#6d6862' }, { g: box(8, 0.3, 2.2), at: [0, 0.05, 4.2], color: '#4a3220' }, { g: box(1.1, 2.1, 0.12), at: [0, 1.25, 3.26], color: '#2e1c10' },
      ...[-3.7, 3.7].map((x) => ({ g: cyl(0.1, 0.1, 2.9, 6), at: [x, 1.4, 5.1] as [number, number, number], color: '#4a3220' })), { g: box(8, 0.14, 2.4).rotateX(0.2), at: [0, 3.0, 4.3], color: '#2b2a2c' },
    ]), paint, cabins, { cast: true, tile: 300 }));
    group.add(instanced(build([{ g: box(1.3, 1.0, 0.1), at: [-2, 1.7, 3.26] }, { g: box(1.3, 1.0, 0.1), at: [2, 1.7, 3.26] }, { g: box(0.1, 1.0, 1.3), at: [3.75, 1.7, 0] }, { g: box(0.1, 1.0, 1.3), at: [-3.75, 1.7, 0] }]), glow('#ffa850', 5), cabins, { receive: false, tile: 300 }));

    // Split-rail fence through the open stretches, and fireflies where it is darkest.
    const rails: Placement[] = [];
    if (!def.free) for (let s = 0; s < track.length; s += 3) if (Math.sin(s * 0.013) > 0.25) for (const side of [1, -1]) { const p = track.at(s, side * (track.barrier + 3.4)), g = ground.sample(p.x, p.z); if (g.dist > track.barrier + 2.4) rails.push({ x: p.x, y: g.height, z: p.z, yaw: p.yaw }); }
    group.add(instanced(build([{ g: cyl(0.08, 0.1, 1.4, 6), at: [0, 0.6, 0], color: '#5b4632' }, { g: box(0.07, 0.12, 3.1), at: [0, 1.05, 1.5], color: '#6d553d' }, { g: box(0.07, 0.12, 3.1), at: [0, 0.6, 1.5], color: '#644d37' }]), paint, rails, { cast: true, tile: 150 }));
    const wisp = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float aExtra; varying vec2 vUv; varying float vAge; uniform float uTime;
        void main(){ vUv = uv; vAge = fract(aExtra / 7. + uTime * .05); vec4 c = viewMatrix * vec4(instanceMatrix[3].xyz + vec3(vAge * 9. + sin(aExtra * 7. + vAge * 4.) * 1.2, vAge * 15., vAge * 4.), 1.); c.xy += (uv - .5) * (1.2 + vAge * 7.); gl_Position = projectionMatrix * c; }`,
      fragmentShader: 'varying vec2 vUv; varying float vAge; void main(){ float a = smoothstep(1., 0., length(vUv - .5) * 2.); gl_FragColor = vec4(vec3(.42, .38, .4), a * a * .22 * smoothstep(0., .1, vAge) * (1. - vAge)); }',
    });
    const puffs = instanced(new THREE.PlaneGeometry(1, 1), wisp, smoke, { receive: false, tile: 300 });
    puffs.traverse((o) => { o.frustumCulled = false; });
    group.add(puffs);
    return (dt) => { wisp.uniforms.uTime!.value += dt; };
  }
  return null;
}

/** Catch fencing on posts above the barrier, leaning in at the top. */
export function fences(site: Site) {
  const { track, group, def, startZone, place } = site, spans: Placement[] = [], seg = 2;
  if (def.urban === 0) return;
  for (const side of [1, -1]) for (let i = 0; i < track.count; i += seg) {
    const s = (i + seg / 2) * track.step, k = track.curvature[(i + 1) % track.count]!, sweep = Math.floor(i / 60) % 4 < (def.urban > 0.8 ? 3 : 1);
    if (!startZone(s) && !(sweep || (Math.abs(k) > 0.01 && Math.sign(k) !== side))) continue;
    const p = place(s, side * (track.barrier + 0.42), { sz: seg * track.step * (1 - k * side * track.barrier) + 0.04 });
    if (side < 0) p.yaw += Math.PI;
    spans.push({ ...p, sx: 1, sy: 1 });
  }
  const mesh = new THREE.PlaneGeometry(1, 1, 1, 6).rotateY(-Math.PI / 2), p = mesh.getAttribute('position');
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) + 0.5; p.setXYZ(i, -(Math.max(0, t - 0.72) ** 1.5) * 4.2, 1 + t * 2.7, p.getZ(i)); }
  mesh.computeVertexNormals();
  const wire = patchLit(new THREE.MeshStandardMaterial({ color: '#8d9296', metalness: 0.8, roughness: 0.4, side: THREE.DoubleSide, alphaToCoverage: true, transparent: false }), {
    key: 'fence', vertexHead: 'varying vec2 vMesh;', vertex: 'vMesh = vec2(position.z * length(instanceMatrix[2].xyz), position.y);', fragmentHead: 'varying vec2 vMesh;',
    color: /* glsl */ `{
      vec2 p = vec2(vMesh.x + vMesh.y, vMesh.x - vMesh.y) * 9., d = abs(fract(p) - .5), w = fwidth(p);
      float line = max(smoothstep(.43 - w.x, .47, d.x), smoothstep(.43 - w.y, .47, d.y)), fade = smoothstep(.25, .9, max(w.x, w.y));
      float cable = smoothstep(.03, .012, abs(fract(vMesh.y / .9 + .1) - .5) * .9);
      diffuseColor.a = max(mix(line, .14, fade), cable * (1. - fade * .6));
      if (diffuseColor.a < .06) discard;
    }`,
  });
  group.add(instanced(mesh, wire, spans, { tile: 110 }));
  group.add(instanced(build([{ g: box(0.09, 3.0, 0.09), at: [0.04, 1.5, 0], color: '#5b6064' }, { g: box(0.08, 0.95, 0.08).rotateZ(0.75), at: [-0.26, 3.32, 0], color: '#5b6064' }]), site.paint, spans.filter((_, i) => i % 2 === 0).map(({ sz: _, sx: __, sy: ___, ...q }) => q), { tile: 110, cast: true }));
}
