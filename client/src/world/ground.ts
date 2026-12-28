import * as THREE from 'three';
import { mulberry32, smoothstep } from '@shared/math.ts';
import { START_S, type Track } from '@shared/track/track.ts';
import { G } from '../render/globals.ts';
import { patchLit } from '../render/patch.ts';
import { NO_REFLECT, REFLECTION_GLSL } from '../render/planarReflection.ts';
import { scan } from './assets.ts';

/** Smooth terrain height and distance-to-road queries, shared by the mesh and by prop placement. */
export class Ground {
  readonly min = new THREE.Vector2(Infinity, Infinity);
  readonly size: number;
  private readonly hash: Float32Array;
  private readonly stride = 4;

  constructor(readonly track: Track) {
    const max = new THREE.Vector2(-Infinity, -Infinity);
    for (let i = 0; i < track.count; i++) {
      this.min.x = Math.min(this.min.x, track.px[i]!); this.min.y = Math.min(this.min.y, track.pz[i]!);
      max.x = Math.max(max.x, track.px[i]!); max.y = Math.max(max.y, track.pz[i]!);
    }
    const margin = 90, w = Math.max(max.x - this.min.x, max.y - this.min.y) + margin * 2;
    this.min.set((this.min.x + max.x - w) / 2, (this.min.y + max.y - w) / 2);
    this.size = w;
    const r = mulberry32(track.def.seed);
    this.hash = Float32Array.from({ length: 64 * 64 }, r);
  }

  private noise(x: number, z: number) {
    const i = Math.floor(x), j = Math.floor(z), s = x - i, t = z - j, a = s * s * (3 - 2 * s), b = t * t * (3 - 2 * t);
    const h = (u: number, v: number) => this.hash[(v & 63) * 64 + (u & 63)]!;
    return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  }

  /** Distance to the centreline, and road height blended from everything nearby. */
  sample(x: number, z: number) {
    const t = this.track;
    let best = Infinity, sum = 0, total = 0;
    for (let i = 0; i < t.count; i += this.stride) {
      const d2 = (t.px[i]! - x) ** 2 + (t.pz[i]! - z) ** 2, w = 1 / (d2 * d2 + 1);
      if (d2 < best) best = d2;
      sum += t.py[i]! * w; total += w;
    }
    const dist = Math.sqrt(best), road = sum / total, b = t.barrier;
    const hills = (this.noise(x / 130, z / 130) * 0.7 + this.noise(x / 47 + 9, z / 47) * 0.3 - 0.28) * t.def.hills * 1.5;
    const open = smoothstep(b + 8, b + 120, dist);
    return { dist, height: road - 0.4 + open * hills + smoothstep(b + 3, b + 14, dist) * 0.3 };
  }
}

