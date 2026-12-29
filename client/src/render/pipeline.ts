import * as THREE from 'three';
import { Bloom } from './bloom.ts';
import { hdrTarget } from './fullscreen.ts';
import { Grade } from './grade.ts';
import { PlanarReflection } from './planarReflection.ts';
import { Indirect } from './indirect.ts';
import type { Sun } from './sun.ts';
import { Present } from './present.ts';
import { QUALITY, type Quality, type QualityId } from './quality.ts';
import { Volumetrics, type Atmosphere } from './volumetrics.ts';

export interface FrameInput {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: Sun;
  /** The car the camera rides with: it stays sharp while the world streams past, and the lens focuses on it. */
  hero: { at: THREE.Object3D; half: THREE.Vector3; centre: THREE.Vector3 } | null;
  /** Real seconds this frame lasts. */
  dt: number;
  /** Sitting inside, so everything within arm's reach is still. */
  inside: boolean;
  /** Strength of the shallow focus, 0 while racing. */
  focus: number;
  atmosphere: Atmosphere;
  /** Ground height near the camera, the base of the fog. */
  ground: number;
  /** Switches moving objects to stand-ins while mirrors and shadows are drawn. */
  simple(on: boolean): void;
  /** While driving from inside: where the mirror hangs, the car it belongs to, and the glass to show it on. */
  mirror?: { at: THREE.Object3D; car: THREE.Object3D; glass: THREE.MeshBasicMaterial } | null;
}

/**
 * The frame, in order:
 *   1. planar reflection   scene mirrored in the road, half size, mipmapped
 *   2. scene               HDR, multisampled, with depth
 *   3. volumetrics         fog shafts and light cones from that depth
 *   4. bloom               threshold and blur chain on the HDR scene
 *   5. indirect            corner shading and bounced light, from depth and the scene
 *   6. grade               composite, tone map, 3D LUT
 *   7. present             clean edges, enlarge and sharpen to the window's own resolution
 */
export class Pipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly reflection = new PlanarReflection();
  readonly bloom = new Bloom();
  readonly grade = new Grade();
  readonly indirect = new Indirect();
  private readonly present = new Present();
  private readonly volumetrics: Volumetrics;
  private main = hdrTarget(2, 2);
  private rear = hdrTarget(2, 2, { depthBuffer: true });
  private readonly rearCam = new THREE.PerspectiveCamera(17, 4.32, 0.5, 500);
  private turn = 0;
  quality: Quality;
  /** Dynamic resolution, `MIN_SCALE` to 1. Driven by measured frame time. */
  scale = 1;

  constructor(canvas: HTMLCanvasElement, public qualityId: QualityId) {
    this.quality = QUALITY[qualityId];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    // Tone mapping belongs to the grade pass; everything before it stays linear HDR.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.volumetrics = new Volumetrics(this.quality.fogSteps);
    this.resize();
  }

  /** Name of the graphics chip the browser picked, for the settings screen. */
  get gpu() {
    const gl = this.renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info');
    const full = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    return full.replace(/^ANGLE \([^,]*, /, '').replace(/ \(0x.*| Direct3D.*|, .*$/, '').trim();
  }

  setScale(s: number) {
    this.scale = s;
    this.resize();
  }

  setQuality(id: QualityId) {
    this.scale = 1;
    this.qualityId = id;
    this.quality = QUALITY[id];
    this.resize();
  }

  resize() {
    const c = this.renderer.domElement, q = this.quality;
    const cssW = Math.max(1, c.clientWidth || innerWidth), cssH = Math.max(1, c.clientHeight || innerHeight);
    const ratio = Math.min(Math.max(devicePixelRatio, 1), q.pixelRatio) * this.scale;
    // The window itself always gets its full resolution, up to about 1440p.
    const full = Math.min(devicePixelRatio, Math.sqrt(3.9e6 / (cssW * cssH)));
    const w = Math.round(cssW * ratio), h = Math.round(cssH * ratio);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(cssW * full), Math.round(cssH * full), false);
    this.present.setSize(w, h);
    this.main.depthTexture?.dispose();
    this.main.dispose();
    this.main = hdrTarget(w, h, { depthBuffer: true, samples: q.msaa });
    this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.reflection.setSize(w * q.reflectionScale, h * q.reflectionScale);
    this.volumetrics.setSize(w * q.volumetricScale, h * q.volumetricScale, q.fogSteps);
    this.bloom.setSize(w, h);
    if (q.indirect) this.indirect.setSize(w * q.volumetricScale, h * q.volumetricScale);
  }

  /** The road behind, for the driver's mirror. Every other frame is plenty at that size, and a small one is drawn more rarely and not as far. */
  private lookBack(f: FrameInput, m: NonNullable<FrameInput['mirror']>) {
    const w = this.quality.mirror;
    if (!w) { if (m.glass.map) { m.glass.map = null; m.glass.color.set('#0d1114'); m.glass.needsUpdate = true; } return; }
    if (this.rear.width !== w) this.rear.setSize(w, Math.round(w / 4.32));
    if (m.glass.map !== this.rear.texture) { m.glass.map = this.rear.texture; m.glass.color.setScalar(0.85); m.glass.needsUpdate = true; }
    const small = w < 200;
    if (this.turn++ % (small ? 4 : 2)) return;
    const c = this.rearCam, far = small ? 130 : 500;
    if (c.far !== far) { c.far = far; c.updateProjectionMatrix(); }
    m.at.updateWorldMatrix(true, false);
    c.position.setFromMatrixPosition(m.at.matrixWorld);
    const back = new THREE.Vector3(0, -0.03, -1).transformDirection(m.at.matrixWorld);
    c.up.set(0, 1, 0); c.lookAt(back.add(c.position)); if (small) c.layers.disable(1); else c.layers.enable(1);
    c.updateMatrixWorld();
    m.car.visible = false;
    this.renderer.setRenderTarget(this.rear); this.renderer.clear(); this.renderer.render(f.scene, c);
    m.car.visible = true;
  }

  get aspect() { return this.main.width / this.main.height; }

  render(f: FrameInput) {
    const r = this.renderer;
    r.info.reset();
    f.camera.updateMatrixWorld();
    // Shadows are drawn once, with the reflection, from the same simple models; the main view reuses them.
    f.simple(true);
    r.shadowMap.autoUpdate = true;
    this.reflection.render(r, f.scene, f.camera);
    r.shadowMap.autoUpdate = false;
    f.simple(false);
    if (f.mirror) this.lookBack(f, f.mirror);
    r.setRenderTarget(this.main);
    r.clear();
    r.render(f.scene, f.camera);
    this.volumetrics.render(r, this.main.depthTexture!, f.camera, f.sun, f.atmosphere, f.ground);
    const q = this.quality, glow = this.bloom.render(r, this.main);
    if (q.indirect) this.indirect.render(r, this.main, f.camera, q.indirect);
    this.grade.render(r, this.main, this.volumetrics.target, q.indirect ? this.indirect.target : null, glow, f, q.motion, this.present.input);
    this.present.render(r, r.domElement.width / this.main.width);
  }
}
