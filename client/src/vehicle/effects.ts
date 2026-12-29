import * as THREE from 'three';
import { G } from '../render/globals.ts';
import { NOISE_GLSL } from '../render/patch.ts';

const MAX = 1100;

/** GPU-billboarded particles with a CPU pool. One instance per blend mode. */
class Particles {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly look = new Float32Array(MAX * 4); // size, alpha, stretch angle unused, seed
  private readonly color = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX * 4); // age, duration, size0, size1
  private readonly alpha = new Float32Array(MAX);
  private readonly gravity = new Float32Array(MAX);
  private next = 0;
  private readonly attrs: THREE.InstancedBufferAttribute[];

  constructor(additive: boolean) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = [new THREE.InstancedBufferAttribute(this.pos, 3), new THREE.InstancedBufferAttribute(this.look, 4), new THREE.InstancedBufferAttribute(this.color, 3)];
    ['aPos', 'aLook', 'aColor'].forEach((n, i) => g.setAttribute(n, this.attrs[i]!.setUsage(THREE.DynamicDrawUsage)));
    g.instanceCount = MAX;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uLit: { value: additive ? 0 : 1 }, uLightField: G.uLightField, uLightFieldRect: G.uLightFieldRect, uHeadPos: G.uHeadPos, uHeadDir: G.uHeadDir, uNoise: G.uNoise, uTime: G.uTime, uSunDir: G.uSunDir, uSkyLight: G.uSkyLight, uSunLight: G.uSunLight },
      vertexShader: /* glsl */ `
        attribute vec3 aPos, aColor; attribute vec4 aLook;
        uniform float uLit; uniform sampler2D uLightField; uniform vec4 uLightFieldRect, uHeadPos[4], uHeadDir[4];
        varying vec2 vQ; varying vec4 vC; varying float vSeed; varying vec3 vSun; uniform vec3 uSunDir, uSkyLight, uSunLight;
        void main(){
          vQ = position.xy; vSeed = aLook.w; vSun = mat3(viewMatrix) * uSunDir;
          vec3 l = vec3(1.);
          if (uLit > .5) {
            l = uSkyLight + uSunLight * .5 + texture2D(uLightField, (aPos.xz - uLightFieldRect.xy) * uLightFieldRect.zw).rgb * .16;
            for (int i = 0; i < 4; i++) { vec3 d = aPos - uHeadPos[i].xyz; float n = length(d); l += vec3(1., .95, .86) * .55 * smoothstep(.8, .98, dot(d / max(n, .1), uHeadDir[i].xyz)) * step(.01, uHeadPos[i].w) / (1. + n * .08); }
          }
          vC = vec4(aColor * l, aLook.y);
          // Puffs roll slowly as they rise.
          float spin = uLit > .5 ? aLook.w + (aLook.z + 1.) * .35 : aLook.w, c = cos(spin), s = sin(spin);
          vec4 v = viewMatrix * vec4(aPos, 1.);
          v.xy += mat2(c, s, -s, c) * position.xy * aLook.x;
          gl_Position = aLook.y <= 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec4 vC; varying float vSeed; varying vec3 vSun; uniform float uLit, uTime;
        ${NOISE_GLSL}
        void main(){
          float r = dot(vQ, vQ), a = 1. - r; if (a <= 0.) discard;
          if (uLit < .5) { gl_FragColor = vec4(vC.rgb, vC.a * a * a); return; }
          // Billows: noise that churns eats into the edge of each puff, and the side towards the light is brighter.
          vec2 p = vQ * 1.7 + vSeed * 9.; float n = vnoise(p * 1.6 + uTime * .5) * .6 + vnoise(p * 3.7 - uTime * .7) * .28 + vnoise(p * 8.) * .12;
          float body = smoothstep(.12, .85, a + (n - .5) * .9); vec3 nrm = normalize(vec3(vQ + (n - .5) * .8, sqrt(max(a, .02))));
          gl_FragColor = vec4(vC.rgb * (.72 + .55 * max(dot(nrm, vSun), 0.) + .3 * (n - .5)), vC.a * body);
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 4 : 3;
    this.mesh.layers.set(1);
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, color: THREE.Color, o: { size0: number; size1: number; life: number; alpha: number; gravity: number }) {
    const i = this.next;
    this.next = (i + 1) % MAX;
    p.toArray(this.pos, i * 3);
    v.toArray(this.vel, i * 3);
    color.toArray(this.color, i * 3);
    this.life.set([0, o.life, o.size0, o.size1], i * 4);
    this.look[i * 4 + 3] = Math.random() * 6.28;
    this.alpha[i] = o.alpha;
    this.gravity[i] = o.gravity;
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      const o = i * 4, q = i * 3, dur = this.life[o + 1]!;
      if (!dur) continue;
      const age = (this.life[o]! += dt);
      if (age >= dur) { this.life[o + 1] = 0; this.look[o + 1] = 0; continue; }
      const t = age / dur, drag = Math.exp(-1.4 * dt);
      this.vel[q + 1]! -= this.gravity[i]! * dt;
      for (let k = 0; k < 3; k++) { this.vel[q + k]! *= drag; this.pos[q + k]! += this.vel[q + k]! * dt; }
      this.look[o] = this.life[o + 2]! + (this.life[o + 3]! - this.life[o + 2]!) * Math.sqrt(t);
      this.look[o + 1] = this.alpha[i]! * (1 - t) * Math.min(1, age * 18);
      this.look[o + 2] = age;
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }
}

export interface EffectCar { id: number; pipes: THREE.Vector3[]; rear: THREE.Vector3[]; vx: number; vz: number; speed: number; slip: number; burn: number; offRoad: boolean }

export class Effects {
  readonly group = new THREE.Group();
  private readonly mist = new Particles(false);
  private readonly sparks = new Particles(true);
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor() { this.group.add(this.mist.mesh, this.sparks.mesh); }

  car(e: EffectCar, dt: number) {
    // The burnt gas is seen for a moment as thin, warm haze.
    for (const p of e.pipes) if (Math.random() < e.burn * dt * 16) {
      this.v.set(e.vx * 0.55 + (Math.random() - 0.5), 0.35 + Math.random() * 0.4, e.vz * 0.55 + (Math.random() - 0.5));
      this.mist.emit(p, this.v, this.c.set('#b9b4ae'), { size0: 0.1, size1: 0.9, life: 0.7, alpha: 0.07, gravity: -0.5 });
    }
    const wet = G.uWetness.value, spray = wet * Math.min(1, Math.max(0, (e.speed - 10) / 45));
    const smoke = e.slip > 0.25 ? e.slip * (1 - wet * 0.6) : 0;
    for (const p of e.rear) {
      if (Math.random() < spray * dt * 75) {
        this.v.set(e.vx * 0.45 + (Math.random() - 0.5) * 3, 1.2 + Math.random() * 2.2, e.vz * 0.45 + (Math.random() - 0.5) * 3);
        this.mist.emit(p, this.v, this.c.set('#c4ccd4'), { size0: 0.22, size1: 1.7 + e.speed * 0.016, life: 0.75, alpha: 0.16 * spray + 0.03, gravity: 1.5 });
      }
      if (Math.random() < smoke * dt * 85) {
        this.v.set(e.vx * 0.25 + (Math.random() - 0.5) * 2, 0.7 + Math.random(), e.vz * 0.25 + (Math.random() - 0.5) * 2);
        this.mist.emit(p, this.v, this.c.set('#d6d3ce'), { size0: 0.24, size1: 2.9, life: 2.1, alpha: 0.3 * smoke, gravity: -0.35 });
      }
      if (e.offRoad && e.speed > 6 && Math.random() < dt * 40) {
        this.v.set(e.vx * 0.3 + (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, e.vz * 0.3 + (Math.random() - 0.5) * 3);
        this.mist.emit(p, this.v, this.c.set('#6b5a44'), { size0: 0.15, size1: 1.0, life: 0.7, alpha: 0.28, gravity: 6 });
      }
    }
  }

  impact(at: THREE.Vector3, strength: number, vx: number, vz: number) {
    for (let i = 0; i < Math.min(40, strength * 4); i++) {
      this.v.set(vx * 0.5 + (Math.random() - 0.5) * 9, Math.random() * 5, vz * 0.5 + (Math.random() - 0.5) * 9);
      this.sparks.emit(at, this.v, this.c.setRGB(14, 6, 1.6), { size0: 0.035, size1: 0.012, life: 0.35 + Math.random() * 0.5, alpha: 1, gravity: 11 });
    }
  }

  update(dt: number) { this.mist.update(dt); this.sparks.update(dt); }
}
