import * as THREE from 'three';
import type { Lod } from './kit.ts';

export interface Placement { x: number; y: number; z: number; yaw: number; sx?: number; sy?: number; sz?: number; color?: THREE.Color; extra?: number }

const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

/**
 * Draws many copies of a prop. Placements are grouped into world tiles, one
 * InstancedMesh each, so whole groups off screen are culled instead of
 * submitting the entire circuit every frame.
 *
 * `extra` becomes the per-instance attribute `aExtra` (animation phase, atlas row).
 */
export function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, places: readonly Placement[], opts: { tile?: number; cast?: boolean; receive?: boolean; layer?: number; /** Leave out tiles further than `to`, or nearer than `from`, metres. */ lod?: { list: Lod[]; from?: number; to?: number; block?: { size: number; far: number } } } = {}): THREE.Group {
  const tiles = new Map<string, Placement[]>(), size = opts.tile ?? 160;
  for (const a of places) {
    const k = `${Math.floor(a.x / size)},${Math.floor(a.z / size)}`;
    let t = tiles.get(k);
    if (!t) tiles.set(k, (t = []));
    t.push(a);
  }
  const group = new THREE.Group();
  for (const [key, t] of tiles) {
    const extra = t.some((a) => a.extra !== undefined);
    // Attributes are shared by reference; only the per-instance one is new.
    let g = geometry;
    if (extra) {
      g = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
      g.setIndex(geometry.index);
      g.setAttribute('aExtra', new THREE.InstancedBufferAttribute(Float32Array.from(t, (a) => a.extra ?? 0), 1));
    }
    const mesh = new THREE.InstancedMesh(g, material, t.length);
    t.forEach((a, i) => {
      mesh.setMatrixAt(i, m.compose(p.set(a.x, a.y, a.z), q.setFromAxisAngle(up, a.yaw), s.set(a.sx ?? 1, a.sy ?? a.sx ?? 1, a.sz ?? a.sx ?? 1)));
      if (a.color) mesh.setColorAt(i, a.color);
    });
    mesh.castShadow = opts.cast ?? false;
    mesh.receiveShadow = opts.receive ?? true;
    if (opts.layer) mesh.layers.set(opts.layer);
    mesh.computeBoundingSphere();
    if (opts.lod) { const [i, j] = key.split(',').map(Number) as [number, number]; opts.lod.list.push({ object: mesh, x: (i + 0.5) * size, z: (j + 0.5) * size, from: opts.lod.from ?? 0, to: opts.lod.to ?? Infinity, block: opts.lod.block && { x: (Math.floor(((i + 0.5) * size) / opts.lod.block.size) + 0.5) * opts.lod.block.size, z: (Math.floor(((j + 0.5) * size) / opts.lod.block.size) + 0.5) * opts.lod.block.size, far: opts.lod.block.far } }); }
    group.add(mesh);
  }
  return group;
}
