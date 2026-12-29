import * as THREE from 'three';
import { G } from '../render/globals.ts';
import { NO_REFLECT } from '../render/planarReflection.ts';

/** Snowflakes, falling leaves and petals: small cards that wrap around the camera, moved entirely on the GPU. */
export function buildFall(count: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, Math.random), 4));
  // Most of the cards are snow; the last ones are leaves and petals, which want fewer.
  g.setAttribute('aKind', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => (i < count * 0.8 ? 0 : i < count * 0.9 ? 1 : 2)), 1));
  g.instanceCount = count;
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: G.uTime, uAmount: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uSkyLight: G.uSkyLight, uSunLight: G.uSunLight, uLightField: G.uLightField, uLightFieldRect: G.uLightFieldRect, uHeadPos: G.uHeadPos, uHeadDir: G.uHeadDir },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; attribute float aKind; uniform float uTime; uniform vec3 uAmount, uVel; varying float vA, vKind, vHue; varying vec3 vP; varying vec2 vQ;
      void main(){
        vKind = aKind; vHue = aSeed.w; vQ = position.xy; vA = 0.; gl_Position = vec4(2., 2., 2., 1.);
        float want = aKind < .5 ? uAmount.x : aKind < 1.5 ? uAmount.y : uAmount.z;
        if (aSeed.w > want) return;
        bool snow = aKind < .5;
        vec3 box = vec3(44., 20., 44.), fall = snow ? vec3(1.1, -1.5 - aSeed.w * 1.2, .7) : vec3(1.6, -.9, 1.);
        vec3 p = aSeed.xyz * box + fall * uTime;
        p.xz += vec2(sin(uTime * (.7 + aSeed.x) + aSeed.y * 6.3), cos(uTime * (.6 + aSeed.y) + aSeed.z * 6.3)) * (snow ? .5 : 1.3);
        p = mod(p - cameraPosition, box) - box * .5;
        float d = length(p), size = snow ? .011 + .012 * aSeed.z : .05 + .035 * aSeed.z;
        // Never thinner than about a pixel, but fainter instead, so distant flakes do not flicker.
        float least = d * .0013, grown = max(size, least); vA = (size / grown) * smoothstep(21., 14., d) * smoothstep(.5, 1.6, d);
        vec3 w = p + cameraPosition, right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec2 q = position.xy;
        if (!snow) { float a = uTime * (2. + aSeed.x * 3.) + aSeed.y * 6.; q = vec2(q.x * cos(a) - q.y * sin(a), (q.x * sin(a) + q.y * cos(a)) * (.25 + .75 * abs(sin(a * .7 + aSeed.z * 5.)))); }
        w += (right * q.x + up * q.y) * grown;
        // At speed, flakes draw out into streaks along the relative wind.
        w -= (uVel - fall) * .004 * position.y * (snow ? 1. : .3);
        vP = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA, vKind, vHue; varying vec3 vP; varying vec2 vQ; uniform vec3 uSkyLight, uSunLight; uniform sampler2D uLightField; uniform vec4 uLightFieldRect, uHeadPos[4], uHeadDir[4];
      void main(){
        float r = length(vQ), a = vKind < .5 ? smoothstep(1., .2, r) : step(abs(vQ.x) * 1.5 + vQ.y * vQ.y * .8, .8);
        vec3 c = vKind < .5 ? vec3(.92, .95, 1.) : vKind < 1.5 ? mix(vec3(.62, .16, .03), vec3(.7, .42, .06), fract(vHue * 37.)) : mix(vec3(.95, .62, .72), vec3(.98, .92, .94), fract(vHue * 37.));
        vec3 l = uSkyLight * 1.6 + uSunLight * 1.5 + texture2D(uLightField, (vP.xz - uLightFieldRect.xy) * uLightFieldRect.zw).rgb * .12;
        for (int i = 0; i < 4; i++) { vec3 d = vP - uHeadPos[i].xyz; float n = length(d); l += .9 * smoothstep(.86, .99, dot(d / max(n, .1), uHeadDir[i].xyz)) * uHeadPos[i].w * .1 / (1. + n * .12); }
        if (a * vA < .01) discard;
        gl_FragColor = vec4(c * l, a * vA * .9);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.layers.set(NO_REFLECT);
  mesh.renderOrder = 12;
  return mesh;
}
