import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '@shared/math.ts';

import type { ViewId } from './settings.ts';

const MODES: ViewId[] = ['chase', 'far', 'driver', 'bonnet'];
/** Where the garage looks for each group of options: height of the aim, share of the usual distance, camera height, along the car, angle from the nose. */
const FOCUS: Record<string, readonly [number, number, number, number, number | null]> = { car: [0.62, 1, 1.18, 0, null], wheels: [0.4, 0.55, 0.62, 1.1, 1.15], stance: [0.42, 0.82, 0.55, 0, 1.45], lights: [0.55, 0.85, 0.85, 0, 0.5], plate: [0.62, 0.5, 0.75, -1.9, Math.PI + 0.35], body: [0.62, 0.98, 1.5, 0, null], drive: [0.62, 1, 1.18, 0, null] };
export interface CameraSubject { x: number; y: number; z: number; yaw: number; vf: number; vl: number; grade: number; burn: number; height: number }

export class RaceCamera {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.12, 4200);
  mode: ViewId = 'chase';
  private yaw = 0;
  private fov = 60;
  private shake = 0;
  private orbit = 0.7;
  private y = 0;
  private side = 0;
  private back = 0;
  private spin = 0;
  private goal: number | null = null;
  /** Keeps the chase camera on the track side of the barriers. */
  confine: (p: THREE.Vector3) => void = () => {};

  constructor() { this.camera.layers.enable(1); }
  next() { return (this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]!); }
  kick(amount: number) { this.shake = Math.min(1, this.shake + amount); }

  snap(s: CameraSubject) { this.yaw = s.yaw; this.y = s.y; this.shake = 0; }

  private look = 0;
  private nod = 0;
  private lean = 0;
  private readonly aimAt = new THREE.Vector3();
  /** Leaving the driver's seat puts the lens back to its usual reach. */
  private near(n: number) { if (this.camera.near !== n) this.camera.near = n; }

  /**
   * From the driver's seat. `head` is the seat's place in the world, on the car's springs. The eyes lead into the corner,
   * the head is pushed about by the car, and `glance` turns it to a side window.
   */
  ride(head: THREE.Object3D, s: CameraSubject & { yawRate: number; steer: number }, brake: number, glance: number, dt: number, aspect: number) {
    const cam = this.camera, speed = Math.hypot(s.vf, s.vl), k = clamp(speed / 75, 0, 1), side = clamp(s.vf * s.yawRate, -16, 16) / 16;
    const drift = speed > 5 ? clamp(Math.atan2(s.vl, Math.abs(s.vf)), -0.7, 0.7) : 0;
    this.look = damp(this.look, glance ? glance * 1.25 : clamp(s.steer * 0.85 + s.yawRate * 0.16 + drift * 0.6, -0.62, 0.62), glance ? 9 : 4.5, dt);
    this.lean = damp(this.lean, side, 5, dt); this.nod = damp(this.nod, brake, 5, dt);
    this.shake = damp(this.shake, 0, 5, dt);
    const t = performance.now() / 1000, j = this.shake * 0.05 + k * k * 0.0011;
    head.updateWorldMatrix(true, false);
    cam.position.set(-this.lean * 0.035 + Math.sin(this.look) * 0.05, Math.sin(t * 53) * j - this.nod * 0.012 - Math.abs(this.lean) * 0.008, 0.0 + this.nod * 0.035).applyMatrix4(head.matrixWorld);
    this.aimAt.set(Math.sin(this.look), -0.075 - this.nod * 0.03 + Math.sin(t * 41) * j * 0.3, Math.cos(this.look)).transformDirection(head.matrixWorld).add(cam.position);
    // The neck keeps the horizon mostly level while the car rolls.
    cam.up.set(0, 1, 0).applyAxisAngle(new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw)), this.lean * 0.028);
    cam.lookAt(this.aimAt);
    this.fov = damp(this.fov, 60 + k * 9 + s.burn * 4, 5, dt);
    this.near(0.05);
    this.lens(aspect);
    this.yaw = s.yaw; this.y = s.y;
  }

  /** Sit in the parked car and look around by dragging. */
  sit(head: THREE.Object3D, drag: number, dt: number, aspect: number) {
    this.look = clamp(damp(this.look, 0, 0.12, dt) - drag * 0.6, -2.4, 2.4);
    head.updateWorldMatrix(true, false);
    this.camera.position.setFromMatrixPosition(head.matrixWorld);
    this.aimAt.set(Math.sin(this.look), -0.2, Math.cos(this.look)).transformDirection(head.matrixWorld).add(this.camera.position);
    this.camera.up.set(0, 1, 0); this.camera.lookAt(this.aimAt);
    this.fov = 68; this.near(0.05); this.lens(aspect);
  }

  /** `intro` runs from 1 to 0 while the car waits on the grid. */
  follow(s: CameraSubject, dt: number, aspect: number, intro = 0) {
    this.near(0.12);
    const cam = this.camera, speed = Math.hypot(s.vf, s.vl), k = clamp(speed / 75, 0, 1);
    // Look partly along the direction of travel, so a slide shows where the car is going.
    const drift = speed > 6 ? clamp(Math.atan2(s.vl, Math.abs(s.vf)), -0.6, 0.6) : 0;
    this.yaw += wrapAngle(s.yaw + drift * 0.55 - this.yaw) * (1 - Math.exp(-(5.2 + k * 2) * dt));
    this.y = damp(this.y, s.y, 14, dt);
    this.shake = damp(this.shake, 0, 5, dt);
    const t = performance.now() / 1000, j = this.shake * 0.12 + k * k * 0.004;
    const jx = Math.sin(t * 47) * j, jy = Math.sin(t * 61 + 2) * j;
    this.fov = damp(this.fov, (this.mode === 'bonnet' ? 66 : 56) + k * 15 + s.burn * 7, 5, dt);

    if (this.mode === 'bonnet') {
      const f = new THREE.Vector3(Math.sin(s.yaw), s.grade, Math.cos(s.yaw)).normalize();
      cam.position.set(s.x, s.y + s.height * 0.86, s.z).addScaledVector(f, 0.55);
      cam.position.y += jy * 0.5;
      cam.up.set(0, 1, 0);
      cam.lookAt(cam.position.x + f.x * 10, cam.position.y + f.y * 10 - 0.35, cam.position.z + f.z * 10);
    } else {
      const e = intro * intro * (3 - 2 * intro), far = this.mode === 'far', dist = (far ? 8.4 : 5.5) + k * 0.7 - e * 0.6, h = (far ? 2.9 : 1.72) - e * 0.75;
      const turn = this.yaw + e * 2.7, sx = Math.sin(turn), sz = Math.cos(turn), ahead = 5 * (1 - e);
      cam.position.set(s.x - sx * dist + sz * jx, this.y + h - s.grade * dist * 0.75 + jy, s.z - sz * dist - sx * jx);
      this.confine(cam.position);
      cam.up.set(0, 1, 0);
      cam.lookAt(s.x + sx * ahead, this.y + lerp(0.95, 0.8, k) - e * 0.3 + s.grade * ahead, s.z + sz * ahead);
    }
    this.lens(aspect);
  }

  private aim = [0.62, 1, 1.18, 0];
  private focused = 'car';
  /** Swing the parked car's view round to this angle from its nose. */
  turnTo(angle: number) { this.goal = angle; }
  /** Slow turn around a parked car, for the menu and garage. `side` shifts the car across the frame. */
  showroom(s: CameraSubject, dt: number, aspect: number, shift: number, drag: number, back = 1, focus = 'car') {
    this.near(0.12);
    const want = FOCUS[focus] ?? FOCUS.car!;
    for (let i = 0; i < 4; i++) this.aim[i] = damp(this.aim[i]!, want[i] as number, 4, dt);
    // Turning to a new subject takes the short way round, then the slow drift carries on.
    if (focus !== this.focused) { this.focused = focus; this.goal = want[4] === null ? null : want[4]!; }
    if (this.goal !== null) { const d = wrapAngle(this.goal - this.orbit); this.orbit += d * (1 - Math.exp(-4 * dt)); if (Math.abs(d) < 0.02 || drag) this.goal = null; this.spin = 0; }
    // A flick keeps turning and eases off; panels slide the car across rather than jumping it.
    if (drag && dt > 0) this.spin = clamp(drag / dt, -5, 5); else this.spin = damp(this.spin, 0.06, 3.2, dt);
    this.orbit += drag || this.spin * dt;
    this.back = this.back ? damp(this.back, back, 5, dt) : back;
    this.side = this.side ? damp(this.side, shift, 5, dt) : shift;
    const a = s.yaw + this.orbit, r = aspect < 1 ? 8.5 * (this.back || back) * this.aim[1]! : lerp(7.4, 5.9, clamp((aspect - 1) / 0.7, 0, 1)) * (this.back || back) * this.aim[1]!, cam = this.camera, fx = Math.sin(s.yaw) * this.aim[3]!, fz = Math.cos(s.yaw) * this.aim[3]!;
    cam.position.set(s.x + fx + Math.sin(a) * r, s.y + this.aim[2]!, s.z + fz + Math.cos(a) * r);
    this.confine(cam.position);
    cam.up.set(0, 1, 0);
    // Slide the aim sideways so panels do not cover the car.
    // Barriers may keep the camera closer than it wants to be: a wider lens then still shows the whole car.
    const d = Math.max(1, Math.hypot(cam.position.x - s.x - fx, cam.position.z - s.z - fz));
    this.fov = (Math.atan(Math.tan((42 * Math.PI) / 360) * Math.min(1.7, Math.max(1, r / d))) * 360) / Math.PI; this.lens(aspect);
    const half = d * Math.tan((cam.fov * Math.PI) / 360) * aspect, rx = Math.cos(a) * half, rz = -Math.sin(a) * half;
    cam.lookAt(s.x + fx + rx * this.side, s.y + (aspect < 1 ? 0.1 : this.aim[0]!), s.z + fz + rz * this.side);
    cam.updateMatrixWorld();
  }

  private lens(aspect: number) {
    this.camera.aspect = aspect;
    // Hold horizontal view on narrow windows.
    this.camera.fov = aspect < 1.3 ? Math.min(92, this.fov * lerp(1.45, 1, clamp((aspect - 0.5) / 0.8, 0, 1))) : this.fov;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
