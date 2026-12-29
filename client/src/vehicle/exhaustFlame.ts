import * as THREE from 'three';
import { clamp, damp } from '@shared/math.ts';
import { G } from '../render/globals.ts';
import { NOISE_GLSL } from '../render/patch.ts';

/** Seconds for the boost to come fully alight, and to die away. */
const RISE = 0.95, FALL = 0.38;
const BOX = new THREE.Vector3(0.24, 0.2, 1.3);

const vertexShader = /* glsl */ `
  varying vec3 vAt; varying vec3 vEye;
  void main(){ vAt = position; vEye = (inverse(modelViewMatrix) * vec4(0., 0., 0., 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

// Burning gas has no surface: each pixel walks through it and adds up the light it meets.
const fragmentShader = /* glsl */ `
  varying vec3 vAt; varying vec3 vEye;
  uniform float uBurn, uPop, uHeat, uLength, uBend, uSeed, uClock; uniform vec3 uTint;
  ${NOISE_GLSL}
  const vec3 ORANGE = vec3(1., .3, .055);
  void main(){
    vec3 dir = normalize(vAt - vEye), size = vec3(${BOX.x.toFixed(2)}, ${BOX.y.toFixed(2)}, ${BOX.z.toFixed(2)});
    vec3 lo = vec3(-size.xy, -size.z), hi = vec3(size.xy, .02), a = (lo - vEye) / dir, b = (hi - vEye) / dir, n = min(a, b), f = max(a, b);
    float t0 = max(max(n.x, max(n.y, n.z)), 0.), t1 = min(f.x, min(f.y, f.z));
    if (t1 <= t0) discard;
    const int STEPS = 18;
    float dt = (t1 - t0) / float(STEPS), t = t0 + dt * hash21(gl_FragCoord.xy + fract(uClock) * 61.);
    vec3 light = vec3(0.);
    for (int i = 0; i < STEPS; i++, t += dt) {
      vec3 p = vEye + dir * t;
      float back = max(-p.z, 0.), z = back / uLength;
      if (z > 1.5) continue;
      // Eddies ride back with the gas and tear it more the further it gets from the pipe.
      vec2 swirl = vec2(vnoise(vec2(p.z * 6. + uClock * 21. + uSeed, p.y * 9. + uSeed)), vnoise(vec2(p.z * 6. + uClock * 23. + uSeed * 1.7, p.x * 9. + 40.))) - .5;
      vec2 q = p.xy + swirl * (.015 + .1 * z) * smoothstep(0., .35, z); q.x -= uBend * back * back; q.y -= back * back * .06;
      float lick = vnoise(vec2(p.z * 11. + uClock * 38., uSeed * 3. + (q.x + q.y) * 14.)), end = z + (lick - .5) * .75 * z;
      float r = (.03 + .05 * smoothstep(0., .5, z)) * (.65 + .35 * uBurn), d2 = dot(q, q) / (r * r);
      float veil = exp(-d2 * 1.3) * (1. - smoothstep(.35, 1., end));
      // The hot jet inside, with the standing beads a fast exhaust shows.
      float jet = exp(-d2 * 6.) * (1. - smoothstep(.1, .62, end)) * (.75 + .25 * cos(back * 46.));
      vec3 outer = mix(ORANGE, uTint, uBurn * (1. - .75 * smoothstep(.25, .85, z)));
      light += outer * veil * (1.35 * uBurn + 2.4 * uPop) + mix(uTint, vec3(1.), .28) * jet * 5.5 * uBurn * uBurn;
      // The pipe itself stays hot for a while after.
      light += ORANGE * uHeat * .9 * exp(-back * 60.) * exp(-pow(length(p.xy) / .036, 6.));
    }
    gl_FragColor = vec4(light * dt * 13., 1.);
  }`;

/** What the boost does at the back of one car: flames at the pipes, and their light on the road. */
export class ExhaustFlame {
  /** 0 to 1: how far the boost has come alight. Eased both ways, so everything that follows it moves smoothly. */
  burn = 0;
  readonly road: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private press = 0;
  private heat = 0;
  private pop = 0;
  private lit = false;
  private electric = false;
  private bend = 0;
  private clock = Math.random() * 50;
  private readonly tint = new THREE.Color();
  private readonly shared = { uBurn: { value: 0 }, uPop: { value: 0 }, uHeat: { value: 0 }, uLength: { value: 0.1 }, uBend: { value: 0 }, uClock: { value: 0 }, uTint: { value: this.tint }, uNoise: G.uNoise };
  private readonly flames: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>[] = [];
  private readonly box = new THREE.BoxGeometry(BOX.x * 2, BOX.y * 2, BOX.z + 0.02).translate(0, 0, 0.01 - BOX.z / 2);

  constructor(body: THREE.Object3D, ground: THREE.Object3D) {
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(this.box, new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...this.shared, uSeed: { value: 3 + i * 17.3 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      f.visible = false; f.renderOrder = 5; body.add(f); this.flames.push(f);
    }
    this.road = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, uniforms: { uColor: { value: new THREE.Color() } },
      vertexShader: 'varying vec2 vP; void main(){ vP = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'varying vec2 vP; uniform vec3 uColor; void main(){ float r = length(vP * vec2(1.15, 1.)); gl_FragColor = vec4(uColor * smoothstep(1., .2, r) / (1. + r * r * 14.), 1.); }',
    }));
    this.road.layers.set(1); this.road.visible = false; ground.add(this.road);
  }

  /** Put a flame at each pipe. An electric car burns nothing: only its light shows on the road. */
  place(pipes: readonly THREE.Vector3[], electric: boolean) {
    this.electric = electric;
    this.flames.forEach((f, i) => { const at = pipes[i]; f.userData.on = !!at && !electric; if (at) f.position.copy(at); });
    const first = pipes[0];
    this.road.userData.on = !!first;
    if (first) this.road.position.set(0, 0.02, Math.min(...pipes.map((p) => p.z)) - 0.35);
  }
  color(c: string) { this.tint.set(c); }

  update(on: boolean, vf: number, vl: number, dt: number) {
    this.clock = (this.clock + dt) % 200;
    this.press = clamp(this.press + (on ? dt / RISE : -dt / FALL), 0, 1);
    this.burn = this.press * this.press * (3 - 2 * this.press);
    // Fuel left in the pipes catches once as the boost is let go.
    if (this.lit && !on && this.press > 0.55 && !this.electric) this.pop = 1;
    this.lit = on;
    this.pop = damp(this.pop, 0, 9, dt);
    this.heat = damp(this.heat, this.burn, this.burn > this.heat ? 1.6 : 0.8, dt);
    this.bend = damp(this.bend, clamp(-vl / (Math.abs(vf) + 15), -0.5, 0.5), 7, dt);
    const s = this.shared, wave = 1 + 0.07 * Math.sin(this.clock * 17) + 0.05 * Math.sin(this.clock * 29 + 1);
    s.uBurn.value = this.burn; s.uPop.value = this.pop; s.uHeat.value = this.heat; s.uBend.value = this.bend; s.uClock.value = this.clock;
    s.uLength.value = Math.min(BOX.z / 1.25, (0.1 + 0.62 * this.burn * (0.85 + 0.3 * clamp(Math.abs(vf) / 70, 0, 1)) + 0.22 * this.pop) * wave);
    const show = this.burn > 0.004 || this.pop > 0.02 || this.heat > 0.02;
    for (const f of this.flames) f.visible = show && f.userData.on;
    this.road.visible = !!this.road.userData.on && (this.burn > 0.02 || this.pop > 0.05);
    if (this.road.visible) {
      const lit = this.burn * this.burn, c = this.road.material.uniforms.uColor!.value as THREE.Color;
      c.setRGB(1, 0.35, 0.08).multiplyScalar((this.electric ? 0 : 0.1 * lit) + 0.2 * this.pop);
      c.r += this.tint.r * lit * 0.32; c.g += this.tint.g * lit * 0.32; c.b += this.tint.b * lit * 0.32;
      c.multiplyScalar(wave);
    }
  }

  dispose() { this.box.dispose(); for (const f of this.flames) f.material.dispose(); this.road.geometry.dispose(); this.road.material.dispose(); }
}
