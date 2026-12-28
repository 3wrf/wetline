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
  atmosphere: Atmosphere;
}

export const SKIES: Record<SkyId, SkyPreset> = {
  // City glow on low rain cloud.
  night: {
    zenith: '#05070f', horizon: '#241f33', glow: '#5a3428', cloud: '#2a2436', cloudCover: 0.8,
    sunDir: [-0.45, 0.62, 0.4], sunColor: '#8fb0dd', sunIntensity: 0.5, environment: 1.5, exposure: 2.5,
    atmosphere: { density: 0.0048, falloff: 0.05, ambient: new THREE.Color('#141428').multiplyScalar(1.3), shafts: 0.5 },
  },
  dusk: {
    photo: { name: 'dusk', sunU: 0.6045, power: 0.5, tint: '#fff0e2', saturation: 1.55 },
    zenith: '#2a4a80', horizon: '#a8705c', glow: '#ffa860', cloud: '#75606c', cloudCover: 0.5,
    sunDir: [-0.82, 0.24, 0.5], sunColor: '#ffa870', sunIntensity: 5.4, environment: 1.05, exposure: 1.05,
    atmosphere: { density: 0.0021, falloff: 0.022, ambient: new THREE.Color('#5a6890').multiplyScalar(0.85), shafts: 0.8 },
  },
  twilight: {
    photo: { name: 'twilight', sunU: 0.6128, power: 0.15, tint: '#ecebff', saturation: 1.3 },
    zenith: '#101c3c', horizon: '#5a5470', glow: '#ff9a5a', cloud: '#33384e', cloudCover: 0.5,
    sunDir: [0.62, 0.26, 0.74], sunColor: '#ffab7c', sunIntensity: 1.3, environment: 2.1, exposure: 2.1,
    atmosphere: { density: 0.0034, falloff: 0.045, ambient: new THREE.Color('#2c3556').multiplyScalar(0.8), shafts: 0.9 },
  },
};

/** Share of the full sphere's height kept in the photo files. */
const PHOTO_ROWS = 543 / 1024;

export function skyDome(p: SkyPreset): THREE.Mesh {
  const c = (s: string) => ({ value: new THREE.Color(s) }), sun = new THREE.Vector3(...p.sunDir).normalize();
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    defines: p.photo ? { PHOTO: 1 } : {},
    uniforms: {
      uNoise: G.uNoise, uZenith: c(p.zenith), uHorizon: c(p.horizon), uGlow: c(p.glow), uCloud: c(p.cloud), uSunColor: c(p.sunColor), uSun: { value: sun }, uCover: { value: p.cloudCover },
      tSky: { value: p.photo ? photoSky(p.photo.name) : null }, uTint: { value: new THREE.Color(p.photo?.tint ?? '#fff').multiplyScalar(p.photo?.power ?? 1) },
      uSat: { value: p.photo?.saturation ?? 1 },
      uTurn: { value: (p.photo?.sunU ?? 0) - Math.atan2(sun.z, sun.x) / (Math.PI * 2) },
    },
    vertexShader: /* glsl */ `varying vec3 vDir;
      void main(){ vDir = position; vec4 q = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = vec4(q.xy, q.w * .99999, q.w); }`,
    fragmentShader: /* glsl */ `varying vec3 vDir;
      uniform vec3 uZenith, uHorizon, uGlow, uCloud, uSunColor, uSun, uTint; uniform float uCover, uTurn, uSat; uniform sampler2D tSky;
      ${NOISE_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        #ifdef PHOTO
          float v = acos(clamp(d.y, -1., 1.)) / 3.14159265 / ${PHOTO_ROWS.toFixed(6)};
          // Explicit level: the wrap at the back of the sphere would otherwise pick a tiny mip and show a seam.
          vec3 c = textureLod(tSky, vec2(atan(d.z, d.x) / 6.2831853 + uTurn, 1. - min(v, .985)), 0.).rgb;
          c = max(mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, uSat), 0.) * uTint;
          c = mix(c, uHorizon * .25, smoothstep(-.03, -.16, d.y));
        #else
          float up = max(d.y, 0.), s = max(dot(d, uSun), 0.);
          vec3 c = mix(uHorizon, uZenith, pow(up, .42));
          c = mix(c, uGlow, exp(-up * 7.) * (.55 + .45 * vnoise(d.xz * 3.)));
          vec2 q = d.xz / (up + .16);
          float n = fbm2(q * 1.5) * .7 + fbm2(q * 5.) * .3;
          float cl = smoothstep(1. - uCover, 1.25 - uCover * .5, n) * smoothstep(0., .16, up);
          // Cloud bellies pick up the light of the streets below.
          c = mix(c, uCloud + uGlow * .5 * exp(-up * 3.) * n, cl * .85);
          c = mix(c, uHorizon * .35, smoothstep(0., -.08, d.y));
        #endif
        gl_FragColor = vec4(min(c, vec3(60.)), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10; // Last of the solid things, so it only shades pixels nothing else covers.
  return mesh;
}

/** Prefiltered environment for image-based lighting. Lit circuits add overhead lamps, so paint has shapes to reflect. */
export function buildEnvironment(renderer: THREE.WebGLRenderer, id: SkyId): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene(), p = SKIES[id];
  // The dome shader follows the camera, so a unit sphere works for the capture too.
  scene.add(skyDome(p));
  if (id !== 'dusk') {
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
