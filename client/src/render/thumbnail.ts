import * as THREE from 'three';
import type { Build } from '@shared/vehicle/build.ts';
import { getCar } from '@shared/vehicle/cars.ts';
import { CarView } from '../vehicle/carView.ts';
import { G } from './globals.ts';

const W = 480, H = 216;
/** A picture of one car as built, cut out on nothing. Drawn once, larger than needed, then shrunk for clean edges. */
export function picture(r: THREE.WebGLRenderer, env: THREE.Texture | null, car: string, build: Build): HTMLCanvasElement {
  const scene = new THREE.Scene(), view = new CarView(getCar(car), { ...build, glow: 'off' }), k = 2, rt = new THREE.WebGLRenderTarget(W * k, H * k, { samples: 4, type: THREE.HalfFloatType });
  const sun = new THREE.DirectionalLight('#fff4e2', 3.4), fill = new THREE.HemisphereLight('#dbe8f5', '#5a5550', 1.5), rim = new THREE.DirectionalLight('#bcd6ff', 2.2), cam = new THREE.PerspectiveCamera(7.6, W / H, 0.5, 60);
  sun.position.set(4, 6, 5); rim.position.set(-5, 4, -4);
  scene.environment = env; scene.environmentIntensity = 0.9;
  scene.add(view.group, sun, fill, rim);
  view.update({ x: 0, y: 0, z: 0, yaw: 0, grade: 0, vf: 0, vl: 0, yawRate: 0, steer: 0.3, braking: false, boosting: false }, 0);
  view.setDistance(5);
  // The ground shadow and glow are on a layer this camera does not see.
  cam.position.set(9.6, 3.1, 10.6); cam.lookAt(0, 0.56, 0.02);
  // Lamps and puddles of the circuit outside have no place in the studio.
  const heads = G.uHeadPos.value.map((v) => v.clone()), lamps = G.uLamps.value as unknown;
  for (const v of G.uHeadPos.value) v.set(0, 0, 0, 0);
  if (typeof lamps === 'number') (G.uLamps as { value: unknown }).value = 0;
  const was = r.getRenderTarget(), color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha(), shadows = r.shadowMap.autoUpdate;
  r.shadowMap.autoUpdate = false; r.setClearColor(0, 0); r.setRenderTarget(rt); r.clear(); r.render(scene, cam);
  const px = new Uint16Array(W * H * k * k * 4), num = THREE.DataUtils.fromHalfFloat;
  r.readRenderTargetPixels(rt, 0, 0, W * k, H * k, px);
  r.setRenderTarget(was); r.setClearColor(color, alpha); r.shadowMap.autoUpdate = shadows;
  G.uHeadPos.value.forEach((v, i) => v.copy(heads[i]!)); (G.uLamps as { value: unknown }).value = lamps;
  view.dispose(); rt.dispose();
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const c = out.getContext('2d')!, img = c.createImageData(W, H);
  const tone = (v: number) => { const x = Math.max(0, v) * 0.85, y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14); return y <= 0.0031 ? y * 12.92 : 1.055 * Math.min(1, y) ** (1 / 2.4) - 0.055; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4; let a = 0; const s = [0, 0, 0];
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = (((H - 1 - y) * k + j) * W * k + x * k + i) * 4, al = Math.min(1, num(px[q + 3]!)); a += al; for (let n = 0; n < 3; n++) s[n]! += tone(num(px[q + n]!) / Math.max(al, 0.01)) * al; }
    if (a) for (let n = 0; n < 3; n++) img.data[o + n] = (s[n]! / a) * 255;
    img.data[o + 3] = (a / (k * k)) * 255;
  }
  c.putImageData(img, 0, 0);
  return out;
}
