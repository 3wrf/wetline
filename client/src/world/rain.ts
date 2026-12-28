import * as THREE from 'three';
import { G } from '../render/globals.ts';
import { NO_REFLECT } from '../render/planarReflection.ts';

/** Rain streaks: instanced quads that wrap around the camera, animated entirely on the GPU. */
export function buildRain(amount: number, count: number): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 3 }, Math.random), 3));
  g.instanceCount = Math.round(count * amount);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: G.uTime, uVel: { value: new THREE.Vector3() }, uLightField: G.uLightField, uLightFieldRect: G.uLightFieldRect, uHeadPos: G.uHeadPos, uHeadDir: G.uHeadDir },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed; uniform float uTime; uniform vec3 uVel; varying float vA; varying vec3 vP;
      void main(){
        vec3 box = vec3(36., 18., 36.), fall = vec3(1.6, -16., .8);
        vec3 p = mod(aSeed * box + fall * uTime - cameraPosition, box) - box * .5;
        vec3 w = p + cameraPosition;
        // Streaks lean with the relative wind of a moving camera.
        vec3 streak = (fall - uVel) * .013;
        vec3 side = normalize(cross(streak, p)) * (.0016 + length(p) * .00045);
        w += streak * position.y + side * position.x;
        vP = w; vA = smoothstep(18., 9., length(p)) * smoothstep(.6, 2., length(p));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying vec3 vP; uniform sampler2D uLightField; uniform vec4 uLightFieldRect, uHeadPos[4], uHeadDir[4];
      void main(){
        vec3 l = vec3(.03, .036, .045) + texture2D(uLightField, (vP.xz - uLightFieldRect.xy) * uLightFieldRect.zw).rgb * .07;
        for (int i = 0; i < 4; i++) { vec3 d = vP - uHeadPos[i].xyz; float n = length(d); l += .5 * smoothstep(.86, .99, dot(d / max(n, .1), uHeadDir[i].xyz)) * step(.01, uHeadPos[i].w) / (1. + n * .12); }
        gl_FragColor = vec4(l * vA * .55, 1.);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.layers.set(NO_REFLECT);
  mesh.renderOrder = 5;
  return mesh;
}
