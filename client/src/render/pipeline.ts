import * as THREE from 'three';
import { Bloom } from './bloom.ts';
import { hdrTarget } from './fullscreen.ts';
import { Grade } from './grade.ts';
import { PlanarReflection } from './planarReflection.ts';
import { QUALITY, type Quality, type QualityId } from './quality.ts';
import { Volumetrics, type Atmosphere } from './volumetrics.ts';

export interface FrameInput {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  atmosphere: Atmosphere;
  /** Ground height near the camera, the base of the fog. */
  ground: number;
  /** Switches moving objects to stand-ins while mirrors and shadows are drawn. */
  simple(on: boolean): void;
}

/**
 * The frame, in order:
 *   1. planar reflection   scene mirrored in the road, half size, mipmapped
 *   2. scene               HDR, multisampled, with depth
 *   3. volumetrics         fog shafts and light cones from that depth
 *   4. bloom               threshold and blur chain on the HDR scene
 *   5. grade               composite, tone map, 3D LUT, to screen
 */
export class Pipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly reflection = new PlanarReflection();
  readonly bloom = new Bloom();
  readonly grade = new Grade();
  private readonly volumetrics: Volumetrics;
  private main = hdrTarget(2, 2);
  quality: Quality;
  /** Dynamic resolution, 0.55 to 1. Driven by measured frame time. */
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
    const ratio = Math.min(devicePixelRatio, q.pixelRatio) * this.scale;
    const w = Math.round(cssW * ratio), h = Math.round(cssH * ratio);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.main.depthTexture?.dispose();
    this.main.dispose();
    this.main = hdrTarget(w, h, { depthBuffer: true, samples: q.msaa });
    this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.reflection.setSize(w * q.reflectionScale, h * q.reflectionScale);
    this.volumetrics.setSize(w * q.volumetricScale, h * q.volumetricScale, q.fogSteps);
    this.bloom.setSize(w, h);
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
    r.setRenderTarget(this.main);
    r.clear();
    r.render(f.scene, f.camera);
    this.volumetrics.render(r, this.main.depthTexture!, f.camera, f.sun, f.atmosphere, f.ground);
    const glow = this.bloom.render(r, this.main);
    this.grade.render(r, this.main, this.volumetrics.target, glow, f.camera);
  }
}
