import * as THREE from 'three';
import { clamp, damp } from '@shared/math.ts';
import type { Build } from '@shared/vehicle/build.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { cabinGeometry, type CabinLayout, CABINS, FORE, UPPER } from './cabin.ts';
import { carFit, type CarGeometry, carGeometry, type Level } from './carBody.ts';
import { type KitGeometry, kitGeometry, kitKey } from './carKit.ts';
import { CarMaterials, mirrorMat } from './carMaterials.ts';
import { rimShare, type WheelGeometry, wheelGeometry } from './carWheel.ts';
import { ExhaustFlame } from './exhaustFlame.ts';
import { Dash, type DashState } from './dash.ts';
import { decalKey, decalTexture } from './decals.ts';

export interface CarPose {
  x: number; y: number; z: number; yaw: number;
  /** Track gradient along the car's heading. */
  grade: number;
  /** Slope of the ground toward the car's left. */
  bank?: number;
  vf: number; vl: number; yawRate: number;
  steer: number;
  braking: boolean;
  boosting: boolean;
}

let blobTex: THREE.CanvasTexture | undefined;
/** Soft contact shadow; the moon alone is too faint to seat a car on the road. */
function blob() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const x = c.getContext('2d')!;
  x.filter = 'blur(9px)';
  x.fillStyle = '#000';
  x.fillRect(14, 16, 36, 96);
  return (blobTex = new THREE.CanvasTexture(c));
}
/** Instruments seen from outside: a faint glow is all that carries. */
const idleScreen = new THREE.MeshBasicMaterial({ color: '#0b0f12' });

type BodyPart = Exclude<keyof CarGeometry, 'headPos' | 'sideSeams' | 'topSeams' | 'sill' | 'floor'>;
type KitPart = Exclude<keyof KitGeometry, 'exhausts'>;
const LEVELS: readonly Level[] = [0, 1, 2];
/** Turns of the steering wheel for each radian at the road wheels. */
const RACK = 3.6;

export class CarView {
  readonly group = new THREE.Group();
  readonly geo: CarGeometry;
  exhausts: THREE.Vector3[] = [];
  readonly hubs: THREE.Vector3[] = [];
  build!: Build;
  /** A box round the whole car, wings and all, in its own space. */
  readonly half: THREE.Vector3; readonly centre: THREE.Vector3;
  /** Where the driver's eyes are, on the car's springs. */
  readonly seat = new THREE.Object3D();
  /** Where the rear-view mirror hangs. */
  readonly rearView = new THREE.Object3D();
  private readonly body = new THREE.Group();
  private readonly wheels: { steer: THREE.Group; spin: THREE.Group }[] = [];
  private readonly mat: CarMaterials;
  private readonly flame: ExhaustFlame;
  private readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly glow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private angle = 0;
  private lastVf = 0;
  private af = 0;
  private pitch = 0;
  private roll = 0;
  private pitchV = 0;
  private rollV = 0;
  private readonly bodyParts: { mesh: THREE.Mesh; part: BodyPart }[] = [];
  private readonly kitParts: { mesh: THREE.Mesh; part: KitPart }[] = [];
  private readonly wheelParts: { mesh: THREE.Mesh; part: keyof WheelGeometry }[] = [];
  private readonly body3: CarGeometry[];
  private kit3: KitGeometry[] = [];
  private wheel3: WheelGeometry[] = [];
  private level: Level = 0;
  /** Small things that need not be drawn far away, and the cabin, which goes sooner. */
  private readonly small: THREE.Mesh[] = [];
  private readonly inside: THREE.Object3D[] = [];
  private readonly cabin: Record<'soft' | 'metal' | 'screens' | 'mirror' | 'steering' | 'driver' | 'helmet', THREE.Mesh>;
  private readonly layout: CabinLayout;
  private readonly arms: { side: number; upper: THREE.Mesh; fore: THREE.Mesh }[] = [];
  private readonly column = new THREE.Group();
  private readonly baseY: () => number;
  private dash: Dash | null = null;
  private keys = { kit: '', wheel: '', decal: '', cage: '' };
  private first = false;

