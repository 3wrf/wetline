import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { loadMeridian } from '../vehicle/meridian.ts';
import type { PbrSet } from './textures.ts';

/** Photo-scanned surfaces and skies from Poly Haven (CC0), packed by scripts/buildTextures.mjs. */
const SCANS = ['asphalt', 'cracked', 'concrete', 'brick', 'forest', 'grass', 'gravel', 'rock', 'mossrock', 'pinebark', 'bark', 'snow', 'snowfield', 'icyroad', 'leaves'] as const;
const PHOTO_SKIES = ['twilight', 'dusk', 'noon', 'sunset', 'night'] as const;
export type Scan = (typeof SCANS)[number];
export type PhotoSky = (typeof PHOTO_SKIES)[number];

const scans = new Map<Scan, PbrSet>(), skies = new Map<PhotoSky, THREE.DataTexture>();
/** Shared by every world, never disposed. */
export const scan = (name: Scan): PbrSet => scans.get(name)!;
/** A sky that has not arrived yet is a plain grey; `onSky` tells when it has. */
export const photoSky = (name: PhotoSky): THREE.Texture => skies.get(name)!;
const waiting = new Set<() => void>();
export const onSky = (f: () => void) => { waiting.add(f); return () => { waiting.delete(f); }; };

/** Fetch every surface and the first circuit's sky before the first world is built, so nothing pops in. The other skies follow behind the menu. */
export async function loadAssets(progress: (share: number) => void) {
  const url = (f: string) => `${import.meta.env.BASE_URL}textures/${f}`, total = SCANS.length * 3 + 2;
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
  const grey = THREE.DataUtils.toHalfFloat(0.4);
  for (const n of PHOTO_SKIES) {
    const t = new THREE.DataTexture(new Uint16Array([grey, grey, grey, THREE.DataUtils.toHalfFloat(1)]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    skies.set(n, t);
  }
  const sky = async (n: PhotoSky) => {
    const got = await hdr.loadAsync(url(`sky_${n}.hdr`)), t = skies.get(n)!;
    t.dispose(); t.image = got.image; t.flipY = got.flipY; t.needsUpdate = true;
    for (const f of waiting) f();
  };
  await Promise.all([
    loadMeridian(import.meta.env.BASE_URL).then(tick),
    ...SCANS.map(async (n) => { const [map, normalMap, roughnessMap] = await Promise.all([load(n, 'color'), load(n, 'normal'), load(n, 'rough')]); scans.set(n, { map: map!, normalMap: normalMap!, roughnessMap: roughnessMap! }); }),
    sky('twilight').then(tick),
  ]);
  void (async () => { for (const n of PHOTO_SKIES) if (n !== 'twilight') await sky(n).catch(() => {}); })();
}
