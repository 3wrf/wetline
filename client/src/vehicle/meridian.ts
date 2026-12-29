import * as THREE from 'three';
import { getCar } from '@shared/vehicle/cars.ts';
import { mapFit, type Fit, type Maps } from './fit.ts';

/** The scanned-in detail model behind the Meridian C, and the seat and forged wheel it lends to every car. See CREDITS.md. */
interface Stored { n: number; i: number; pos: number; nor: number; col: number; idx: number }
interface Meta { levels: Record<string, Stored>[]; rims: Stored[]; seat: Stored[]; steering: Stored; hub: [number, number, number]; surface: Omit<Maps, 'side' | 'front' | 'rear' | 'top'> & Record<'side' | 'front' | 'rear' | 'top', number> }
export interface Meridian {
  levels: Record<string, THREE.BufferGeometry>[];
  /** Radius 1, outer face towards +x. */
  rims: THREE.BufferGeometry[];
  /** Upright, facing +z, with the floor at 0. */
  seat: THREE.BufferGeometry[];
  /** About its own hub, facing the driver. */
  steering: THREE.BufferGeometry;
  hub: THREE.Vector3;
  fit: Fit;
}
let model: Meridian | undefined;
export const meridian = () => model;

export async function loadMeridian(base: string) {
  const [meta, data] = await Promise.all([fetch(`${base}cars/meridian.json`, { cache: 'no-cache' }).then((r) => r.json() as Promise<Meta>), fetch(`${base}cars/meridian.bin`).then((r) => { if (!r.ok) throw new Error('car model missing'); return r.arrayBuffer(); })]);
  provide(meta, data);
}
export const provide = (meta: Meta, data: ArrayBuffer) => { model = unpack(meta, data); };
function unpack(meta: Meta, data: ArrayBuffer): Meridian {
  const geometry = (s: Stored) => {
    const g = new THREE.BufferGeometry(), scale = <T extends ArrayLike<number>>(a: T, k: (x: number) => number) => new THREE.BufferAttribute(Float32Array.from(a, k), 3);
    g.setAttribute('position', scale(new Int16Array(data, s.pos, s.n * 3), (x) => x / 10000));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(data, s.nor, s.n * 3), 3, true));
    // Colours were stored as square roots, which keeps the dark ones apart.
    g.setAttribute('color', scale(new Uint8Array(data, s.col, s.n * 3), (x) => (x / 255) ** 2));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(s.n * 2), 2));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(data, s.idx, s.i), 1));
    return g;
  };
  const { grid } = meta.surface, map = (k: 'side' | 'front' | 'rear' | 'top') => new Int16Array(data, meta.surface[k], grid[k][0] * grid[k][1]);
  return {
    levels: meta.levels.map((l) => Object.fromEntries(Object.entries(l).map(([k, s]) => [k, geometry(s)]))), rims: meta.rims.map(geometry), seat: meta.seat.map(geometry), steering: geometry(meta.steering), hub: new THREE.Vector3(...meta.hub),
    fit: mapFit(getCar('meridian-c'), { ...meta.surface, side: map('side'), front: map('front'), rear: map('rear'), top: map('top') }),
  };
}
