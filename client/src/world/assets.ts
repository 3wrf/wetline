import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { PbrSet } from './textures.ts';

/** Photo-scanned surfaces and skies from Poly Haven (CC0), packed by scripts/buildTextures.mjs. */
const SCANS = ['asphalt', 'cracked', 'concrete', 'brick', 'forest', 'grass', 'gravel', 'rock', 'mossrock', 'pinebark', 'bark'] as const;
const PHOTO_SKIES = ['dusk', 'twilight'] as const;
export type Scan = (typeof SCANS)[number];
export type PhotoSky = (typeof PHOTO_SKIES)[number];

const scans = new Map<Scan, PbrSet>(), skies = new Map<PhotoSky, THREE.Texture>();
/** Shared by every world, never disposed. */
export const scan = (name: Scan): PbrSet => scans.get(name)!;
export const photoSky = (name: PhotoSky): THREE.Texture => skies.get(name)!;

/** Fetch everything before the first world is built, so nothing pops in or stalls a race. */
export async function loadAssets(progress: (share: number) => void) {
  const url = (f: string) => `${import.meta.env.BASE_URL}textures/${f}`, total = SCANS.length * 3 + PHOTO_SKIES.length;
  let done = 0;
  const tick = <T,>(x: T) => { progress(++done / total); return x; };
  const images = new THREE.TextureLoader(), hdr = new HDRLoader();
  const load = async (name: Scan, map: string) => {
    const t = tick(await images.loadAsync(url(`${name}_${map}.webp`)));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (map === 'color') t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  await Promise.all([
    ...SCANS.map(async (n) => { const [map, normalMap, roughnessMap] = await Promise.all([load(n, 'color'), load(n, 'normal'), load(n, 'rough')]); scans.set(n, { map: map!, normalMap: normalMap!, roughnessMap: roughnessMap! }); }),
    ...PHOTO_SKIES.map(async (n) => { const t = tick(await hdr.loadAsync(url(`sky_${n}.hdr`))); t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; skies.set(n, t); }),
  ]);
}