  constructor(readonly spec: CarSpec, build: Build) {
    const g = (this.geo = carGeometry(spec));
    this.body3 = [g, carGeometry(spec, 1), carGeometry(spec, 2)];
    this.half = new THREE.Vector3(spec.body.width / 2 + 0.2, 0.95, spec.body.length / 2 + 0.35); this.centre = new THREE.Vector3(0, 1, (spec.cgToFront - spec.cgToRear) / 2);
    this.mat = new CarMaterials(g);
    const M = this.mat, empty = new THREE.BufferGeometry();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, cast = false) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      // Drawn before the scenery they cover.
      if (!mat.transparent) m.renderOrder = -5;
      parent.add(m);
      return m;
    };
    const bodyPart = (part: BodyPart, mat: THREE.Material, cast = false) => { const mesh = add(g[part], mat, this.body, cast); this.bodyParts.push({ mesh, part }); return mesh; };
    const kitPart = (part: KitPart, mat: THREE.Material, cast = false) => { const mesh = add(empty, mat, this.body, cast); this.kitParts.push({ mesh, part }); return mesh; };
    bodyPart('paint', M.paint, true); bodyPart('trim', M.trim, true); bodyPart('metal', M.metal);
    this.small.push(bodyPart('grille', M.grille)); bodyPart('liner', M.liner); bodyPart('head', M.head); bodyPart('tail', M.tail);
    kitPart('aero', M.aero, true); this.small.push(kitPart('fittings', M.trim), kitPart('pipes', M.metal)); kitPart('lamps', M.head);
    // --- Cabin
    const cab = cabinGeometry(carFit(spec), build.cage, 0), L = (this.layout = cab.layout);
    const room = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.body) => { const m = add(geo, mat, parent); this.inside.push(m); return m; };
    this.column.position.copy(L.hub); this.column.rotation.x = L.tilt; this.body.add(this.column);
    this.cabin = { soft: room(cab.soft, M.soft), metal: room(cab.metal, M.cabinMetal), screens: room(cab.screens, idleScreen), mirror: room(cab.mirror, mirrorMat), steering: room(cab.steering, M.soft, this.column), driver: room(cab.driver, M.soft), helmet: room(cab.helmet, M.trim) };
    for (const side of [1, -1]) this.arms.push({ side, upper: room(cab.upperArm, M.soft), fore: room(cab.foreArm, M.soft) });
    this.seat.position.copy(L.eye); this.rearView.position.copy(L.mirror); this.body.add(this.seat, this.rearView);
    // Back to front: what is inside, then the covers over it.
    this.small.push(kitPart('decal', M.decal)); bodyPart('glass', M.glass, true).renderOrder = 2;
    this.small.push(bodyPart('lens', M.lens)); bodyPart('redLens', M.redLens);
    this.flame = new ExhaustFlame(this.body, this.group);
    for (let i = 0; i < 4; i++) {
      const steer = new THREE.Group(), spin = new THREE.Group(), wheel = (part: keyof WheelGeometry, mat: THREE.Material, parent: THREE.Object3D, cast = false) => { const mesh = add(empty, mat, parent, cast); this.wheelParts.push({ mesh, part }); return mesh; };
      if (i % 2) steer.scale.x = -1; // outer face outward on both sides
      steer.rotation.order = 'YZX';
      wheel('tyre', M.tyre, spin, true); wheel('rim', M.rim, spin);
      steer.add(spin);
      this.small.push(wheel('caliper', M.caliper, steer));
      this.group.add(steer); this.wheels.push({ steer, spin }); this.hubs.push(new THREE.Vector3());
    }
    const long = spec.body.length, wide = spec.body.width, midZ = (spec.cgToFront - spec.cgToRear) / 2;
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(wide * 1.5, long * 1.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob(), transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    this.shadow.position.set(0, 0.015, midZ);
    this.shadow.layers.set(1);
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(wide + 2.2, long + 2.2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
      uniforms: { uColor: { value: new THREE.Color() }, uSize: { value: new THREE.Vector4(wide / 2 + 1.1, long / 2 + 1.1, wide / 2 - 0.12, long / 2 - 0.3) } },
      vertexShader: 'varying vec2 vP; uniform vec4 uSize; void main(){ vP = (uv * 2. - 1.) * uSize.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      // Light from a tube along the sill: strongest just under it, gone within a metre.
      fragmentShader: 'varying vec2 vP; uniform vec4 uSize; uniform vec3 uColor; void main(){ vec2 d = abs(vP) - uSize.zw; float o = length(max(d, 0.)) + min(max(d.x, d.y), 0.) * .35; gl_FragColor = vec4(uColor * exp(-abs(o) * 3.6) * smoothstep(1.05, .6, o), 1.); }',
    }));
    this.glow.position.set(0, 0.02, midZ);
    this.glow.layers.set(1);
    this.group.add(this.body, this.shadow, this.glow);
    this.group.rotation.order = 'YXZ';
    this.baseY = () => this.build.height * (this.build.height < 0 ? 0.045 : 0.07);
    this.setBuild(build);
  }

  /** Dress the car. Only what changed is rebuilt, so this can follow a slider. */
  setBuild(b: Build) {
    this.build = b;
    const fit = carFit(this.spec), { wheelRadius: r, tyreWidth: tw } = this.spec.body, k = this.keys;
    const wheel = `${b.rim}${b.rimSize}`, kit = kitKey(b), decal = decalKey(b);
    this.mat.set(b, r * rimShare(b), r);
    if (k.wheel !== wheel) { k.wheel = wheel; this.wheel3 = LEVELS.map((l) => wheelGeometry(this.spec, b, l)); }
    if (k.kit !== kit) {
      k.kit = kit;
      for (const g of this.kit3) for (const v of Object.values(g)) if (v instanceof THREE.BufferGeometry) v.dispose();
      const near = kitGeometry(fit, b, 0), far = kitGeometry(fit, b, 1);
      this.kit3 = [near, far, far]; this.exhausts = near.exhausts;
      this.flame.place(this.exhausts, !this.spec.cylinders);
    }
    if (k.decal !== decal) { k.decal = decal; this.mat.stickers(decalTexture(b)); }
    if (k.cage !== String(b.cage)) { k.cage = String(b.cage); const c = cabinGeometry(fit, b.cage, 0); this.cabin.soft.geometry = c.soft; }
    this.flame.color(b.trail);
    // Stance. Wide or lifted settings still keep the tyres clear of the bodywork.
    const x = this.spec.body.width / 2 - tw / 2 - 0.004 + b.offset * 0.028, camber = ((b.camber + 1) / 2) * 0.085;
    this.wheels.forEach((w, i) => { const s = i % 2 ? -1 : 1, front = i < 2; this.hubs[i]!.set(s * (fit.furnished ? 0.977 + b.offset * 0.028 : x), r, front ? this.spec.cgToFront : -this.spec.cgToRear); w.steer.position.copy(this.hubs[i]!); w.steer.rotation.z = s * camber; });
    this.use(this.level);
  }

  update(p: CarPose, dt: number) {
    this.group.position.set(p.x, p.y, p.z);
    this.group.rotation.set(-Math.atan(p.grade), p.yaw, Math.atan(p.bank ?? 0), 'YXZ');
    // Body moves on its springs: nose lifts under power, dives under braking, leans out of corners.
    if (dt > 0) this.af = damp(this.af, clamp((p.vf - this.lastVf) / dt, -16, 16), 7, dt);
    this.lastVf = p.vf;
    // Real springs, slightly underdamped: a soft car floats and settles, a race car stays flat.
    const soft = this.spec.feel.soft * (1 - 0.45 * this.build.springs), w = 11.5 / Math.sqrt(0.4 + soft * 0.6), wantPitch = -this.af * 0.0026 * soft, wantRoll = clamp(p.vf * p.yawRate, -18, 18) * 0.0036 * soft;
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.pitchV += ((wantPitch - this.pitch) * w * w - this.pitchV * w * 1.15) * h;
      this.rollV += ((wantRoll - this.roll) * w * w - this.rollV * w * 1.15) * h;
      this.pitch += this.pitchV * h;
      this.roll += this.rollV * h;
    }
    const t = performance.now() / 1000, rough = clamp(Math.abs(p.vf) / 60, 0, 1), b = this.build;
    this.body.rotation.set(this.pitch + b.rake * 0.013 + Math.sin(t * 31) * 0.0009 * rough, 0, this.roll);
    this.body.position.y = this.baseY() + Math.sin(t * 23 + p.x) * 0.003 * rough;

    this.angle += (p.vf / this.spec.body.wheelRadius) * dt;
    this.wheels.forEach((w, i) => {
      w.steer.rotation.y = i < 2 ? p.steer : 0;
      w.spin.rotation.x = this.angle;
    });
    if (this.level === 0) this.pilot(p.steer);

    const dim = 1 - 0.5 * this.mat.smoke;
    this.mat.tail.color.setRGB(p.braking ? 16 * dim : 2.6 * dim, p.braking ? 0.7 : 0.08, p.braking ? 0.45 : 0.05);
    this.flame.update(p.boosting, p.vf, p.vl, dt);
    this.glow.visible = b.glow !== 'off';
    if (this.glow.visible) {
      const c = this.glow.material.uniforms.uColor!.value as THREE.Color;
      if (b.glow === 'cycle') c.setHSL((t * 0.07) % 1, 0.9, 0.55); else c.set(b.glowColor);
      c.multiplyScalar(b.glow === 'breathe' ? 0.55 + 0.75 * (0.5 + 0.5 * Math.sin(t * 1.6)) : 1.25);
    }
  }

  private readonly h = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Vector3();
  private readonly q = new THREE.Vector3();
  private static readonly DOWN = new THREE.Vector3(0, -1, 0);
  /** Turn the wheel with the road wheels, and reach both arms to wherever the hands now are. */
  private pilot(steer: number) {
    const { h, s, e, q, layout: L } = this;
    this.column.children[0]!.rotation.z = -clamp(steer * RACK, -2.1, 2.1);
    this.column.updateMatrix(); this.column.children[0]!.updateMatrix();
    for (const a of this.arms) {
      // Wrist: just outside the rim, where the glove ends.
      h.set(a.side * (L.grip + 0.036), 0.008, -0.012).applyMatrix4(this.column.children[0]!.matrix).applyMatrix4(this.column.matrix);
      s.set(L.shoulder.x + a.side * 0.19, L.shoulder.y, L.shoulder.z);
      const d = Math.min(s.distanceTo(h), UPPER + FORE - 0.002), along = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d), off = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
      q.copy(h).sub(s).normalize();
      // Elbows hang down and a little outwards.
      e.set(a.side * 0.45, -1, -0.1).addScaledVector(q, -e.dot(q)).normalize().multiplyScalar(off).addScaledVector(q, along).add(s);
      a.upper.position.copy(s); a.upper.quaternion.setFromUnitVectors(CarView.DOWN, q.copy(e).sub(s).normalize());
      a.fore.position.copy(e); a.fore.quaternion.setFromUnitVectors(CarView.DOWN, q.copy(h).sub(e).normalize());
    }
  }

  /** Sit in the car: hide the helmet and bring the instruments to life. */
  drive(on: boolean) {
    if (on === this.first) return;
    this.first = on;
    this.cabin.helmet.visible = !on;
    if (on && !this.dash) this.dash = new Dash(CABINS[this.spec.id]!);
    this.cabin.screens.material = on ? new THREE.MeshBasicMaterial({ map: this.dash!.texture, color: new THREE.Color(1.1, 1.1, 1.1) }) : idleScreen;
    // From inside, the film on the windows would only darken the view.
    this.mat.glass.visible = !on;
    if (!on) this.room = 0;
  }
  /** How brightly the cabin is lit for the one inside. */
  set room(v: number) { this.mat.room = v; }
  get driving() { return this.first; }
  instruments(s: DashState, dt: number) { if (this.first) this.dash?.update(s, dt); }

  /** Swap to simpler geometry when the car is small on screen. */
  setDistance(d: number) {
    // A little slack at each edge, so a car holding station does not flicker between two models.
    const was = this.level, edge = (at: number, k: number) => at * (was < k ? 1.08 : 0.94);
    this.level = this.first || d < edge(11, 1) ? 0 : d < edge(38, 2) ? 1 : 2;
    if (this.level !== was) this.use(this.level);
    for (const m of this.small) m.visible = d < 45;
    const near = d < 38;
    for (const m of this.inside) m.visible = near && !(this.first && m === this.cabin.helmet);
  }
  private use(level: Level) {
    const b = this.body3[level]!, k = this.kit3[level]!, w = this.wheel3[level]!;
    for (const p of this.bodyParts) p.mesh.geometry = b[p.part];
    for (const p of this.kitParts) p.mesh.geometry = k[p.part];
    for (const p of this.wheelParts) p.mesh.geometry = w[p.part];
  }
  /** The simplest model stands in for reflections and shadows, where the difference cannot be seen. */
  simple(on: boolean) { this.use(on ? 2 : this.level); }

  /** World position of a point given in body space. */
  /** How far the boost has come alight, 0 to 1. */
  get burn() { return this.flame.burn; }

  toWorld(p: THREE.Vector3, out = new THREE.Vector3()) {
    this.group.updateMatrixWorld();
    return out.copy(p).applyMatrix4(this.group.matrixWorld);
  }

  dispose() {
    // Body, cabin and wheel geometry are cached for reuse; what belongs to this car alone goes.
    for (const g of this.kit3) for (const v of Object.values(g)) if (v instanceof THREE.BufferGeometry) v.dispose();
    this.mat.dispose(); this.dash?.dispose(); this.flame.dispose();
    for (const m of [this.shadow, this.glow]) { m.geometry.dispose(); m.material.dispose(); }
  }
}
