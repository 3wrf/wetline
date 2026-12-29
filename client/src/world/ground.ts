import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { smoothstep } from '@shared/math.ts';
import { START_S, type Track } from '@shared/track/track.ts';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { NO_REFLECT, REFLECTION_GLSL } from '../render/planarReflection.ts';
import { scan } from './assets.ts';

/** Terrain queries as the scenery builders use them. */
export class Ground {
  readonly min: THREE.Vector2;
  readonly size: number;
  constructor(readonly track: Track) { const t = track.terrain; this.min = new THREE.Vector2(t.minX, t.minZ); this.size = t.size; }
  sample(x: number, z: number) { return this.track.terrain.sample(x, z); }
}

/** A strip along the road between samples `from` and `to`, with columns at the given sideways offsets. */
export const ribbon = (track: Track, cols: readonly number[], drop: (lat: number, x: number, z: number, y: number) => number, from = 0, to = track.count) => {
  const count = track.count, n = to - from, w = cols.length, L = track.length;
  const pos = new Float32Array((n + 1) * w * 3), nor = new Float32Array((n + 1) * w * 3), uv = new Float32Array((n + 1) * w * 2), aTrack = new Float32Array((n + 1) * w * 4);
  const index: number[] = [];
  const tile = Math.round(L / 2.6) / L; // whole number of tiles, so the seam at the lap join is invisible
  for (let i = 0; i <= n; i++) {
    const j = i + from, k = j % count, tx = track.tx[k]!, tz = track.tz[k]!, g = track.grade[k]!, m = Math.hypot(1, g);
    cols.forEach((lat, c) => {
      const v = i * w + c;
      const x = track.px[k]! + tz * lat, z = track.pz[k]! - tx * lat;
      pos.set([x, track.py[k]! - drop(lat, x, z, track.py[k]!), z], v * 3);
      nor.set([(-tx * g) / m, 1 / m, (-tz * g) / m], v * 3);
      uv.set([lat / 2.6, j * track.step * tile], v * 2);
      aTrack.set([lat, j * track.step, track.line[k]!, track.curvature[k]!], v * 4);
      if (i < n && c < w - 1) index.push(v, v + w, v + 1, v + 1, v + w, v + w + 1);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aTrack', new THREE.BufferAttribute(aTrack, 4));
  g.setIndex(index);
  // Winding depends on column order; make sure faces look up.
  const e = new THREE.Vector3().fromArray(pos, w * 3).sub(new THREE.Vector3().fromArray(pos, 0));
  const f = new THREE.Vector3().fromArray(pos, 3).sub(new THREE.Vector3().fromArray(pos, 0));
  if (e.cross(f).y < 0) { for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1]!, index[i]!]; g.setIndex(index); }
  return g;
};
/** The loop in lengths short enough to be left out when off screen. `skip` leaves gaps. */
const lengths = (track: Track, skip: readonly (readonly [number, number])[] = []) => {
  const out: [number, number][] = [], free = (i: number) => !skip.some(([a, b]) => i * track.step >= a && i * track.step < b);
  for (let i = 0, from = -1; i <= track.count; i++) {
    const on = i < track.count && free(i);
    if (from >= 0 && (!on || i - from >= 150)) { out.push([from, i]); from = -1; }
    if (on && from < 0) from = i;
  }
  return out;
};

/** Racing surface: PBR asphalt with painted markings, standing water and planar reflections. */
export function buildRoad(track: Track): THREE.Group {
  const hw = track.halfWidth, e = hw + 1;
  const base = scan('asphalt'), worn = scan('cracked'), ice = scan('icyroad'), snowy = scan('snow');
  const mat = patchLit(new THREE.MeshStandardMaterial({ ...base, metalness: 0, normalScale: new THREE.Vector2(1.3, 1.3) }), {
    key: 'road',
    uniforms: {
      uReflection: G.uReflection, uReflectionMatrix: G.uReflectionMatrix, uReflectionPlane: G.uReflectionPlane,
      tWorn: { value: worn.map }, tWornN: { value: worn.normalMap }, uHalfWidth: { value: hw }, uStart: { value: START_S }, uStreet: { value: track.def.urban > 0.8 ? 1 : 0 }, uOpen: { value: track.def.free ? 1 : 0 },
      tIce: { value: ice.map }, tSnow: { value: snowy.map }, tSnowN: { value: snowy.normalMap },
    },
    vertexHead: 'attribute vec4 aTrack; varying vec4 vTrack;',
    vertex: 'vTrack = aTrack;',
    fragmentHead: /* glsl */ `
      varying vec4 vTrack;
      uniform float uHalfWidth, uStart, uStreet, uOpen;
      uniform sampler2D tWorn, tWornN, tIce, tSnow, tSnowN; float gSnow;
      float gPuddle, gPaint, gWorn, gGrit; vec2 gWornUv;
      ${REFLECTION_GLSL}
      float band(float x, float a, float b){ float w = fwidth(x) + 1e-4; return smoothstep(a - w, a + w, x) * (1. - smoothstep(b - w, b + w, x)); }
      /** Expanding rings where drops land. Returns a slope. */
      vec2 ripples(vec2 p, float t){
        vec2 sum = vec2(0.);
        for (int k = 0; k < 2; k++) {
          vec2 q = p * (1. + float(k) * .7) + float(k) * 13.7, id = floor(q);
          float r = hash21(id), age = fract(t * 1.3 + r);
          vec2 c = fract(q) - .5 - (vec2(hash21(id + 3.1), hash21(id + 8.3)) - .5) * .5;
          float d = length(c), ring = sin((d - age * .5) * 48.) * smoothstep(.09, 0., abs(d - age * .5)) * (1. - age);
          sum += c / max(d, .01) * ring;
        }
        return sum;
      }`,
    color: /* glsl */ `
      {
        float lat = vTrack.x, s = vTrack.y, a = abs(lat);
        // Two scales of the same scan, mixed by noise, hide the repeat.
        vec3 again = texture2D(map, vMapUv.yx * .37 + .31).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, again, smoothstep(.35, .65, vnoise(vWorld.xz * .21))) * .4;
        gGrit = diffuseColor.g * 2.;
        // Older, cracked surface shows through in stretches, more on the street circuit.
        gWornUv = vMapUv * .62; gWorn = smoothstep(.52, .66, fbm2(vWorld.xz * .035 + 11.) + uStreet * .1);
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tWorn, gWornUv).rgb * 1.15, gWorn);
        // Resurfaced strips and square repairs, each with a tar seam.
        vec2 lot = vec2(floor(s / 23.), step(0., lat)); float patched = step(.72, hash21(lot + 5.)), from = 23. * (lot.x + .2 + .3 * hash21(lot)), wide = 1.4 + 2.2 * hash21(lot + 2.), at0 = (hash21(lot + 9.) * .5 + .2) * uHalfWidth;
        vec2 e = vec2(abs(s - from - 3.) - (2. + 4. * hash21(lot + 1.)), abs(a - at0) - wide * .5); float rim = max(e.x, e.y);
        diffuseColor.rgb *= mix(1., .86, patched * smoothstep(.02, -.02, rim));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), patched * smoothstep(.035, .015, abs(rim)) * .6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.014), smoothstep(.03, .012, abs(lat + .02 * sin(s * .7))) * .7 * (1. - uStreet) * (1. - uOpen));
        // Broad variation, then a dark rubbered-in racing line with separate tyre streaks, heaviest where cars brake and turn.
        diffuseColor.rgb *= .74 + .5 * fbm2(vWorld.xz * .07);
        float off = lat - vTrack.z, load = .55 + .45 * smoothstep(.002, .012, abs(vTrack.w));
        diffuseColor.rgb *= 1. - .4 * load * exp(-pow(off / 1.6, 2.));
        float streak = smoothstep(.55, .8, vnoise(vec2(lat * 7., s * .035))) * smoothstep(.2, .6, vnoise(vec2(lat * 2. + 9., s * .02)));
        diffuseColor.rgb *= 1. - .5 * load * streak * exp(-pow(off / 3., 2.));
        float wear = smoothstep(.2, .5, vnoise(vWorld.xz * 5.) * .6 + vnoise(vWorld.xz * 1.1) * .5) * smoothstep(.1, .3, gGrit + .1);
        float paint = band(a, uHalfWidth - .4, uHalfWidth - .22) * mix(1., .8, uOpen);
        // A country road: long dashes down the middle, a full line through bends.
        paint = max(paint, uOpen * band(a, 0., .06) * max(step(fract(s / 12.), .42), smoothstep(.0035, .0045, abs(vTrack.w))));
        paint = max(paint, uStreet * band(a, 0., .07) * step(fract(s / 9.), .45));
        // Grid boxes.
        if (uOpen < .5) for (int k = 0; k < 8; k++) {
          float at = uStart - 6. - float(k) * 7.5 + 2.7, side = mod(float(k), 2.) < .5 ? 2.6 : -2.6;
          float x = abs(lat - side);
          paint = max(paint, band(s, at, at + .16) * (1. - step(1.3, x)));
          paint = max(paint, band(s, at - 1.1, at + .16) * band(x, 1.16, 1.3));
        }
        vec3 paintC = vec3(.72);
        float line = step(uStart, s) * step(s, uStart + 1.6) * step(a, uHalfWidth - .4) * (1. - uOpen);
        paintC = mix(paintC, vec3(mod(floor((s - uStart) / .8) + floor(lat / .8), 2.) * .74 + .02), line);
        paint = max(paint, line);
        gPaint = paint * mix(.55, 1., wear);
        diffuseColor.rgb = mix(diffuseColor.rgb, paintC, gPaint);
        // Kerbs, through corners only.
        float kerb = (1. - uOpen) * smoothstep(.006, .009, abs(vTrack.w)) * step(uHalfWidth - .05, a);
        vec3 kc = mod(floor(s / 1.5), 2.) < .5 ? vec3(.42, .03, .03) : vec3(.68);
        diffuseColor.rgb = mix(diffuseColor.rgb, kc * (.7 + .3 * wear), kerb);
        gPaint = max(gPaint, kerb);
        // Winter: snow blown in from the verges and left between the wheel tracks, thin and grey where it is driven on.
        gSnow = 0.;
        if (uSeason.x > .01) {
          float open = uSeason.x * (1. - underground(vWorld)), drift = fbm2(vec2(lat * .5, s * .045) + 3.) * .65 + vnoise(vWorld.xz * .9) * .35, lane = uOpen > .5 ? abs(a - uHalfWidth * .5) : abs(lat - vTrack.z) * .8;
          float tracks = min(abs(lane - .85), 1.6), keep = smoothstep(.15, .85, tracks) * .26 + smoothstep(.6, 1., a / uHalfWidth) * .5;
          float dust = smoothstep(.62, .3, abs(drift - .5) * 2.) * .28;
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tIce, vMapUv * .5).rgb * .8, open * (.35 + dust));
          gSnow = open * smoothstep(.52, .74, drift + keep - .17 + (vnoise(vWorld.xz * 7.) - .5) * .16);
          vec3 fresh = texture2D(tSnow, vMapUv * .8).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.46, .49, .54), vec3(.82, .86, .92), smoothstep(.3, 1., gSnow)) * (.6 + .5 * fresh.g), gSnow);
          gPaint *= 1. - gSnow;
        }
        // Dry leaves gather at the edges in autumn.
        float leaf = 0.;
        if (uSeason.y > 0.) {
          float thick = uSeason.y * (1. - underground(vWorld)) * smoothstep(.42, 1., vnoise(vWorld.xz * .8) * .4 + vnoise(vWorld.xz * 3.1) * .22 + smoothstep(.5, 1.05, a / uHalfWidth) * .5);
          vec3 tint = vec3(.27, .12, .026);
          float blur = smoothstep(.25, .8, fwidth(vWorld.x * 7.) + fwidth(vWorld.z * 7.));
          for (int k = 0; k < 2; k++) {
            // One leaf to a cell, each lying its own way; two layers hide the grid.
            vec2 q = mat2(.8, .6, -.6, .8) * vWorld.xz * (7. - float(k) * 1.7) + float(k) * 17.3, id = floor(q);
            float h = hash21(id), t = h * 6.283, sn = sin(t), cs = cos(t);
            vec2 f = mat2(cs, sn, -sn, cs) * (fract(q) - .5 - (vec2(hash21(id + 5.), hash21(id + 9.)) - .5) * .3);
            float on = smoothstep(.05, -.03, length(vec2(f.x, f.y * (2. + 1.4 * abs(f.x)))) - .33) * step(hash21(id + 31.), thick);
            tint = mix(tint, mix(vec3(.24, .07, .016), vec3(.42, .24, .04), hash21(id + 13.)) * (1. - .45 * smoothstep(.03, .0, abs(f.y))), on);
            leaf = max(leaf, on);
          }
          leaf = mix(leaf, thick * .55, blur);
          diffuseColor.rgb = mix(diffuseColor.rgb, tint, leaf);
        }
        gPaint *= 1. - leaf;
      }`,
    surface: /* glsl */ `
      {
        vec3 flatN = nonPerturbedNormal;
        float low = fbm2(vWorld.xz * .13 + 4.) * .8 + smoothstep(.45, 1., abs(vTrack.x) / uHalfWidth) * .16;
        float grit = gGrit;
        // Painted lines fill the texture; the worn surface brings its own relief.
        normal = normalize(mix(normal, tbn * ((texture2D(tWornN, gWornUv).xyz * 2. - 1.) * vec3(1.2, 1.2, 1.)), gWorn));
        normal = normalize(mix(normal, flatN, gPaint * .45));
        roughnessFactor = clamp(roughnessFactor * 1.1, .55, 1.);
        gPuddle = smoothstep(0., .07, low - grit * .1 - mix(.95, .36, uWetness)) * step(.01, uWetness);
        float film = uWetness * .85;
        diffuseColor.rgb *= mix(1., .48, max(film, gPuddle));
        roughnessFactor = mix(roughnessFactor, mix(.3, .2, gPaint), film);
        roughnessFactor = mix(roughnessFactor, .035, gPuddle);
        normal = normalize(mix(normal, flatN, max(gPuddle * .985, film * .7)));
        if (uRain > .01 && gPuddle > .05) {
          float near = smoothstep(45., 8., distance(vWorld, cameraPosition));
          vec2 r = ripples(vWorld.xz * 2.4, uTime) * near * uRain * .22;
          normal = normalize(normal + mat3(viewMatrix) * vec3(r.x, 0., r.y));
        }
        if (gSnow > .01) {
          vec3 n = texture2D(tSnowN, vMapUv * .8).xyz * 2. - 1.;
          normal = normalize(mix(normal, normalize(flatN + tbn * vec3(n.xy, 0.) * .8), gSnow)); roughnessFactor = mix(roughnessFactor, .7, gSnow); gPuddle *= 1. - gSnow;
        }
      }`,
    reflection: /* glsl */ `
      {
        vec3 tilt = normal - nonPerturbedNormal;
        vec4 mirror = planarReflection(vWorld, tilt.xy * .09, material.roughness);
        // Slightly over-bright: real wet tarmac looks glossier than a dielectric seen through a tone curve.
        // Off the mirror plane only the environment is left, whose lamps are not where the real ones are: keep it faint.
        radiance = mix(radiance * mix(1., .3, uStreet), mirror.rgb * 1.7, mirror.a * smoothstep(.62, .3, material.roughness));
      }`,
  });
  const g = new THREE.Group();
  for (const [a, b] of lengths(track)) {
    const mesh = new THREE.Mesh(ribbon(track, [-e, -hw, -hw / 2, 0, hw / 2, hw, e], () => 0, a, b), mat);
    mesh.receiveShadow = true;
    mesh.layers.set(NO_REFLECT);
    g.add(mesh);
  }
  return g;
}

/** Everything that is not road: verge strips tight to the track, and the land beyond. */
export function buildLand(ground: Ground): THREE.Group {
  const track = ground.track, urban = track.def.urban > 0.8, hw = track.halfWidth, b = track.barrier;
  const surface = urban ? scan('asphalt') : scan('grass'), floor = scan('forest'), rock = scan('rock'), gravel = scan('gravel'), snow = scan('snowfield'), leaves = scan('leaves');
  // Sixteen textures is the most a browser promises; the country needs all of them, so it goes without a roughness map.
  const mat = patchLit(new THREE.MeshStandardMaterial({ ...surface, roughnessMap: urban ? surface.roughnessMap : null, metalness: 0 }), {
    key: `land${urban}`,
    uniforms: urban ? {} : { tFloor: { value: floor.map }, tFloorN: { value: floor.normalMap }, tRock: { value: rock.map }, tRockN: { value: rock.normalMap }, tGravel: { value: gravel.map }, tGravelN: { value: gravel.normalMap }, tSnow: { value: snow.map }, tSnowN: { value: snow.normalMap }, tLeaves: { value: leaves.map }, uWood: { value: track.def.haunted ? 0.2 : track.def.free ? -0.03 : track.def.trees > 1 ? 0.06 : -0.05 }, uSunC: G.uSunLight, uLush: { value: track.def.free ? 1 : 0 } },
    vertexHead: 'attribute float aEdge; varying float vEdge;', vertex: 'vEdge = aEdge;',
    fragmentHead: urban ? 'varying float vEdge; float gJoint;' : 'uniform sampler2D tFloor, tFloorN, tRock, tRockN, tGravel, tGravelN, tSnow, tSnowN, tLeaves; uniform float uWood, uLush; uniform vec3 uSunC; varying float vEdge; vec4 gMix; vec3 geoN; vec2 gX, gY; float gFall;\n// A layer is only read where it shows. Its slope is worked out beforehand, as it must be inside a branch.\n#define LAY(t, k) textureGrad(t, uv * k, gX * k, gY * k)\n',
    color: urban ? /* glsl */ `{
        // Pavement slabs, each a slightly different grey.
        vec2 p = vWorld.xz / 1.2, id = floor(p), f = abs(fract(p) - .5), w = fwidth(p);
        gJoint = max(smoothstep(.485 - w.x, .49, f.x), smoothstep(.485 - w.y, .49, f.y)) * smoothstep(.5, .1, w.x);
        diffuseColor.rgb *= (.42 + .16 * hash21(id)) * (.7 + .5 * fbm2(vWorld.xz * .05));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.02), gJoint);
      }` : /* glsl */ `{
        vec2 uv = vWorld.xz / 3.4; geoN = inverseTransformDirection(normalize(vNormal), viewMatrix); gX = dFdx(uv); gY = dFdy(uv);
        float big = fbm2(vWorld.xz * .021), fine = vnoise(vWorld.xz * .7);
        // Meadow, leaf litter under the trees, gravel by the road, and rock where it is steep.
        float litter = smoothstep(.42, .6, big + uWood + (fine - .5) * .16), stony = smoothstep(.86, .74, geoN.y + (fine - .5) * .1), edge = smoothstep(.35, .75, vEdge + (fine - .5) * .5 + (vnoise(vWorld.xz * 3.) - .5) * .3);
        vec3 meadow = mix(texture2D(map, uv).rgb, texture2D(map, uv.yx * .29 + .4).rgb, .45) * mix(vec3(.6, .95, .42), vec3(.85, 1., .48), smoothstep(.35, .7, fbm2(vWorld.xz * .06 + 30.)));
        vec3 c = meadow; if (litter > .004) c = mix(c, LAY(tFloor, .9).rgb * vec3(.75, .72, .6), litter);
        if (edge > .004) c = mix(c, LAY(tGravel, 1.2).rgb * vec3(.62, .6, .56), edge);
        if (stony > .004) c = mix(c, LAY(tRock, .5).rgb * .75, stony);
        if (uLush > 0.) c = mix(c, c * vec3(.95, 1.45, .72) + vec3(.006, .014, 0.), uLush * (1. - litter) * (1. - stony) * (1. - edge) * (1. - uSeason.y));
        // Spring greens the grass and scatters flowers in drifts; autumn dries it and lays down leaves.
        c = mix(c, c * vec3(.82, 1.12, .62), uSeason.z * (1. - litter) * (1. - stony) * .7);
        c = mix(c, c * vec3(1.35, .98, .5), uSeason.y * (1. - stony) * .8);
        if (uSeason.z > .01) {
          vec2 cell = vWorld.xz * 2.6, id = floor(cell); float h = hash21(id), size = smoothstep(.16, .05, length(fract(cell) - .5 - (vec2(h, hash21(id + 7.)) - .5) * .6)), patchy = smoothstep(.5, .66, fbm2(vWorld.xz * .05 + 60.));
          vec3 petal = h > .66 ? vec3(.75, .62, .08) : h > .33 ? vec3(.72, .68, .74) : vec3(.42, .2, .6);
          c = mix(c, petal, size * patchy * step(.45, hash21(id + 3.)) * uSeason.z * (1. - stony) * (1. - edge) * smoothstep(1.4, .4, fwidth(cell.x) * 3.));
        }
        gFall = uSeason.y * smoothstep(.3, .62, big + (fine - .5) * .4 + .1) * (1. - stony * .8);
        if (uSeason.y > 0.) c = mix(c, texture2D(tLeaves, uv * 1.1).rgb * vec3(1.15, .85, .55), gFall);
        float white = uSeason.x * smoothstep(.44, .62, geoN.y + (fine - .5) * .16) * mix(1., smoothstep(.2, .7, vnoise(vWorld.xz * 1.3) + .35), edge) * (1. - underground(vWorld));
        diffuseColor.rgb = c * (.6 + .7 * fbm2(vWorld.xz * .045));
        // Snow keeps its own soft light: blue in the hollows, warm grey never.
        if (uSeason.x > 0.) { vec3 cover = mix(texture2D(tSnow, uv * .16).rgb, texture2D(tSnow, uv.yx * .045 + .3).rgb, .5);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.7, .77, .88), vec3(.9, .92, .95), smoothstep(.25, .7, cover.g + (big - .5) * .4)), white); }
        gMix = vec4(litter, edge, stony, white);
      }`,
    surface: urban ? 'normal = normalize(mix(normal, nonPerturbedNormal, uWetness * .5)); diffuseColor.rgb *= 1. - .45 * uWetness; roughnessFactor = mix(roughnessFactor, .16 + .5 * vnoise(vWorld.xz * .5), uWetness * .8);' : /* glsl */ `{
        vec2 uv = vWorld.xz / 3.4; vec3 n = texture2D(normalMap, uv).xyz;
        if (gMix.x > .004) n = mix(n, LAY(tFloorN, .9).xyz, gMix.x); if (gMix.y > .004) n = mix(n, LAY(tGravelN, 1.2).xyz, gMix.y); if (gMix.z > .004) n = mix(n, LAY(tRockN, .5).xyz, gMix.z); if (uSeason.y > 0.) n = mix(n, texture2D(tFloorN, uv * 1.1).xyz, gFall);
        if (uSeason.x > 0.) n = mix(n, texture2D(tSnowN, uv * .16).xyz * .6 + texture2D(tSnowN, uv.yx * .9).xyz * .4, gMix.w);
        n = n * 2. - 1.;
        normal = normalize(normalize(vNormal) + mat3(viewMatrix) * vec3(n.x, 0., -n.y) * 1.1);
        diffuseColor.rgb *= 1. - .35 * uWetness; roughnessFactor = mix(.95, .5, uWetness * vnoise(vWorld.xz * .4) * (.4 + .6 * gMix.y));
        // Loose crystals catch the sun one at a time.
        if (gMix.w > .3) {
          vec2 q = vWorld.xz * 38.; vec2 id = floor(q); vec3 v = normalize(cameraPosition - vWorld); float near = smoothstep(26., 6., distance(cameraPosition, vWorld));
          float glint = step(.985, fract(hash21(id) + dot(v, vec3(3.1, 5.3, 4.7)) * 1.7)) * smoothstep(.5, .1, length(fract(q) - .5));
          totalEmissiveRadiance += vec3(1., .97, .92) * uSunC * glint * near * gMix.w * .16;
          roughnessFactor = mix(roughnessFactor, .62, gMix.w);
        }
      }`,
  });
  const g = new THREE.Group(), add = (geo: THREE.BufferGeometry) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.layers.set(NO_REFLECT); g.add(m); };
  const { bridge, tunnel } = track;
  for (const side of [1, -1]) for (const [from, to] of lengths(track, bridge ? [bridge] : [])) {
    const cols = [hw + 0.95, hw + 2, b, b + 1.5, b + 4].map((c) => c * side);
    const strip = ribbon(track, side > 0 ? cols : cols.reverse(), (l) => (Math.abs(l) > b + 2 ? 1.1 : Math.abs(l) > hw + 1.5 ? 0.04 : 0.02), from, to), at = strip.getAttribute('aTrack');
    // How gravelly: fully so against the tarmac, giving way to grass by the barrier.
    strip.setAttribute('aEdge', new THREE.BufferAttribute(Float32Array.from({ length: at.count }, (_, i) => smoothstep(b + 1.5, hw + 0.9, Math.abs(at.getX(i)))), 1));
    add(strip);
  }
  if (tunnel) { openLand(ground, add); return g; }

  const span = ground.size + 900, n = 150, geo = new THREE.PlaneGeometry(span, span, n, n).rotateX(-Math.PI / 2);
  geo.translate(ground.min.x + ground.size / 2, 0, ground.min.y + ground.size / 2);
  const p = geo.getAttribute('position'), uv = geo.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    p.setY(i, ground.sample(p.getX(i), p.getZ(i)).height);
    uv.setXY(i, p.getX(i) / 5, p.getZ(i) / 5);
  }
  geo.computeVertexNormals();
  geo.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(p.count), 1));
  const land = new THREE.Mesh(geo, mat);
  land.receiveShadow = true;
  // Its slopes hardly show in the road, and they are a lot of triangles to draw twice.
  land.layers.set(NO_REFLECT);
  g.add(land);
  return g;
}

