import * as THREE from 'three';
import { clamp, damp } from '@shared/math.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { patchLit } from '../render/patch.ts';
import { paintFlakes, rubber } from '../world/textures.ts';
import { carGeometry, SIDE_SEAMS, TOP_SEAMS, type CarGeometry } from './carBody.ts';
import { decalAtlas } from './decals.ts';

export interface CarPose {
  x: number; y: number; z: number; yaw: number;
  /** Track gradient along the car's heading. */
  grade: number;
  vf: number; vl: number; yawRate: number;
  steer: number;
  braking: boolean;
  boosting: boolean;
}

/** Clear covers keep full-strength reflections: only what is behind them is dimmed, by `opacity`. */
const clear = (o: THREE.MeshPhysicalMaterialParameters, key: string) => patchLit(new THREE.MeshPhysicalMaterial({
  metalness: 0, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...o,
}), { key });
const glassMat = clear({ color: '#020303', roughness: 0.03, envMapIntensity: 1.25, opacity: 0.5 }, 'glass');
const lensMat = clear({ color: '#000000', roughness: 0.04, envMapIntensity: 1.1, opacity: 0.06 }, 'lens');
const redLensMat = clear({ color: '#4a0406', roughness: 0.06, envMapIntensity: 1.1, opacity: 0.42, emissive: '#1a0102' }, 'red-lens');
const trimMat = patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.1, side: THREE.DoubleSide }), { key: 'trim', surface: 'roughnessFactor *= .85 + .3 * vnoise(vWorld.xz * 90. + vWorld.y * 70.);' });
const metalMat = patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 1, envMapIntensity: 1.3, side: THREE.DoubleSide }), { key: 'metal' });
const rimMat = patchLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.27, metalness: 0.88, envMapIntensity: 1.35, side: THREE.DoubleSide }), { key: 'rim' });
const caliperMat = patchLit(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 }), { key: 'caliper' });
/** Honeycomb mesh, drawn in the panel's own metres so cells are the same size on every car. */
const grilleMat = patchLit(new THREE.MeshStandardMaterial({ color: '#1a1c1f', roughness: 0.32, metalness: 0.7, side: THREE.DoubleSide, alphaToCoverage: true, map: white() }), {
  key: 'grille',
  color: `{
    vec2 p = vMapUv * 42., r = vec2(1., 1.7320508), h = r * .5, a = mod(p, r) - h, b = mod(p - h, r) - h, g = dot(a, a) < dot(b, b) ? a : b;
    float d = .5 - max(abs(g.x), dot(abs(g), normalize(r))), w = fwidth(p.x + p.y) * .7;
    float wire = 1. - smoothstep(.085 - w, .085 + w, d);
    // Far away the mesh averages out to a dark tint.
    diffuseColor.a = mix(wire, .5, smoothstep(.25, .8, w));
    diffuseColor.rgb *= .6 + .9 * smoothstep(.09, 0., d);
  }`,
});
let tyreMat: THREE.MeshStandardMaterial | undefined, decalMat: THREE.MeshStandardMaterial | undefined;
const linerMat = new THREE.MeshBasicMaterial({ color: '#030304', side: THREE.DoubleSide });
const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(13, 12.6, 11.6), side: THREE.DoubleSide });
function white() { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; }

let blobTex: THREE.CanvasTexture | undefined;
/** Soft contact shadow; the moon alone is too faint to seat a car on the road. */
function blob() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const x = c.getContext('2d')!;
  x.filter = 'blur(9px)';
  x.fillStyle = '#000';
  x.fillRect(14, 16, 36, 96);
  return (blobTex = new THREE.CanvasTexture(c));
}

