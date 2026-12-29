import * as THREE from 'three';
import { FullscreenPass } from './fullscreen.ts';
import { G } from './globals.ts';
import type { FrameInput } from './pipeline.ts';

export const LUT_PRESETS = ['Broadcast', 'Sodium', 'Cold front', 'Neon', 'Bleach', 'Monochrome'] as const;
export type LutPreset = (typeof LUT_PRESETS)[number];

export interface GradeSettings {
  preset: LutPreset;
  /** Stops. */
  exposure: number;
  contrast: number;
  saturation: number;
  /** -1 cool .. 1 warm */
  temperature: number;
  bloom: number;
  grain: number;
  /** Smear of things rushing past, 0 off to 1 for a full shutter. */
  motion: number;
}
export const DEFAULT_GRADE: GradeSettings = { preset: 'Broadcast', exposure: 0, contrast: 1, saturation: 1, temperature: 0, bloom: 1, grain: 0.15, motion: 0.35 };

const LUT_SIZE = 32;
type Rgb = [number, number, number];
const luma = (c: Rgb) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Tint shadows and highlights separately. */
const split = (c: Rgb, lo: Rgb, hi: Rgb, k: number): Rgb => {
  const l = luma(c);
  return c.map((v, i) => v + k * mix(lo[i]!, hi[i]!, l)) as Rgb;
};

const LOOKS: Record<LutPreset, (c: Rgb) => Rgb> = {
  Broadcast: (c) => split(c, [-0.01, 0, 0.012], [0.012, 0.004, -0.012], 1),
  Sodium: (c) => split(c, [0.01, -0.005, -0.02], [0.09, 0.02, -0.1], 1),
  'Cold front': (c) => { const s = split(c, [-0.02, 0.01, 0.045], [-0.04, 0.0, 0.03], 1), l = luma(s); return s.map((v) => mix(l, v, 0.82)) as Rgb; },
  Neon: (c) => { const s = split(c, [0.015, -0.02, 0.05], [0.04, -0.03, 0.03], 1), l = luma(s); return s.map((v) => mix(l, v, 1.25)) as Rgb; },
  Bleach: (c) => { const l = luma(c); return c.map((v) => { const d = mix(l, v, 0.45); return d < 0.5 ? 2 * d * d * 0.92 + d * 0.08 : 1 - 2 * (1 - d) ** 2 * 0.92 - (1 - d) * 0.08; }) as Rgb; },
  Monochrome: (c) => { const l = c[0] * 0.35 + c[1] * 0.5 + c[2] * 0.15; return [l * 1.01, l, l * 0.985]; },
};