/**
 * Country round the open road, kilometres of it: squares of ground with a fine mesh near the road and a coarse one far off.
 * Each square hangs a skirt over its edge, which hides the seam where the two kinds meet.
 */
function openLand(ground: Ground, add: (g: THREE.BufferGeometry) => void) {
  const { track } = ground, t = track.terrain, TILE = 128, pad = 620, tunnel = track.tunnel!, tp = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 }, under = track.at((tunnel[0] + tunnel[1]) / 2);
  const n = Math.ceil((ground.size + pad * 2) / TILE), x0 = ground.min.x - pad, z0 = ground.min.y - pad, merged = new Map<string, THREE.BufferGeometry[]>();
  for (let tj = 0; tj < n; tj++) for (let ti = 0; ti < n; ti++) {
    const ox = x0 + ti * TILE, oz = z0 + tj * TILE, away = t.sample(ox + TILE / 2, oz + TILE / 2).dist, cells = away < 130 ? 32 : away < 260 ? 16 : away < 600 ? 6 : 3, step = TILE / cells, w = cells + 3;
    const pos = new Float32Array(w * w * 3), nor = new Float32Array(w * w * 3), h = new Float32Array(w * w), gone = new Uint8Array(w * w);
    // Heights reach one cell past the square, so slopes along its edge agree with the neighbour's.
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) h[j * w + i] = t.height(ox + (i - 1) * step, oz + (j - 1) * step);
    const bored = away < 130 && Math.hypot(ox + TILE / 2 - under.x, oz + TILE / 2 - under.z) < (tunnel[1] - tunnel[0]) / 2 + TILE;
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      // The outer ring of points is the skirt: it stands on the edge and hangs down.
      const ci = Math.min(cells, Math.max(0, i - 1)), cj = Math.min(cells, Math.max(0, j - 1)), x = ox + ci * step, z = oz + cj * step, k = j * w + i, c = (cj + 1) * w + ci + 1, o = k * 3, skirt = c !== k;
      pos[o] = x; pos[o + 1] = h[c]! - (skirt ? step * 0.6 + 0.4 : 0); pos[o + 2] = z;
      const nx = h[c - 1]! - h[c + 1]!, nz = h[c - w]! - h[c + w]!, m = Math.hypot(nx, 2 * step, nz);
      nor[o] = nx / m; nor[o + 1] = (2 * step) / m; nor[o + 2] = nz / m;
      // Nothing may fill the tunnel; its own lining, portal and roof cover the gap.
      if (bored) { track.locate(x, z, -1, tp); if (Math.abs(tp.lateral) < track.barrier + 3.2 && tp.s > tunnel[0] - 5 && tp.s < tunnel[1] + 5) gone[k] = 1; }
    }
    const index: number[] = [];
    for (let j = 0; j < w - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i; if (gone[a] || gone[a + 1] || gone[a + w] || gone[a + w + 1]) continue; index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(w * w * 2), 2)); g.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(w * w), 1)); g.setIndex(index);
    // Far squares are few triangles each, so they are drawn sixteen at a time.
    const key = cells > 6 ? `${ti},${tj}` : `far${ti >> 2},${tj >> 2}`;
    merged.set(key, [...(merged.get(key) ?? []), g]);
  }
  for (const list of merged.values()) add(list.length > 1 ? mergeGeometries(list)! : list[0]!);
  // The mountain's skin over the tunnel.
  const W = track.barrier + 9, from = Math.ceil(tunnel[0] / track.step), to = Math.floor(tunnel[1] / track.step), cap = ribbon(track, [-W, -W / 2, 0, W / 2, W], (_, x, z, y) => y - t.height(x, z) - 0.15, from, to);
  cap.computeVertexNormals();
  cap.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(cap.getAttribute('position').count), 1));
  add(cap);
}