const ribbon = (track: Track, cols: readonly number[], drop: (lat: number) => number) => {
  const n = track.count, w = cols.length, L = track.length;
  const pos = new Float32Array((n + 1) * w * 3), nor = new Float32Array((n + 1) * w * 3), uv = new Float32Array((n + 1) * w * 2), aTrack = new Float32Array((n + 1) * w * 4);
  const index: number[] = [];
  const tile = Math.round(L / 2.6) / L; // whole number of tiles, so the seam at the lap join is invisible
  for (let i = 0; i <= n; i++) {
    const k = i % n, tx = track.tx[k]!, tz = track.tz[k]!, g = track.grade[k]!, m = Math.hypot(1, g);
    cols.forEach((lat, c) => {
      const v = i * w + c;
      pos.set([track.px[k]! + tz * lat, track.py[k]! - drop(lat), track.pz[k]! - tx * lat], v * 3);
      nor.set([(-tx * g) / m, 1 / m, (-tz * g) / m], v * 3);
      uv.set([lat / 2.6, i * track.step * tile], v * 2);
      aTrack.set([lat, i * track.step, track.line[k]!, track.curvature[k]!], v * 4);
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

/** Racing surface: PBR asphalt with painted markings, standing water and planar reflections. */
export function buildRoad(track: Track): THREE.Mesh {
  const hw = track.halfWidth, e = hw + 1;
  const geo = ribbon(track, [-e, -hw, -hw / 2, 0, hw / 2, hw, e], () => 0);
  const base = scan('asphalt'), worn = scan('cracked');
  const mat = patchLit(new THREE.MeshStandardMaterial({ ...base, metalness: 0, normalScale: new THREE.Vector2(1.3, 1.3) }), {
    key: 'road',
    uniforms: {
      uReflection: G.uReflection, uReflectionMatrix: G.uReflectionMatrix, uReflectionPlane: G.uReflectionPlane,
      tWorn: { value: worn.map }, tWornN: { value: worn.normalMap }, uHalfWidth: { value: hw }, uStart: { value: START_S }, uStreet: { value: track.def.urban > 0.8 ? 1 : 0 },
    },
    vertexHead: 'attribute vec4 aTrack; varying vec4 vTrack;',
    vertex: 'vTrack = aTrack;',
    fragmentHead: /* glsl */ `
      varying vec4 vTrack;
      uniform float uHalfWidth, uStart, uStreet;
      uniform sampler2D tWorn, tWornN;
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
        diffuseColor.rgb *= mix(1., .7, patched * smoothstep(.02, -.02, rim));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), patched * smoothstep(.035, .015, abs(rim)) * .85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.014), smoothstep(.03, .012, abs(lat + .02 * sin(s * .7))) * .7 * (1. - uStreet));
        // Broad variation, then a dark rubbered-in racing line with separate tyre streaks, heaviest where cars brake and turn.
        diffuseColor.rgb *= .74 + .5 * fbm2(vWorld.xz * .07);
        float off = lat - vTrack.z, load = .55 + .45 * smoothstep(.002, .012, abs(vTrack.w));
        diffuseColor.rgb *= 1. - .4 * load * exp(-pow(off / 1.6, 2.));
        float streak = smoothstep(.55, .8, vnoise(vec2(lat * 7., s * .035))) * smoothstep(.2, .6, vnoise(vec2(lat * 2. + 9., s * .02)));
        diffuseColor.rgb *= 1. - .5 * load * streak * exp(-pow(off / 3., 2.));
        float wear = smoothstep(.2, .5, vnoise(vWorld.xz * 5.) * .6 + vnoise(vWorld.xz * 1.1) * .5) * smoothstep(.1, .3, gGrit + .1);
        float paint = band(a, uHalfWidth - .4, uHalfWidth - .22);
        paint = max(paint, uStreet * band(a, 0., .07) * step(fract(s / 9.), .45));
        // Grid boxes.
        for (int k = 0; k < 8; k++) {
          float at = uStart - 6. - float(k) * 7.5 + 2.7, side = mod(float(k), 2.) < .5 ? 2.6 : -2.6;
          float x = abs(lat - side);
          paint = max(paint, band(s, at, at + .16) * (1. - step(1.3, x)));
          paint = max(paint, band(s, at - 1.1, at + .16) * band(x, 1.16, 1.3));
        }
        vec3 paintC = vec3(.72);
        float line = step(uStart, s) * step(s, uStart + 1.6) * step(a, uHalfWidth - .4);
        paintC = mix(paintC, vec3(mod(floor((s - uStart) / .8) + floor(lat / .8), 2.) * .74 + .02), line);
        paint = max(paint, line);
        gPaint = paint * mix(.55, 1., wear);
        diffuseColor.rgb = mix(diffuseColor.rgb, paintC, gPaint);
        // Kerbs, through corners only.
        float kerb = smoothstep(.006, .009, abs(vTrack.w)) * step(uHalfWidth - .05, a);
        vec3 kc = mod(floor(s / 1.5), 2.) < .5 ? vec3(.42, .03, .03) : vec3(.68);
        diffuseColor.rgb = mix(diffuseColor.rgb, kc * (.7 + .3 * wear), kerb);
        gPaint = max(gPaint, kerb);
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
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.layers.set(NO_REFLECT);
  return mesh;
}

/** Everything that is not road: verge strips tight to the track, and the land beyond. */
export function buildLand(ground: Ground): THREE.Group {
  const track = ground.track, urban = track.def.urban > 0.8, hw = track.halfWidth, b = track.barrier;
  const surface = urban ? scan('asphalt') : scan('grass'), floor = scan('forest'), rock = scan('rock'), gravel = scan('gravel');
  const mat = patchLit(new THREE.MeshStandardMaterial({ ...surface, metalness: 0 }), {
    key: `land${urban}`,
    uniforms: urban ? {} : { tFloor: { value: floor.map }, tFloorN: { value: floor.normalMap }, tRock: { value: rock.map }, tRockN: { value: rock.normalMap }, tGravel: { value: gravel.map }, tGravelN: { value: gravel.normalMap }, uWood: { value: track.def.trees > 1 ? 0.06 : -0.05 } },
    vertexHead: 'attribute float aEdge; varying float vEdge;', vertex: 'vEdge = aEdge;',
    fragmentHead: urban ? 'varying float vEdge; float gJoint;' : 'uniform sampler2D tFloor, tFloorN, tRock, tRockN, tGravel, tGravelN; uniform float uWood; varying float vEdge; vec4 gMix; vec3 geoN;',
    color: urban ? /* glsl */ `{
        // Pavement slabs, each a slightly different grey.
        vec2 p = vWorld.xz / 1.2, id = floor(p), f = abs(fract(p) - .5), w = fwidth(p);
        gJoint = max(smoothstep(.485 - w.x, .49, f.x), smoothstep(.485 - w.y, .49, f.y)) * smoothstep(.5, .1, w.x);
        diffuseColor.rgb *= (.42 + .16 * hash21(id)) * (.7 + .5 * fbm2(vWorld.xz * .05));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.02), gJoint);
      }` : /* glsl */ `{
        vec2 uv = vWorld.xz / 3.4; geoN = inverseTransformDirection(normalize(vNormal), viewMatrix);
        float big = fbm2(vWorld.xz * .021), fine = vnoise(vWorld.xz * .7);
        // Meadow, leaf litter under the trees, gravel by the road, and rock where it is steep.
        float litter = smoothstep(.42, .6, big + uWood + (fine - .5) * .16), stony = smoothstep(.86, .74, geoN.y + (fine - .5) * .1), edge = smoothstep(.35, .75, vEdge + (fine - .5) * .5 + (vnoise(vWorld.xz * 3.) - .5) * .3);
        vec3 meadow = mix(texture2D(map, uv).rgb, texture2D(map, uv.yx * .29 + .4).rgb, .45) * mix(vec3(.6, .95, .42), vec3(.85, 1., .48), smoothstep(.35, .7, fbm2(vWorld.xz * .06 + 30.)));
        vec3 c = mix(meadow, texture2D(tFloor, uv * .9).rgb * vec3(.75, .72, .6), litter);
        c = mix(c, texture2D(tGravel, uv * 1.2).rgb * vec3(.62, .6, .56), edge);
        c = mix(c, texture2D(tRock, uv * .5).rgb * .75, stony);
        gMix = vec4(litter, edge, stony, 0.);
        diffuseColor.rgb = c * (.6 + .7 * fbm2(vWorld.xz * .045));
      }`,
    surface: urban ? 'normal = normalize(mix(normal, nonPerturbedNormal, uWetness * .5)); diffuseColor.rgb *= 1. - .45 * uWetness; roughnessFactor = mix(roughnessFactor, .16 + .5 * vnoise(vWorld.xz * .5), uWetness * .8);' : /* glsl */ `{
        vec2 uv = vWorld.xz / 3.4; vec3 n = texture2D(normalMap, uv).xyz;
        n = mix(n, texture2D(tFloorN, uv * .9).xyz, gMix.x); n = mix(n, texture2D(tGravelN, uv * 1.2).xyz, gMix.y); n = mix(n, texture2D(tRockN, uv * .5).xyz, gMix.z);
        n = n * 2. - 1.;
        normal = normalize(normalize(vNormal) + mat3(viewMatrix) * vec3(n.x, 0., -n.y) * 1.1);
        diffuseColor.rgb *= 1. - .35 * uWetness; roughnessFactor = mix(.95, .5, uWetness * vnoise(vWorld.xz * .4) * (.4 + .6 * gMix.y));
      }`,
  });
  const g = new THREE.Group();
  for (const side of [1, -1]) {
    const cols = [hw + 0.95, hw + 2, b, b + 1.5, b + 4].map((c) => c * side);
    const strip = ribbon(track, side > 0 ? cols : cols.reverse(), (l) => (Math.abs(l) > b + 2 ? 1.1 : Math.abs(l) > hw + 1.5 ? 0.04 : 0.02)), at = strip.getAttribute('aTrack');
    // How gravelly: fully so against the tarmac, giving way to grass by the barrier.
    strip.setAttribute('aEdge', new THREE.BufferAttribute(Float32Array.from({ length: at.count }, (_, i) => smoothstep(b + 1.5, hw + 0.9, Math.abs(at.getX(i)))), 1));
    const m = new THREE.Mesh(strip, mat);
    m.receiveShadow = true;
    m.layers.set(NO_REFLECT);
    g.add(m);
  }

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