/** Bake every slider into one 3D lookup table, so grading costs a single texture read. */
export function buildLut(g: GradeSettings): Uint8Array<ArrayBuffer> {
  const n = LUT_SIZE, data = new Uint8Array(n * n * n * 4);
  let o = 0;
  for (let b = 0; b < n; b++) for (let gr = 0; gr < n; gr++) for (let r = 0; r < n; r++) {
    let c: Rgb = [r / (n - 1), gr / (n - 1), b / (n - 1)];
    c = [c[0] * (1 + g.temperature * 0.12), c[1], c[2] * (1 - g.temperature * 0.12)];
    c = LOOKS[g.preset](c);
    const l = luma(c);
    for (let i = 0; i < 3; i++) {
      const v = (mix(l, c[i]!, g.saturation) - 0.42) * g.contrast + 0.42;
      data[o++] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
    data[o++] = 255;
  }
  return data;
}

/** Last pass: joins scene, volumetrics and bloom, tone-maps to display range, then applies the LUT. */
export class Grade {
  settings: GradeSettings = { ...DEFAULT_GRADE };
  /** 0..1, set from vehicle speed. */
  speed = 0;
  /** Scene-level exposure chosen by the time of day. */
  baseExposure = 1;
  private readonly lut = new THREE.Data3DTexture(buildLut(DEFAULT_GRADE), LUT_SIZE, LUT_SIZE, LUT_SIZE);
  private readonly pass: FullscreenPass;

  constructor() {
    this.lut.minFilter = this.lut.magFilter = THREE.LinearFilter;
    this.lut.unpackAlignment = 1;
    this.lut.needsUpdate = true;
    this.pass = new FullscreenPass(/* glsl */ `
      precision highp sampler3D;
      uniform sampler2D tScene, tVolume, tBloom, tDepth;
      uniform sampler3D tLut;
      uniform vec2 uVolTexel;
      uniform sampler2D tIndirect; uniform bool uIndirect, uInside; uniform mat4 uInvProj, uCamWorld, uPrev, uHero; uniform vec3 uHalf; uniform int uTaps; uniform float uShutter; uniform vec2 uFocus;
      uniform float uExposure, uBloom, uGrain, uSpeed, uTime, uNear, uFar;
      float lin(float d){ return uNear * uFar / (uFar - d * (uFar - uNear)); }
      /** Depth-aware upsample: low-resolution fog must not bleed across silhouettes. */
      void volume(vec2 uv, out vec4 air, out vec4 near){
        float here = lin(texture(tDepth, uv).r);
        vec4 sum = vec4(0.), sum2 = vec4(0.); float total = 0.;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 q = uv + vec2(x, y) * uVolTexel;
          float w = exp(-abs(lin(texture(tDepth, q).r) - here) / (here * .04 + .1)) * (2. - abs(float(x))) * (2. - abs(float(y))) + 1e-4;
          sum += texture(tVolume, q) * w; if (uIndirect) sum2 += texture(tIndirect, q) * w; total += w;
        }
        air = sum / total; near = uIndirect ? sum2 / total : vec4(0., 0., 0., 1.);
      }
      // Stephen Hill's fit of the ACES reference and output transforms.
      vec3 aces(vec3 c){
        c = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * c;
        c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
        return clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * c, 0., 1.);
      }
      void main(){
        vec2 fromCentre = vUv - .5;
        float edge = dot(fromCentre, fromCentre);
        vec2 shift = fromCentre * edge * .004 * uSpeed;
        vec3 c = vec3(texture(tScene, vUv - shift).r, texture(tScene, vUv).g, texture(tScene, vUv + shift).b);
        float raw = texture(tDepth, vUv).r, away = lin(raw);
        if (uTaps > 0 && uShutter > 0. && !(uInside && away < 2.6)) {
          // Where this point of the world was one shutter ago: the picture is smeared along that path.
          vec4 e = uInvProj * vec4(vUv * 2. - 1., raw * 2. - 1., 1.); vec4 world = uCamWorld * vec4(e.xyz / e.w, 1.); vec3 own = abs((uHero * world).xyz);
          if (any(greaterThan(own, uHalf))) {
            vec4 was = uPrev * world; vec2 path = (vUv - (was.xy / was.w * .5 + .5)) * uShutter; path *= min(1., .035 / max(length(path), 1e-5));
            if (was.w > 0. && dot(path, path) > 1e-6) {
              float total = 1., j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
              for (int i = 0; i < uTaps; i++) {
                vec2 q = vUv + path * ((float(i) + j) / float(uTaps) - .5); float d = lin(texture(tDepth, q).r);
                // Nearer, sharper things do not bleed into what lies behind them.
                float w = smoothstep(.45, .8, d / away); c += texture(tScene, q).rgb * w; total += w;
              }
              c /= total;
            }
          }
        }
        if (uFocus.y > 0.) {
          // A wide-open lens: points off the plane of focus spread into discs.
          float ring = min(abs(1. / away - 1. / uFocus.x) * uFocus.y, .011);
          if (ring > .0006) {
            vec2 shape = vec2(float(textureSize(tScene, 0).y) / float(textureSize(tScene, 0).x), 1.); float total = 1.;
            for (int i = 1; i < 28; i++) {
              float a = float(i) * 2.399963, r = sqrt(float(i) / 28.) * ring; vec2 q = vUv + vec2(cos(a), sin(a)) * shape * r; float d = lin(texture(tDepth, q).r);
              float own = min(abs(1. / d - 1. / uFocus.x) * uFocus.y, .011), w = d > away * .93 || own > r ? 1. : 0.;
              c += min(texture(tScene, q).rgb, vec3(4.)) * w; total += w;
            }
            c /= total;
          }
        }
        vec4 v, near; volume(vUv, v, near);
        // Corners darken only what the sky lights, so bright, directly lit places keep their strength.
        float bright = dot(c, vec3(.2126, .7152, .0722));
        c *= mix(near.a, 1., smoothstep(.6, 4., bright)); c += near.rgb * clamp(c / (bright + .12), 0., 1.) * .5;
        c = c * v.a + v.rgb;
        c += texture(tBloom, vUv).rgb * uBloom;
        c = aces(max(c, 0.) * uExposure);
        c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
        c = texture(tLut, c * ${((LUT_SIZE - 1) / LUT_SIZE).toFixed(6)} + ${(0.5 / LUT_SIZE).toFixed(6)}).rgb;
        c *= 1. - edge * .55;
        float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - .5;
        c += n * (.045 * uGrain * (1. - dot(c, vec3(.333))) + 1. / 255.);
        outColor = vec4(c, 1.);
      }`, {
      tScene: { value: null }, tVolume: { value: null }, tBloom: { value: null }, tDepth: { value: null }, tLut: { value: this.lut },
      uVolTexel: { value: new THREE.Vector2() }, tIndirect: { value: null }, uIndirect: { value: false }, uInside: { value: false }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uPrev: { value: new THREE.Matrix4() }, uHero: { value: new THREE.Matrix4() }, uHalf: { value: new THREE.Vector3() }, uTaps: { value: 0 }, uShutter: { value: 0 }, uFocus: { value: new THREE.Vector2(6, 0) }, uExposure: { value: 1 }, uBloom: { value: 1 }, uGrain: { value: 0 }, uSpeed: { value: 0 },
      uTime: G.uTime, uNear: { value: 0.1 }, uFar: { value: 1000 },
    });
  }

  apply(s: GradeSettings) {
    this.settings = { ...s };
    (this.lut.image as { data: Uint8Array }).data = buildLut(s);
    this.lut.needsUpdate = true;
  }

  private readonly now = new THREE.Matrix4();
  private readonly before = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private readonly last2 = new THREE.Vector3();
  render(renderer: THREE.WebGLRenderer, scene: THREE.WebGLRenderTarget, volume: THREE.WebGLRenderTarget, indirect: THREE.WebGLRenderTarget | null, bloom: THREE.Texture, f: FrameInput, taps: number, out: THREE.WebGLRenderTarget) {
    const u = this.pass.material.uniforms, s = this.settings, camera = f.camera, now = this.now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.tIndirect!.value = indirect?.texture ?? null; u.uIndirect!.value = !!indirect; u.uInside!.value = f.inside;
    u.uInvProj!.value.copy(camera.projectionMatrixInverse); u.uCamWorld!.value.copy(camera.matrixWorld); u.uPrev!.value.copy(this.before);
    u.uTaps!.value = taps;
    // Shutter open for 1/60 s, whatever the frame rate. A camera cut is not movement.
    const moved = this.last.distanceTo(this.eye.setFromMatrixPosition(camera.matrixWorld)); this.last.copy(this.eye);
    u.uShutter!.value = f.dt > 0 && moved < 12 ? Math.min(1, 1 / 60 / f.dt) * s.motion : 0;
    this.before.copy(now);
    u.uHalf!.value.set(0, 0, 0);
    if (f.hero) { f.hero.at.updateWorldMatrix(true, false); u.uHero!.value.makeTranslation(-f.hero.centre.x, -f.hero.centre.y, -f.hero.centre.z).multiply(this.inverse.copy(f.hero.at.matrixWorld).invert()); u.uHalf!.value.copy(f.hero.half); u.uFocus!.value.x = Math.max(1, this.eye.distanceTo(this.last2.setFromMatrixPosition(f.hero.at.matrixWorld)) - 1.6); }
    u.uFocus!.value.y = f.hero ? f.focus * 0.03 : 0;
    u.tScene!.value = scene.texture;
    u.tDepth!.value = scene.depthTexture;
    u.tVolume!.value = volume.texture;
    u.tBloom!.value = bloom;
    u.uVolTexel!.value.set(1 / volume.width, 1 / volume.height);
    u.uExposure!.value = this.baseExposure * 2 ** s.exposure;
    u.uBloom!.value = 0.11 * s.bloom;
    u.uGrain!.value = s.grain;
    u.uSpeed!.value = this.speed;
    u.uNear!.value = camera.near;
    u.uFar!.value = camera.far;
    this.pass.render(renderer, out);
  }
}
