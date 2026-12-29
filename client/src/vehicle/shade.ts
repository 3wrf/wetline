import * as THREE from 'three';

const gone = new THREE.MeshBasicMaterial({ visible: false });
const materials = new Map<string, THREE.ShaderMaterial>();
/** Solid black, with neon where the surface turns away from the eye: the shape of a car and nothing more. */
const black = (neon: string) => {
  let m = materials.get(neon);
  if (!m) materials.set(neon, (m = new THREE.ShaderMaterial({
    uniforms: { uNeon: { value: new THREE.Color(neon) } }, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vN, vV; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying vec3 vN, vV; uniform vec3 uNeon; void main(){ float e = 1. - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(vec3(.0012) + uNeon * (pow(e, 6.) * 1.1 + pow(e, 2.) * .006), 1.); }',
  })));
  return m;
};
/** Turn a car into its own shadow. Returns the way back. */
export function shade(car: THREE.Object3D, neon: string): () => void {
  const was: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  car.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.layers.mask !== 1) return;
    const own = m.material as THREE.Material;
    // Glass and stickers would only show what is behind them.
    was.push([m, own]);
    m.material = own.transparent && !m.castShadow ? gone : black(neon);
  });
  return () => { for (const [m, x] of was) m.material = x; };
}
