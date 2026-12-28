import * as THREE from 'three';
import { G } from '../render/globals.ts';

const MAX = 700;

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
      uniforms: { uLit: { value: additive ? 0 : 1 }, uLightField: G.uLightField, uLightFieldRect: G.uLightFieldRect, uHeadPos: G.uHeadPos, uHeadDir: G.uHeadDir },
      vertexShader: /* glsl */ `
        attribute vec3 aPos, aColor; attribute vec4 aLook;
        uniform float uLit; uniform sampler2D uLightField; uniform vec4 uLightFieldRect, uHeadPos[4], uHeadDir[4];
        varying vec2 vQ; varying vec4 vC;
        void main(){
          vQ = position.xy;
          vec3 l = vec3(1.);
          if (uLit > .5) {
            l = vec3(.05, .06, .075) + texture2D(uLightField, (aPos.xz - uLightFieldRect.xy) * uLightFieldRect.zw).rgb * .16;
            for (int i = 0; i < 4; i++) { vec3 d = aPos - uHeadPos[i].xyz; float n = length(d); l += vec3(1., .95, .86) * .55 * smoothstep(.8, .98, dot(d / max(n, .1), uHeadDir[i].xyz)) * step(.01, uHeadPos[i].w) / (1. + n * .08); }
          }
          vC = vec4(aColor * l, aLook.y);
          float c = cos(aLook.w), s = sin(aLook.w);
          vec4 v = viewMatrix * vec4(aPos, 1.);
          v.xy += mat2(c, s, -s, c) * position.xy * aLook.x;
          gl_Position = aLook.y <= 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec4 vC;
        void main(){ float a = 1. - dot(vQ, vQ); if (a <= 0.) discard; gl_FragColor = vec4(vC.rgb, vC.a * a * a); }`,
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
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }
}

const POINTS = 26;
/** Emissive ribbon left behind by a boosting car. Bright enough to feed the bloom pass. */
class Trail {
  readonly mesh: THREE.Mesh;
  private readonly pts: { p: THREE.Vector3; a: number }[] = [];
  private readonly pos = new Float32Array(POINTS * 6);
  private readonly fade = new Float32Array(POINTS * 2);
  private readonly geo = new THREE.BufferGeometry();

  constructor(mat: THREE.Material) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aFade', new THREE.BufferAttribute(this.fade, 1).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }

  update(at: THREE.Vector3, on: boolean, dt: number) {
    for (const q of this.pts) q.a -= dt * 2.3;
    while (this.pts.length && this.pts[this.pts.length - 1]!.a <= 0) this.pts.pop();
    if (on && (!this.pts[0] || this.pts[0].p.distanceToSquared(at) > 0.8)) this.pts.unshift({ p: at.clone(), a: 1 });
    if (this.pts.length > POINTS) this.pts.length = POINTS;
    this.mesh.visible = this.pts.length > 1;
    if (!this.mesh.visible) return;
    for (let i = 0; i < POINTS; i++) {
      const q = this.pts[Math.min(i, this.pts.length - 1)]!, w = 0.05 * Math.max(0, q.a);
      const p = i === 0 && on ? at : q.p;
      this.pos.set([p.x, p.y - w, p.z, p.x, p.y + w, p.z], i * 6);
      this.fade[i * 2] = this.fade[i * 2 + 1] = i < this.pts.length ? Math.max(0, q.a) : 0;
    }
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('aFade').needsUpdate = true;
  }
  dispose() { this.geo.dispose(); }
}

export interface EffectCar { id: number; trailAt: THREE.Vector3[]; rear: THREE.Vector3[]; vx: number; vz: number; speed: number; slip: number; boosting: boolean; offRoad: boolean }

export class Effects {
  readonly group = new THREE.Group();
  private readonly mist = new Particles(false);
  private readonly sparks = new Particles(true);
  private readonly trails = new Map<number, Trail[]>();
  private readonly trailMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float aFade; varying float v; void main(){ v = aFade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying float v; void main(){ gl_FragColor = vec4(mix(vec3(.3, 1.2, 5.), vec3(3., 7., 13.), v * v) * v * v, 1.); }',
  });
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor() { this.group.add(this.mist.mesh, this.sparks.mesh); }

  car(e: EffectCar, dt: number) {
    let t = this.trails.get(e.id);
    if (!t) {
      t = e.trailAt.map(() => new Trail(this.trailMat));
      t.forEach((x) => this.group.add(x.mesh));
      this.trails.set(e.id, t);
    }
    t.forEach((x, i) => x.update(e.trailAt[i]!, e.boosting, dt));

    const wet = G.uWetness.value, spray = wet * Math.min(1, Math.max(0, (e.speed - 10) / 45));
    const smoke = e.slip > 0.25 ? e.slip * (1 - wet * 0.6) : 0;
    for (const p of e.rear) {
      if (Math.random() < spray * dt * 75) {
        this.v.set(e.vx * 0.45 + (Math.random() - 0.5) * 3, 1.2 + Math.random() * 2.2, e.vz * 0.45 + (Math.random() - 0.5) * 3);
        this.mist.emit(p, this.v, this.c.set('#c4ccd4'), { size0: 0.22, size1: 1.7 + e.speed * 0.016, life: 0.75, alpha: 0.16 * spray + 0.03, gravity: 1.5 });
      }
      if (Math.random() < smoke * dt * 60) {
        this.v.set(e.vx * 0.25 + (Math.random() - 0.5) * 2, 0.7 + Math.random(), e.vz * 0.25 + (Math.random() - 0.5) * 2);
        this.mist.emit(p, this.v, this.c.set('#d6d3ce'), { size0: 0.3, size1: 2.3, life: 1.3, alpha: 0.2 * smoke, gravity: -0.4 });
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

  forget(id: number) {
    for (const t of this.trails.get(id) ?? []) { this.group.remove(t.mesh); t.dispose(); }
    this.trails.delete(id);
  }
  update(dt: number) { this.mist.update(dt); this.sparks.update(dt); }
}
