import * as THREE from 'three';
import { G } from './globals.ts';

export interface Lamp { x: number; y: number; z: number; color: THREE.Color; power: number; height: number }

const SIZE = 768;

/**
 * Hundreds of street lamps and signs would be far too many real-time lights.
 * Their combined light on the ground is baked once into a top-down HDR map that
 * every material samples, so cost is one texture read however many lamps exist.
 */
export function bakeLightField(lamps: readonly Lamp[], min: THREE.Vector2, size: number, groundAt: (x: number, z: number) => number): THREE.DataTexture {
  const acc = new Float32Array(SIZE * SIZE * 4);
  const texel = size / SIZE;
  for (const l of lamps) {
    const reach = l.height * 4;
    const cx = (l.x - min.x) / texel, cz = (l.z - min.y) / texel, r = Math.ceil(reach / texel);
    for (let j = Math.max(0, Math.floor(cz - r)); j < Math.min(SIZE, cz + r); j++) {
      for (let i = Math.max(0, Math.floor(cx - r)); i < Math.min(SIZE, cx + r); i++) {
        const d2 = ((i + 0.5 - cx) * texel) ** 2 + ((j + 0.5 - cz) * texel) ** 2;
        const window = Math.max(0, 1 - d2 / (reach * reach));
        const h2 = l.height * l.height;
        const e = l.power * (h2 / (h2 + d2)) ** 2 * window;
        const o = (j * SIZE + i) * 4;
        acc[o]! += l.color.r * e;
        acc[o + 1]! += l.color.g * e;
        acc[o + 2]! += l.color.b * e;
      }
    }
  }
  // Ground height changes slowly, so sample it coarsely and interpolate.
  const N = 49, h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = groundAt(min.x + (i / (N - 1)) * size, min.y + (j / (N - 1)) * size);
  const half = new Uint16Array(acc.length);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const u = (i / (SIZE - 1)) * (N - 1.001), v = (j / (SIZE - 1)) * (N - 1.001), a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b;
    const g = (h[b * N + a]! * (1 - s) + h[b * N + a + 1]! * s) * (1 - t) + (h[(b + 1) * N + a]! * (1 - s) + h[(b + 1) * N + a + 1]! * s) * t;
    const o = (j * SIZE + i) * 4;
    for (let k = 0; k < 3; k++) half[o + k] = THREE.DataUtils.toHalfFloat(acc[o + k]!);
    half[o + 3] = THREE.DataUtils.toHalfFloat(g);
  }
  const tex = new THREE.DataTexture(half, SIZE, SIZE, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  G.uLightField.value = tex;
  G.uLightFieldRect.value.set(min.x, min.y, 1 / size, 1 / size);
  return tex;
}
