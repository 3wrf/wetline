import * as THREE from 'three';
import type { SkyId } from '@shared/track/tracks.ts';
import type { Atmosphere } from '../render/volumetrics.ts';
import { G } from '../render/globals.ts';
import { NOISE_GLSL } from '../render/patch.ts';
import { photoSky, type PhotoSky } from './assets.ts';

export interface SkyPreset {
  /** Photographed sky, turned so its sun sits at `sunDir`. Without one, the clouds are procedural. */
  photo?: { name: PhotoSky; sunU: number; power: number; tint: string; saturation: number };
  zenith: string; horizon: string; glow: string;
  cloud: string; cloudCover: number;
  sunDir: [number, number, number];
  sunColor: string; sunIntensity: number;
  environment: number;
  exposure: number;
  /** How much lamps are needed, 0 in full daylight. */
  dark: number;
  atmosphere: Atmosphere;
}

export const SKIES: Record<SkyId, SkyPreset> = {
  // City glow on low rain cloud.
  night: {
    zenith: '#05070f', horizon: '#241f33', glow: '#5a3428', cloud: '#2a2436', cloudCover: 0.8,
    sunDir: [-0.45, 0.62, 0.4], sunColor: '#8fb0dd', sunIntensity: 0.5, environment: 1.5, exposure: 2.5, dark: 1,
    atmosphere: { density: 0.0048, falloff: 0.05, ambient: new THREE.Color('#141428').multiplyScalar(1.3), shafts: 0.5 },
  },
  dusk: {
    photo: { name: 'dusk', sunU: 0.6045, power: 0.5, tint: '#fff0e2', saturation: 1.55 },
    zenith: '#2a4a80', horizon: '#a8705c', glow: '#ffa860', cloud: '#75606c', cloudCover: 0.5,
    sunDir: [-0.82, 0.24, 0.5], sunColor: '#ffa870', sunIntensity: 5.4, environment: 1.05, exposure: 1.05, dark: 0.4,
    atmosphere: { density: 0.0021, falloff: 0.022, ambient: new THREE.Color('#5a6890').multiplyScalar(0.85), shafts: 0.8 },
  },
  twilight: {
    photo: { name: 'twilight', sunU: 0.6128, power: 0.15, tint: '#ecebff', saturation: 1.3 },
    zenith: '#101c3c', horizon: '#5a5470', glow: '#ff9a5a', cloud: '#33384e', cloudCover: 0.5,
    sunDir: [0.62, 0.26, 0.74], sunColor: '#ffab7c', sunIntensity: 1.3, environment: 2.1, exposure: 2.1, dark: 1,
    atmosphere: { density: 0.0034, falloff: 0.045, ambient: new THREE.Color('#2c3556').multiplyScalar(0.8), shafts: 0.9 },
  },
  // Low winter sun on fresh snow, the far peaks in clear air.
  frost: {
    photo: { name: 'sunset', sunU: 0.5996, power: 0.62, tint: '#e6eeff', saturation: 1.1 },
    zenith: '#3c66a8', horizon: '#c9b8c4', glow: '#ffd0a0', cloud: '#b8bccb', cloudCover: 0.3,
    sunDir: [-0.7, 0.3, 0.62], sunColor: '#ffd2a4', sunIntensity: 4.2, environment: 0.85, exposure: 0.8, dark: 0.12,
    atmosphere: { density: 0.0011, falloff: 0.014, ambient: new THREE.Color('#9fb4d8').multiplyScalar(0.75), shafts: 0.7 },
  },
  // Midnight mist: just enough moon to see what stands between the trees.
  gloom: {
    photo: { name: 'night', sunU: 0.4121, power: 0.075, tint: '#a9c2ea', saturation: 0.7 },
    zenith: '#0a0f1a', horizon: '#1c2632', glow: '#2a3a4a', cloud: '#1c2430', cloudCover: 0.6,
    sunDir: [0.5, 0.42, 0.72], sunColor: '#a8c4f0', sunIntensity: 0.95, environment: 1.15, exposure: 3.6, dark: 1,
    atmosphere: { density: 0.011, falloff: 0.09, ambient: new THREE.Color('#1c2836').multiplyScalar(0.8), shafts: 1.1 },
  },
  // Sunrise with the mist still lying in the valleys.
  morning: {
    photo: { name: 'dusk', sunU: 0.6045, power: 0.62, tint: '#fff2ea', saturation: 1.35 },
    zenith: '#5f8cc8', horizon: '#e2c4b0', glow: '#ffdca8', cloud: '#c8ccd4', cloudCover: 0.3,
    sunDir: [0.78, 0.3, -0.5], sunColor: '#ffd09c', sunIntensity: 6, environment: 1.2, exposure: 1.3, dark: 0.2,
    atmosphere: { density: 0.0026, falloff: 0.042, ambient: new THREE.Color('#a9acc4').multiplyScalar(0.7), shafts: 1.0 },
  },
  noon: {
    photo: { name: 'noon', sunU: 0.5996, power: 2.1, tint: '#ffffff', saturation: 1.1 },
    zenith: '#3f7cc8', horizon: '#b8cfe4', glow: '#dfe8f0', cloud: '#e0e6ee', cloudCover: 0.2,
    sunDir: [0.25, 0.8, -0.6], sunColor: '#fff4e2', sunIntensity: 5.6, environment: 1.0, exposure: 1.15, dark: 0.03,
    atmosphere: { density: 0.0009, falloff: 0.016, ambient: new THREE.Color('#a4c0e4').multiplyScalar(0.8), shafts: 0.4 },
  },
  sunset: {
    photo: { name: 'sunset', sunU: 0.5996, power: 0.62, tint: '#fff0e4', saturation: 1.3 },
    zenith: '#3a5a98', horizon: '#e09868', glow: '#ff9a50', cloud: '#b08a90', cloudCover: 0.4,
    sunDir: [-0.86, 0.17, 0.32], sunColor: '#ff9c58', sunIntensity: 8, environment: 1.4, exposure: 1.4, dark: 0.5,
    atmosphere: { density: 0.0018, falloff: 0.02, ambient: new THREE.Color('#8a84a8').multiplyScalar(0.75), shafts: 0.9 },
  },
  moon: {
    photo: { name: 'night', sunU: 0.4121, power: 0.11, tint: '#b4c8f4', saturation: 0.9 },
    zenith: '#0c1430', horizon: '#26345a', glow: '#3a4a70', cloud: '#26304a', cloudCover: 0.3,
    sunDir: [-0.4, 0.62, 0.5], sunColor: '#a9c0f4', sunIntensity: 1.0, environment: 1.25, exposure: 2.3, dark: 1,
    atmosphere: { density: 0.0024, falloff: 0.03, ambient: new THREE.Color('#1c2848').multiplyScalar(0.8), shafts: 0.7 },
  },
};

