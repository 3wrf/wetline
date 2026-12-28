import * as THREE from 'three';
import { mulberry32 } from '@shared/math.ts';

export const MAX_HEADLIGHTS = 4;
export const MAX_CONES = 16;

const v4 = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());

/** Random values on a grid. One filtered read of this replaces four hashes in every noise lookup. */
function noiseTexture() {
  const n = 256, rand = mulberry32(77), t = new THREE.DataTexture(Uint16Array.from({ length: n * n }, () => THREE.DataUtils.toHalfFloat(rand())), n, n, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * Uniforms shared by reference between every patched material and pass, so one
 * write per frame updates the whole scene.
 */
export const G = {
  uTime: { value: 0 },
  uNoise: { value: noiseTexture() },
  uWetness: { value: 0 },
  uRain: { value: 0 },

  // Baked street and neon lighting: rgb irradiance, a = ground height. See lightField.ts.
  uLightField: { value: null as THREE.Texture | null },
  /** xy = world min, zw = 1 / size */
  uLightFieldRect: { value: new THREE.Vector4(0, 0, 1, 1) },

  // Headlights that light surfaces. xyz = position, w = intensity.
  uHeadPos: { value: v4(MAX_HEADLIGHTS) },
  uHeadDir: { value: v4(MAX_HEADLIGHTS) },

  // Planar reflection. See planarReflection.ts.
  uReflection: { value: null as THREE.Texture | null },
  uReflectionMatrix: { value: new THREE.Matrix4() },
  /** Plane as normal.xyz and constant. */
  uReflectionPlane: { value: new THREE.Vector4(0, 1, 0, 0) },

  // Light cones seen in the air. See volumetrics.ts.
  /** xyz = apex, w = range */
  uConePos: { value: v4(MAX_CONES) },
  /** xyz = axis, w = cos(half angle) */
  uConeDir: { value: v4(MAX_CONES) },
  uConeColor: { value: v4(MAX_CONES) },
  uConeCount: { value: 0 },
};