const STRIPES = { none: 0, twin: 1, offset: 2, sill: 3, split: 4 } as const;
function paintMaterial(geo: CarGeometry) {
  const st = geo.style;
  return patchLit(new THREE.MeshPhysicalMaterial({
    metalness: 0.6, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.025, normalMap: paintFlakes(), normalScale: new THREE.Vector2(0.22, 0.22), envMapIntensity: 1.2,
  }), {
    key: 'paint',
    uniforms: {
      uSide: { value: geo.sideSeams }, uTop: { value: geo.topSeams }, uSill: { value: new THREE.Vector2(geo.sill, geo.floor) },
      uStripe: { value: STRIPES[st.stripes] }, uStripeColor: { value: new THREE.Color(st.stripeColor) },
    },
    vertexHead: 'varying vec3 vObj; varying vec3 vObjN; varying mat3 vBasis;', vertex: 'vObj = position; vObjN = normal; vBasis = normalMatrix;',
    fragmentHead: /* glsl */ `varying vec3 vObj; varying vec3 vObjN; varying mat3 vBasis;
      uniform vec4 uSide[${SIDE_SEAMS}], uTop[${TOP_SEAMS}]; uniform vec2 uSill; uniform int uStripe; uniform vec3 uStripeColor;
      float gTrim, gGap; vec2 gLean;
      /** Distance to a segment, and which way it lies. */
      vec3 seg(vec2 p, vec4 s){ vec2 a = p - s.xy, b = s.zw - s.xy, q = a - b * clamp(dot(a, b) / dot(b, b), 0., 1.); float l = length(q); return vec3(l, q / max(l, 1e-5)); }`,
    color: /* glsl */ `
      {
        vec3 nO = normalize(vObjN);
        vec3 best = vec3(9.);
        if (abs(nO.x) > .45) { for (int i = 0; i < ${SIDE_SEAMS}; i++) { vec3 d = seg(vObj.zy, uSide[i]); if (d.x < best.x) best = d; } }
        else if (nO.y > .5) { vec2 q = vec2(abs(vObj.x), vObj.z); for (int i = 0; i < ${TOP_SEAMS}; i++) { vec3 d = seg(q, uTop[i]); if (d.x < best.x) best = d; } }
        // Capped, because the slope is meaningless where neighbouring pixels used different seam lists.
        float w = clamp(length(vec2(dFdx(best.x), dFdy(best.x))), .0008, .02);
        // A dark gap with rolled edges that catch the light.
        gGap = 1. - smoothstep(.0026, .0026 + w, best.x);
        gLean = best.yz * (1. - smoothstep(.0026, .0085 + w, best.x)) * (1. - gGap) * smoothstep(.006, .001, w);
        float s = 0., ax = abs(vObj.x);
        #define EDGE(x) smoothstep(-fwidth(x), fwidth(x), x)
        if (uStripe == 1) { float e = .09 - abs(ax - .16); s = EDGE(e) * step(.2, nO.y + step(.5, abs(nO.z))); }
        else if (uStripe == 2) { float e = .085 - abs(vObj.x - .3), f = .012 - abs(vObj.x - .16); s = max(EDGE(e), EDGE(f)) * step(.2, nO.y + step(.5, abs(nO.z))); }
        else if (uStripe == 3) { float e = .05 - abs(vObj.y - uSill.x - .1 - .05 * vObj.z), f = .007 - abs(vObj.y - uSill.x - .19 - .05 * vObj.z); s = max(EDGE(e), EDGE(f)) * step(.5, abs(nO.x)); }
        else if (uStripe == 4) { float k = vObj.z + vObj.y * 1.1, e = -.35 - k, f = .035 - abs(k + .22); s = max(EDGE(e), EDGE(f)); }
        diffuseColor.rgb = mix(diffuseColor.rgb, uStripeColor, s);
        gTrim = 1. - smoothstep(uSill.x - .035, uSill.x - .031, vObj.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), max(gTrim, gGap * .96));
      }`,
    surface: /* glsl */ `
      metalnessFactor *= 1. - max(gTrim, gGap); roughnessFactor = mix(roughnessFactor, .55, gTrim);
      {
        vec3 lean = abs(vObjN.x) > .45 ? vec3(0., gLean.y, gLean.x) : vec3(gLean.x * sign(vObj.x), 0., gLean.y);
        vec3 tilt = normalize(vBasis * lean + 1e-6) * min(length(lean), 1.) * .55;
        normal = normalize(normal - tilt); clearcoatNormal = normalize(clearcoatNormal - tilt);
      }`,
    // The road shades the lower body, and gaps let nothing in.
    reflection: '{ float ao = mix(.4, 1., smoothstep(uSill.y, uSill.y + .42, vObj.y)) * (1. - .9 * gGap); radiance *= ao; irradiance *= ao; clearcoatRadiance *= ao; }',
  });
}

type Part = 'paint' | 'glass' | 'trim' | 'metal' | 'grille' | 'lens' | 'redLens' | 'head' | 'tail' | 'liner' | 'decal' | 'tyre' | 'rim' | 'caliper';

