import * as THREE from 'three';
import { G } from './globals.ts';
import { hdrTarget } from './fullscreen.ts';

/** Objects on this layer are drawn normally but left out of reflections. */
export const NO_REFLECT = 1;

/**
 * Renders the scene mirrored in the road surface. The road climbs and falls, so
 * the mirror is the tangent plane under the camera's subject; the road shader
 * fades to the environment map where the surface leaves that plane.
 */
export class PlanarReflection {
  target: THREE.WebGLRenderTarget;
  readonly camera = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly point = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly rot = new THREE.Matrix4();
  private readonly q = new THREE.Vector4();
  private readonly clip = new THREE.Vector4();

  constructor() {
    this.target = this.make(2, 2);
    // Layer 0 only, which leaves out the road itself: it reads this texture.
    this.camera.layers.set(0);
  }
  private make(w: number, h: number) {
    // Mipmaps give progressively blurrier reflections for rougher asphalt.
    const t = hdrTarget(w, h, { depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    G.uReflection.value = t.texture;
    return t;
  }
  setSize(w: number, h: number) {
    this.target.dispose();
    this.target = this.make(w, h);
  }

  setPlane(point: THREE.Vector3, normal: THREE.Vector3, blend: number) {
    this.normal.lerp(normal, blend).normalize();
    this.point.copy(point);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera) {
    const n = this.normal, cam = this.camera;
    this.eye.setFromMatrixPosition(main.matrixWorld);
    const height = this.eye.clone().sub(this.point).dot(n);
    // Below the plane there is nothing to mirror, but the shadow map is refreshed in this pass, so still draw.
    // A dry road shows no picture either: look away from everything, and move the mirror out of the road shader's reach.
    if (G.uWetness.value < 0.2) {
      cam.position.set(0, 1e5, 0); cam.up.set(0, 0, 1); cam.lookAt(0, 2e5, 0); cam.far = 1; cam.near = 0.1; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      G.uReflectionPlane.value.set(0, 1, 0, 1e6);
      renderer.setRenderTarget(this.target); renderer.render(scene, cam);
      return;
    }
    if (height <= 0.01) { renderer.setRenderTarget(this.target); renderer.render(scene, cam); return; }

    // Mirror the eye, its target and its up vector.
    cam.position.copy(this.eye).addScaledVector(n, -2 * height);
    this.rot.extractRotation(main.matrixWorld);
    this.look.set(0, 0, -1).applyMatrix4(this.rot);
    this.look.reflect(n).add(cam.position);
    cam.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(n);
    cam.lookAt(this.look);
    cam.near = main.near;
    cam.far = main.far;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(main.projectionMatrix);

    // World position to reflection texture coordinates (before the clip skew).
    G.uReflectionMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    // Skew the near plane onto the mirror, so nothing below the road leaks in (Lengyel).
    this.plane.setFromNormalAndCoplanarPoint(n, this.point);
    G.uReflectionPlane.value.set(n.x, n.y, n.z, this.plane.constant);
    this.plane.applyMatrix4(cam.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant - 0.02);
    const e = cam.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + e[8]!) / e[0]!, (Math.sign(this.clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    e[2] = this.clip.x; e[6] = this.clip.y; e[10] = this.clip.z + 1; e[14] = this.clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, cam);
  }
  dispose() { this.target.dispose(); }
}

/** GLSL for any wet surface. Reads the mirror with a vertical smear, as real wet tarmac does. */
export const REFLECTION_GLSL = /* glsl */ `
uniform sampler2D uReflection;
uniform mat4 uReflectionMatrix;
uniform vec4 uReflectionPlane;
/** rgb = mirrored light, a = how well this point sits on the mirror plane. */
vec4 planarReflection(vec3 world, vec2 bump, float rough) {
  float off = abs(dot(world, uReflectionPlane.xyz) + uReflectionPlane.w);
  vec4 p = uReflectionMatrix * vec4(world, 1.);
  vec2 uv = p.xy / p.w + bump;
  float smear = rough * .16;
  float lod = rough * 7.;
  vec3 c = vec3(0.);
  float total = 0.;
  for (int i = -3; i <= 3; i++) {
    float w = exp(-float(i * i) * .22);
    c += min(textureLod(uReflection, uv + vec2(0., float(i) * smear * .33), lod).rgb, vec3(24.)) * w;
    total += w;
  }
  float dist = distance(world, cameraPosition);
  float fit = smoothstep(.35 + dist * .03, .08 + dist * .008, off);
  return vec4(c / total, fit * step(0., p.w));
}
`;