/** Share of the full sphere's height kept in the photo files. */
const PHOTO_ROWS = 543 / 1024;

/** The sky as drawn: one preset, or a cross-fade between two. */
export class SkyDome {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(p: SkyPreset) {
    const pair = <T,>(f: () => T) => ({ value: [f(), f()] }), color = () => new THREE.Color();
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, toneMapped: false,
      defines: p.photo ? { PHOTO: 1 } : {},
      uniforms: {
        uNoise: G.uNoise, uZenith: pair(color), uHorizon: pair(color), uGlow: pair(color), uCloud: pair(color), uSun: pair(() => new THREE.Vector3()), uCover: { value: p.cloudCover },
        tSkyA: { value: null }, tSkyB: { value: null }, uTint: pair(color), uSat: { value: [1, 1] }, uTurn: { value: [0, 0] }, uMix: { value: 0 }, uTime: G.uTime,
      },
      vertexShader: /* glsl */ `varying vec3 vDir;
        void main(){ vDir = position; vec4 q = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = vec4(q.xy, q.w * .99999, q.w); }`,
      fragmentShader: /* glsl */ `varying vec3 vDir;
        uniform vec3 uZenith[2], uHorizon[2], uGlow[2], uCloud[2], uSun[2], uTint[2]; uniform float uCover, uTurn[2], uSat[2], uMix; uniform sampler2D tSkyA, tSkyB;
        ${NOISE_GLSL}
        #ifdef PHOTO
          vec3 photo(sampler2D t, vec3 d, float turn, float sat, vec3 tint, vec3 horizon){
            float v = acos(clamp(d.y, -1., 1.)) / 3.14159265 / ${PHOTO_ROWS.toFixed(6)};
            // Explicit level: the wrap at the back of the sphere would otherwise pick a tiny mip and show a seam.
            vec3 c = textureLod(t, vec2(atan(d.z, d.x) / 6.2831853 + turn, 1. - min(v, .985)), 0.).rgb;
            c = max(mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, sat), 0.) * tint;
            return min(mix(c, horizon * .25, smoothstep(-.03, -.16, d.y)), vec3(60.));
          }
        #endif
        void main(){
          vec3 d = normalize(vDir), c;
          #ifdef PHOTO
            c = photo(tSkyA, d, uTurn[0], uSat[0], uTint[0], uHorizon[0]);
            if (uMix > 0.) c = mix(c, photo(tSkyB, d, uTurn[1], uSat[1], uTint[1], uHorizon[1]), uMix);
          #else
            float up = max(d.y, 0.);
            c = mix(uHorizon[0], uZenith[0], pow(up, .42));
            c = mix(c, uGlow[0], exp(-up * 7.) * (.55 + .45 * vnoise(d.xz * 3.)));
            vec2 q = d.xz / (up + .16);
            float n = fbm2(q * 1.5) * .7 + fbm2(q * 5.) * .3;
            float cl = smoothstep(1. - uCover, 1.25 - uCover * .5, n) * smoothstep(0., .16, up);
            // Cloud bellies pick up the light of the streets below.
            c = mix(c, uCloud[0] + uGlow[0] * .5 * exp(-up * 3.) * n, cl * .85);
            c = mix(c, uHorizon[0] * .35, smoothstep(0., -.08, d.y));
          #endif
          gl_FragColor = vec4(min(c, vec3(60.)), 1.);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10; // Last of the solid things, so it only shades pixels nothing else covers.
    this.show(p, p, 0);
  }

  show(a: SkyPreset, b: SkyPreset, k: number) {
    const u = this.mesh.material.uniforms;
    [a, b].forEach((p, i) => {
      const sun = (u.uSun!.value as THREE.Vector3[])[i]!.set(...p.sunDir).normalize();
      for (const [name, c] of [['uZenith', p.zenith], ['uHorizon', p.horizon], ['uGlow', p.glow], ['uCloud', p.cloud]] as const) (u[name]!.value as THREE.Color[])[i]!.set(c);
      (u.uTint!.value as THREE.Color[])[i]!.set(p.photo?.tint ?? '#fff').multiplyScalar(p.photo?.power ?? 1);
      u.uSat!.value[i] = p.photo?.saturation ?? 1;
      u.uTurn!.value[i] = (p.photo?.sunU ?? 0) - Math.atan2(sun.z, sun.x) / (Math.PI * 2);
      u[i ? 'tSkyB' : 'tSkyA']!.value = p.photo ? photoSky(p.photo.name) : null;
    });
    u.uMix!.value = k;
  }
}

/** Prefiltered environment for image-based lighting. Lit circuits add overhead lamps, so paint has shapes to reflect. */
export function buildEnvironment(renderer: THREE.WebGLRenderer, id: SkyId): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene(), p = SKIES[id];
  // The dome shader follows the camera, so a unit sphere works for the capture too.
  scene.add(new SkyDome(p).mesh);
  if (id === 'night' || id === 'twilight') {
    const panel = (x: number, y: number, z: number, w: number, h: number, color: string, power: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      scene.add(m);
    };
    for (let i = -2; i <= 2; i++) panel(i * 9, 11, 4, 1.4, 9, '#ffdcb0', 3);
    if (id === 'night') {
      panel(-24, 5, -8, 12, 3, '#59c4ff', 1.8);
      panel(22, 4, 12, 10, 2.6, '#ff5a9a', 1.6);
      panel(4, 4, 30, 30, 4, '#ff9a50', 0.8);
      panel(-6, 5, -30, 22, 3, '#a77bff', 0.8);
    }
  }
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(scene, 0.01, 0.1, 100);
  gen.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (m.isMesh) { m.geometry.dispose(); m.material.dispose(); }
  });
  return rt;
}