export class CarView {
  readonly group = new THREE.Group();
  readonly geo: CarGeometry;
  private readonly body = new THREE.Group();
  private readonly wheels: { steer: THREE.Group; spin: THREE.Group }[] = [];
  private readonly paint: THREE.MeshPhysicalMaterial;
  private readonly tail = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private readonly flames: THREE.Mesh[] = [];
  private readonly flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 6, 14), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private angle = 0;
  private lastVf = 0;
  private af = 0;
  private pitch = 0;
  private roll = 0;
  private flame = 0;
  /** Every mesh with its near and far geometry. */
  private readonly parts: { mesh: THREE.Mesh; part: Part }[] = [];
  private readonly levels: CarGeometry[];
  private level = 0;
  private readonly small: THREE.Mesh[] = [];

  constructor(readonly spec: CarSpec, color: string) {
    const g = (this.geo = carGeometry(spec));
    this.levels = [g, carGeometry(spec, 1), carGeometry(spec, 2)];
    this.paint = paintMaterial(g);
    this.setPaint(color);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      // Drawn before the scenery they cover.
      if (!mat.transparent) m.renderOrder = -5;
      parent.add(m);
      return m;
    };
    const part = (name: Part, mat: THREE.Material, parent: THREE.Object3D, cast = false) => {
      const mesh = add(g[name], mat, parent, cast);
      this.parts.push({ mesh, part: name });
      return mesh;
    };
    decalMat ??= patchLit(new THREE.MeshStandardMaterial({ map: decalAtlas(), transparent: true, depthWrite: false, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }), { key: 'decal' });
    part('paint', this.paint, this.body, true);
    part('trim', trimMat, this.body, true);
    part('metal', metalMat, this.body);
    this.small.push(part('grille', grilleMat, this.body));
    part('liner', linerMat, this.body);
    part('head', headMat, this.body);
    part('tail', this.tail, this.body);
    // Back to front: what is inside, then the covers over it.
    this.small.push(part('decal', decalMat, this.body));
    part('glass', glassMat, this.body).renderOrder = 2;
    this.small.push(part('lens', lensMat, this.body)); part('redLens', redLensMat, this.body);
    const cone = new THREE.ConeGeometry(0.055, 0.7, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.35);
    for (const e of g.exhausts) {
      const f = add(cone, this.flameMat, this.body, false);
      f.position.copy(e);
      f.visible = false;
      this.flames.push(f);
    }
    tyreMat ??= patchLit(new THREE.MeshStandardMaterial({ ...rubber(), vertexColors: true }), { key: 'tyre', surface: 'roughnessFactor *= 1. - .3 * uWetness;' });
    g.hubs.forEach((h) => {
      const steer = new THREE.Group(), spin = new THREE.Group();
      steer.position.copy(h);
      if (h.x < 0) steer.scale.x = -1; // outer face outward on both sides
      part('tyre', tyreMat!, spin, true);
      part('rim', rimMat, spin);
      steer.add(spin);
      this.small.push(part('caliper', caliperMat, steer));
      this.group.add(steer);
      this.wheels.push({ steer, spin });
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(spec.body.width * 1.5, spec.body.length * 1.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob(), transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    this.shadow.position.set(0, 0.015, (spec.cgToFront - spec.cgToRear) / 2);
    this.shadow.layers.set(1);
    this.group.add(this.body, this.shadow);
    this.group.rotation.order = 'YXZ';
  }

  setPaint(color: string) {
    this.paint.color.set(color);
  }

  update(p: CarPose, dt: number) {
    this.group.position.set(p.x, p.y, p.z);
    this.group.rotation.set(-Math.atan(p.grade), p.yaw, 0);
    // Body moves on its springs: nose lifts under power, dives under braking, leans out of corners.
    if (dt > 0) this.af = damp(this.af, clamp((p.vf - this.lastVf) / dt, -16, 16), 7, dt);
    this.lastVf = p.vf;
    const soft = clamp(this.spec.cgHeight / 0.46, 0.5, 1.5);
    this.pitch = damp(this.pitch, -this.af * 0.0024 * soft, 9, dt);
    this.roll = damp(this.roll, clamp(p.vf * p.yawRate, -18, 18) * 0.0032 * soft, 8, dt);
    const t = performance.now() / 1000, rough = clamp(Math.abs(p.vf) / 60, 0, 1);
    this.body.rotation.set(this.pitch + Math.sin(t * 31) * 0.0009 * rough, 0, this.roll);
    this.body.position.y = Math.sin(t * 23 + p.x) * 0.003 * rough;

    this.angle += (p.vf / this.spec.body.wheelRadius) * dt;
    this.wheels.forEach((w, i) => {
      w.steer.rotation.y = i < 2 ? p.steer : 0;
      w.spin.rotation.x = this.angle;
    });

    this.tail.color.setRGB(p.braking ? 16 : 2.6, p.braking ? 0.7 : 0.08, p.braking ? 0.45 : 0.05);
    this.flame = damp(this.flame, p.boosting ? 1 : 0, 16, dt);
    for (const f of this.flames) {
      f.visible = this.flame > 0.03;
      f.scale.set(1, 1, this.flame * (0.75 + Math.random() * 0.5));
    }
  }

  /** Swap to simpler geometry when the car is small on screen. */
  setDistance(d: number) {
    // A little slack at each edge, so a car holding station does not flicker between two models.
    const was = this.level, edge = (at: number, k: number) => at * (was < k ? 1.08 : 0.94);
    this.level = d < edge(11, 1) ? 0 : d < edge(38, 2) ? 1 : 2;
    if (this.level !== was) this.use(this.level);
    for (const m of this.small) m.visible = d < 45;
  }
  private use(level: number) { const g = this.levels[level]!; for (const p of this.parts) p.mesh.geometry = g[p.part]; }
  /** The simplest model stands in for reflections and shadows, where the difference cannot be seen. */
  simple(on: boolean) { this.use(on ? 2 : this.level); }

  /** World position of a point given in body space. */
  toWorld(p: THREE.Vector3, out = new THREE.Vector3()) {
    this.group.updateMatrixWorld();
    return out.copy(p).applyMatrix4(this.group.matrixWorld);
  }

  dispose() {
    // Geometry and shared materials are cached for reuse; only per-car materials go.
    this.paint.dispose();
    this.tail.dispose();
    this.flameMat.dispose();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
  }
}
