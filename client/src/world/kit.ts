import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '@shared/track/track.ts';
import type { TrackDef } from '@shared/track/tracks.ts';
import type { Lamp } from '../render/lightField.ts';
import type { Ground } from './ground.ts';
import type { Placement } from './instancing.ts';

/** A beam visible in the air. */
export interface Beam { pos: THREE.Vector3; dir: THREE.Vector3; range: number; cosAngle: number; color: THREE.Color; power: number }

/** What every prop builder works with. */
export interface Site {
  ground: Ground; track: Track; def: TrackDef; density: number;
  group: THREE.Group; lamps: Lamp[]; beams: Beam[];
  rand: () => number;
  /** Painted, vertex-coloured material shared by small props. */
  paint: THREE.Material;
  /** Side of the road that is outside the loop. */
  outside: number;
  /** Street and stadium lights are on. */
  lit: boolean;
  place(s: number, lat: number, extra?: Partial<Placement>): Placement;
  startZone(s: number): boolean;
  /** Things drawn only at some distance from the eye: detail close by, stand-ins further off. */
  lod: Lod[];
  /** Tree trunks a car can run into on the open road. */
  trunks: { x: number; z: number; r: number }[];
  /** Ground already built on, so nothing grows or stands in it. */
  taken: { x: number; z: number; r: number }[];
  /** Moving scenery. */
  live: ((dt: number, eye: THREE.Vector3) => void)[];
}
export interface Lod { object: THREE.Object3D; x: number; z: number; from: number; to: number; /** Middle of the larger square that stands in for this one from `far` metres on. */ block?: { x: number; z: number; far: number } }

/** Coloured parts merged into one geometry, so each prop is one draw call. */
export type Part = { g: THREE.BufferGeometry; at?: [number, number, number]; rot?: [number, number, number]; color?: string };
export function build(parts: Part[]) {
  const c = new THREE.Color();
  return mergeVertices(mergeGeometries(parts.map(({ g, at, rot, color }) => {
    if (rot) g.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]);
    if (at) g.translate(...at);
    c.set(color ?? '#888');
    const n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g.index ? g.toNonIndexed() : g;
  }))!);
}
export const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
export const cyl = (r0: number, r1: number, h: number, n = 8) => new THREE.CylinderGeometry(r0, r1, h, n);
export const glow = (color: string, power: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), toneMapped: false });
