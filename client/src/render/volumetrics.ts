import * as THREE from 'three';
import { FullscreenPass, hdrTarget } from './fullscreen.ts';
import { G, MAX_CONES } from './globals.ts';
import { NOISE_GLSL } from './patch.ts';
import type { Sun } from './sun.ts';

export interface Atmosphere {
  /** Extinction per metre at ground level. */
  density: number;
  /** How quickly fog thins with height. */
  falloff: number;
  ambient: THREE.Color;
  /** Strength of shafts from the sun or moon. */
  shafts: number;
}

/**
 * Light in the air, at reduced resolution. Two parts share one pass:
 * - fog shafts: a jittered march that tests the sun or moon shadow map, so trees and stands cut real beams;
 * - light cones (headlights, stadium beams, street lamps): each is intersected
 *   exactly, then sampled only inside, which stays smooth with few samples.
 * Output rgb is light added, a is how much of the scene behind survives.
 */
export class Volumetrics {
  target = hdrTarget(2, 2);
  private pass: FullscreenPass;

  constructor(steps: number) { this.pass = this.build(steps); }

  private build(steps: number) {
    return new FullscreenPass(/* glsl */ `
      precision highp sampler2DShadow;
      uniform sampler2D tDepth;
      uniform sampler2DShadow tShadow;
      uniform bool uHasShadow;
      uniform mat4 uShadowMatrix, uInvProj, uCamWorld;
      uniform vec3 uCam, uSunDir, uSunColor, uAmbient;
      uniform float uDensity, uFalloff, uShafts, uTime, uGround;
      uniform vec4 uConePos[${MAX_CONES}], uConeDir[${MAX_CONES}], uConeColor[${MAX_CONES}];
      uniform int uConeCount;
      #define NOISE_FLAT
      ${NOISE_GLSL}
      float hg(float c, float g){ float k = 1. - g * g; return k / (12.566 * pow(1. + g * g - 2. * g * c, 1.5)); }
      float air(vec3 p){
        float h = exp(-max(p.y - uGround, 0.) * uFalloff);
        float drift = .65 + .7 * vnoise(p.xz * .045 + vec2(uTime * .25, uTime * .1) + p.y * .13);
        return uDensity * h * drift;
      }
      /** Ray against a cone. Returns entry and exit distance, or an empty range. */
      vec2 coneHit(vec3 ro, vec3 rd, vec3 apex, vec3 axis, float cosA, float range){
        vec3 co = ro - apex;
        float dv = dot(rd, axis), cv = dot(co, axis), c2 = cosA * cosA;
        float a = dv * dv - c2, b = 2. * (dv * cv - dot(rd, co) * c2), c = cv * cv - dot(co, co) * c2;
        float disc = b * b - 4. * a * c;
        if (disc < 0.) return vec2(1., -1.);
        float sq = sqrt(disc), t0 = (-b - sq) / (2. * a), t1 = (-b + sq) / (2. * a);
        if (t0 > t1) { float t = t0; t0 = t1; t1 = t; }
        bool in0 = cv + t0 * dv > 0., in1 = cv + t1 * dv > 0.;
        vec2 r;
        if (a > 0.) {
          // Ray runs within the cone's angle: one end is open.
          if (in1 && !in0) r = vec2(t1, 1e5); else if (in0 && !in1) r = vec2(-1e5, t0);
          else r = dv > 0. ? vec2(t1, 1e5) : vec2(-1e5, t0);
        } else { if (!in0 || !in1) return vec2(1., -1.); r = vec2(t0, t1); }
        // Cap at the cone's range along its axis.
        float cap = (range - cv) / (abs(dv) < 1e-4 ? 1e-4 : dv);
        if (dv > 0.) r.y = min(r.y, cap); else r.x = max(r.x, cap);
        return r;
      }
      void main(){
        float depth = texture(tDepth, vUv).r;
        vec4 v = uInvProj * vec4(vUv * 2. - 1., depth * 2. - 1., 1.);
        vec3 view = v.xyz / v.w;
        float dist = depth >= 1. ? 900. : length(view);
        vec3 rd = normalize(mat3(uCamWorld) * normalize(view));
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));

        // Fog, with shadowed sun or moon shafts. Steps lengthen with distance.
        float far = min(dist, 420.);
        vec3 light = vec3(0.);
        float through = 1., prev = 0.;
        float phase = hg(dot(rd, uSunDir), .62) + .02;
        for (int i = 0; i < ${steps}; i++) {
          float f = (float(i) + jitter) / float(${steps});
          float t = far * f * f;
          float dt = max(t - prev, 0.); prev = t;
          vec3 p = uCam + rd * t;
          float d = air(p);
          float lit = 1.;
          if (uHasShadow) {
            vec4 sc = uShadowMatrix * vec4(p, 1.);
            sc.xyz /= sc.w;
            if (all(greaterThan(sc.xyz, vec3(.505, .005, 0.))) && all(lessThan(sc.xyz, vec3(.995, .995, 1.)))) lit = texture(tShadow, vec3(sc.xy, sc.z - .002));
          }
          vec3 inS = uAmbient + uSunColor * phase * lit * uShafts;
          float a = exp(-d * dt);
          light += through * inS * (1. - a);
          through *= a;
        }
        // Beyond the march, settle toward the ambient haze.
        if (dist > 420.) {
          float a = exp(-air(uCam + rd * 420.) * (dist - 420.) * .5);
          light += through * (uAmbient + uSunColor * phase * uShafts) * (1. - a);
          through *= a;
        }

        // Individual beams.
        for (int i = 0; i < uConeCount; i++) {
          vec3 apex = uConePos[i].xyz, axis = uConeDir[i].xyz;
          float range = uConePos[i].w, cosA = uConeDir[i].w;
          vec2 h = coneHit(uCam, rd, apex, axis, cosA, range);
          h = vec2(max(h.x, 0.), min(h.y, dist));
          if (h.y <= h.x) continue;
          vec3 sum = vec3(0.);
          const int N = 8;
          float dt = (h.y - h.x) / float(N);
          for (int k = 0; k < N; k++) {
            vec3 p = uCam + rd * (h.x + dt * (float(k) + jitter));
            vec3 q = p - apex;
            float along = dot(q, axis), len = max(length(q), .05);
            float edge = smoothstep(cosA, mix(cosA, 1., .75), along / len);
            float end = 1. - smoothstep(range * .35, range, along);
            float drift = .6 + .8 * vnoise(p.xz * .35 + vec2(uTime * .6, p.y * .5));
            sum += edge * end * drift * (.12 + .88 * smoothstep(0., 9., along)) / (1. + len * len * .02);
          }
          float scatter = .35 + 1.3 * pow(max(dot(rd, -axis), 0.), 4.);
          // From behind the wheel one looks along one's own beams, which then need holding back.
          light += uConeColor[i].rgb * (1. - uConeColor[i].w) * sum * dt * scatter * exp(-h.x * uDensity) * .02;
        }
        outColor = vec4(light, through);
      }`, {
      tDepth: { value: null }, tShadow: { value: null }, uHasShadow: { value: false }, uShadowMatrix: { value: new THREE.Matrix4() },
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() },
      uDensity: { value: 0 }, uFalloff: { value: 0 }, uShafts: { value: 0 }, uGround: { value: 0 }, uTime: G.uTime, uNoise: G.uNoise,
      uConePos: G.uConePos, uConeDir: G.uConeDir, uConeColor: G.uConeColor, uConeCount: G.uConeCount,
    });
  }

  setSize(w: number, h: number, steps: number) {
    this.target.dispose();
    this.target = hdrTarget(w, h);
    this.pass.dispose();
    this.pass = this.build(steps);
  }

  render(renderer: THREE.WebGLRenderer, depth: THREE.Texture, camera: THREE.PerspectiveCamera, sun: Sun, a: Atmosphere, ground: number) {
    const u = this.pass.material.uniforms;
    u.tDepth!.value = depth;
    const shadow = sun.shadow.map?.depthTexture ?? null;
    u.tShadow!.value = shadow;
    u.uHasShadow!.value = !!shadow && sun.castShadow;
    u.uShadowMatrix!.value.copy(sun.shadow.wide);
    u.uInvProj!.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld!.value.copy(camera.matrixWorld);
    u.uCam!.value.setFromMatrixPosition(camera.matrixWorld);
    u.uSunDir!.value.copy(sun.position).normalize();
    u.uSunColor!.value.copy(sun.color).multiplyScalar(sun.intensity);
    u.uAmbient!.value.copy(a.ambient);
    u.uDensity!.value = a.density;
    u.uFalloff!.value = a.falloff;
    u.uShafts!.value = a.shafts;
    u.uGround!.value = ground;
    this.pass.render(renderer, this.target);
  }
}
