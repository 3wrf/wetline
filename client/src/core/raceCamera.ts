import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '@shared/math.ts';

export type CameraMode = 'chase' | 'far' | 'bonnet';
const MODES: CameraMode[] = ['chase', 'far', 'bonnet'];
export interface CameraSubject { x: number; y: number; z: number; yaw: number; vf: number; vl: number; grade: number; boosting: boolean; height: number }

export class RaceCamera {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.12, 2400);
  mode: CameraMode = 'chase';
  private yaw = 0;
  private fov = 60;
  private shake = 0;
  private orbit = 0.7;
  private y = 0;
  private side = 0;
  private back = 0;
  private spin = 0;
  /** Keeps the chase camera on the track side of the barriers. */
  confine: (p: THREE.Vector3) => void = () => {};

  constructor() { this.camera.layers.enable(1); }
  next() { this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]!; }
  kick(amount: number) { this.shake = Math.min(1, this.shake + amount); }

  snap(s: CameraSubject) { this.yaw = s.yaw; this.y = s.y; this.shake = 0; }

  /** `intro` runs from 1 to 0 while the car waits on the grid. */
  follow(s: CameraSubject, dt: number, aspect: number, intro = 0) {
    const cam = this.camera, speed = Math.hypot(s.vf, s.vl), k = clamp(speed / 75, 0, 1);
    // Look partly along the direction of travel, so a slide shows where the car is going.
    const drift = speed > 6 ? clamp(Math.atan2(s.vl, Math.abs(s.vf)), -0.6, 0.6) : 0;
    this.yaw += wrapAngle(s.yaw + drift * 0.55 - this.yaw) * (1 - Math.exp(-7.5 * dt));
    this.y = damp(this.y, s.y, 14, dt);
    this.shake = damp(this.shake, 0, 5, dt);
    const t = performance.now() / 1000, j = this.shake * 0.16 + k * k * 0.008;
    const jx = Math.sin(t * 47) * j, jy = Math.sin(t * 61 + 2) * j;
    this.fov = damp(this.fov, (this.mode === 'bonnet' ? 66 : 56) + k * 15 + (s.boosting ? 7 : 0), 5, dt);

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

  /** Slow turn around a parked car, for the menu and garage. `side` shifts the car across the frame. */
  showroom(s: CameraSubject, dt: number, aspect: number, shift: number, drag: number, back = 1) {
    // A flick keeps turning and eases off; panels slide the car across rather than jumping it.
    if (drag && dt > 0) this.spin = clamp(drag / dt, -5, 5); else this.spin = damp(this.spin, 0.06, 3.2, dt);
    this.orbit += drag || this.spin * dt;
    this.back = this.back ? damp(this.back, back, 5, dt) : back;
    this.side = this.side ? damp(this.side, shift, 5, dt) : shift;
    const a = s.yaw + this.orbit, r = aspect < 1 ? 8.5 : lerp(7.4, 5.9, clamp((aspect - 1) / 0.7, 0, 1)) * (this.back || back), cam = this.camera;
    cam.position.set(s.x + Math.sin(a) * r, s.y + 1.18, s.z + Math.cos(a) * r);
    this.confine(cam.position);
    cam.up.set(0, 1, 0);
    // Slide the aim sideways so panels do not cover the car.
    const rx = Math.cos(a), rz = -Math.sin(a);
    cam.lookAt(s.x + rx * this.side, s.y + (aspect < 1 ? 0.1 : 0.62), s.z + rz * this.side);
    this.fov = 42;
    this.lens(aspect);
  }

  private lens(aspect: number) {
    this.camera.aspect = aspect;
    // Hold horizontal view on narrow windows.
    this.camera.fov = aspect < 1.3 ? Math.min(92, this.fov * lerp(1.45, 1, clamp((aspect - 0.5) / 0.8, 0, 1))) : this.fov;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
