import * as THREE from 'three';
import type { Track } from '@shared/track/track.ts';
import { G, MAX_CONES } from '../render/globals.ts';
import { bakeLightField } from '../render/lightField.ts';
import type { Quality } from '../render/quality.ts';
import { Ground, buildLand, buildRoad } from './ground.ts';
import type { Beam } from './kit.ts';
import { buildProps, type Props } from './props.ts';
import { buildRain } from './rain.ts';
import { buildEnvironment, SKIES, skyDome, type SkyPreset } from './sky.ts';

const SHADOW_HALF = 75;

/**
 * Solid things are drawn roughly nearest first, so what they hide is never shaded: cars (set in CarView),
 * then trackside, road, buildings, land and sky. Instanced props have no single depth to sort by.
 */
function nearestFirst(scene: THREE.Scene) {
  const ORDER: [RegExp, number][] = [[/^(barrier|belt|board|fence)/, -4], [/^road/, -3], [/^(facade|cornice)/, -2], [/^land/, -1]];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.renderOrder || Array.isArray(m.material) || m.material.transparent) return;
    const key = m.material.customProgramCacheKey();
    m.renderOrder = ORDER.find(([r]) => r.test(key))?.[1] ?? 0;
  });
}

/** Everything static about a circuit: ground, props, sky, sun and baked light. */
export class World {
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly sky: SkyPreset;
  private readonly props: Props;
  private readonly rain: THREE.Mesh | null;
  private readonly env: THREE.WebGLRenderTarget;
  private readonly field: THREE.DataTexture;
  private readonly sunDir: THREE.Vector3;
  private readonly lastCam = new THREE.Vector3();
  private readonly order: { b: Beam; d: number }[];

  constructor(renderer: THREE.WebGLRenderer, readonly track: Track, quality: Quality) {
    const def = track.def, ground = new Ground(track);
    this.sky = SKIES[def.sky];
    this.env = buildEnvironment(renderer, def.sky);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = this.sky.environment;
    this.props = buildProps(ground, quality.density);
    this.rain = def.rain > 0 ? buildRain(def.rain, Math.round(9000 * quality.density)) : null;
    this.scene.add(skyDome(this.sky), buildLand(ground), buildRoad(track), this.props.group);
    if (this.rain) this.scene.add(this.rain);
    nearestFirst(this.scene);
    this.field = bakeLightField(this.props.lamps, ground.min, ground.size, (x, z) => ground.sample(x, z).height);

    this.sunDir = new THREE.Vector3(...this.sky.sunDir).normalize();
    this.sun = new THREE.DirectionalLight(this.sky.sunColor, this.sky.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    Object.assign(this.sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 420 });
    this.scene.add(this.sun, this.sun.target);
    this.order = this.props.beams.map((b) => ({ b, d: 0 }));
    G.uWetness.value = def.wetness;
    G.uRain.value = def.rain;
  }

  setStartLights(lit: number, go: boolean) { this.props.setStartLights(lit, go); }

  /** Aim the shadow map ahead of the camera, and feed rain with camera motion. */
  update(camera: THREE.PerspectiveCamera, dt: number) {
    this.props.animate(dt);
    const eye = camera.position, fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    // Snap to shadow texels so edges do not crawl.
    const texel = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const t = this.sun.target.position.copy(eye).addScaledVector(fwd, SHADOW_HALF * 0.62);
    t.set(Math.round(t.x / texel) * texel, Math.round(t.y / 2) * 2, Math.round(t.z / texel) * texel);
    this.sun.position.copy(t).addScaledVector(this.sunDir, 220);
    if (this.rain && dt > 0) {
      const v = (this.rain.material as THREE.ShaderMaterial).uniforms.uVel!.value as THREE.Vector3;
      const now = eye.clone().sub(this.lastCam).divideScalar(dt);
      v.lerp(now.lengthSq() < 150 ** 2 ? now : v.set(0, 0, 0), 0.2);
    }
    this.lastCam.copy(eye);
  }

  /** Fill cone slots from `first` up with the nearest fixed beams, fading them in so none pops. */
  fillBeams(eye: THREE.Vector3, first: number) {
    for (const o of this.order) o.d = o.b.pos.distanceTo(eye) / (o.b.range > 20 ? 2.4 : 1);
    this.order.sort((a, b) => a.d - b.d);
    let n = first;
    for (const { b, d } of this.order) {
      if (n >= MAX_CONES || d > 110) break;
      const fade = 1 - THREE.MathUtils.smoothstep(d, 70, 110);
      G.uConePos.value[n]!.set(b.pos.x, b.pos.y, b.pos.z, b.range);
      G.uConeDir.value[n]!.set(b.dir.x, b.dir.y, b.dir.z, b.cosAngle);
      G.uConeColor.value[n]!.set(b.color.r, b.color.g, b.color.b, 0).multiplyScalar(b.power * fade);
      n++;
    }
    G.uConeCount.value = n;
  }

  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose();
      if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
    });
    this.sun.dispose();
    this.env.dispose();
    this.field.dispose();
  }
}
