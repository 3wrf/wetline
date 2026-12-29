import * as THREE from 'three';
import type { Track } from '@shared/track/track.ts';
import { G, MAX_CONES } from '../render/globals.ts';
import { bakeLightField } from '../render/lightField.ts';
import type { Quality } from '../render/quality.ts';
import { Sun } from '../render/sun.ts';
import { Ground, buildLand, buildRoad } from './ground.ts';
import type { Beam } from './kit.ts';
import { buildProps, type Props } from './props.ts';
import { buildRain } from './rain.ts';
import { onSky } from './assets.ts';
import { Climate } from './climate.ts';
import { buildFall } from './fall.ts';
import type { Scene } from '../audio/ambience.ts';
import type { SkyPreset } from './sky.ts';
import type { RoomConfig } from '@shared/net/protocol.ts';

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
  readonly sun: Sun;
  readonly climate: Climate;
  private readonly props: Props;
  private readonly rain: THREE.Mesh | null;
  private readonly fall: ReturnType<typeof buildFall> | null;
  private readonly unhook: () => void;
  private readonly field: THREE.DataTexture;
  private readonly lastCam = new THREE.Vector3();
  private readonly order: { b: Beam; d: number }[];

  constructor(renderer: THREE.WebGLRenderer, readonly track: Track, quality: Quality) {
    const def = track.def, ground = new Ground(track);
    this.climate = new Climate(renderer, def);
    this.props = buildProps(ground, quality.density);
    this.rain = def.rain > 0 ? buildRain(def.rain, Math.round(9000 * quality.density)) : null;
    this.fall = def.free || def.season === 'winter' || def.season === 'autumn' ? buildFall(Math.round(9000 * quality.density)) : null;
    if (this.fall) this.scene.add(this.fall);
    this.scene.add(this.climate.dome.mesh, buildLand(ground), buildRoad(track), this.props.group);
    if (this.rain) this.scene.add(this.rain);
    nearestFirst(this.scene);
    this.field = bakeLightField(this.props.lamps, ground.min, ground.size, (x, z) => track.terrain.roadHeight(x, z));

    this.sun = new Sun(this.sky.sunColor, this.sky.sunIntensity, quality.shadowSize);
    this.scene.add(this.sun);
    this.order = this.props.beams.map((b) => ({ b, d: 0 }));
    this.unhook = onSky(() => { this.climate.refresh(); this.light(); });
    this.light();
    G.uWetness.value = def.wetness;
    G.uRain.value = def.rain;
  }

  /** The light as it is now. */
  get sky(): SkyPreset { return this.climate.now; }
  /** Trunks, rocks and houses that stand in the way on the open road. */
  *trunksNear(x: number, z: number) {
    if (!this.grid) { this.grid = new Map(); for (const t of this.props.trunks) { const k = `${Math.floor(t.x / 12)},${Math.floor(t.z / 12)}`; const c = this.grid.get(k); if (c) c.push(t); else this.grid.set(k, [t]); } }
    const i = Math.floor(x / 12), j = Math.floor(z / 12);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) yield* this.grid.get(`${i + a},${j + b}`) ?? [];
  }
  private grid: Map<string, { x: number; z: number; r: number }[]> | null = null;

  /** What nature sounds like here and now. */
  scenery(at: { x: number; y: number; z: number }): Scene {
    const d = this.track.def, y = G.uSeason.value, night = this.sky.dark > 0.9;
    if (d.haunted) return { wind: 0.5, crickets: 0.12, haunted: true };
    if (d.urban > 0.8) return {};
    const lake = this.track.terrain.lake, near = lake ? Math.max(0, 1 - Math.hypot(at.x - lake.x, at.z - lake.z) / 260) : 0, warm = 1 - y.x;
    return { snowwind: y.x * 0.75, wind: 0.22 * warm + 0.2 * y.y, birds: night ? 0 : warm * (0.55 - 0.3 * y.y) * (1 - this.sky.dark), crickets: night ? 0.5 * warm : 0, water: near * 0.6 * warm, owls: night, ravens: !night && y.x > 0.5 };
  }

  /** Take sun, sky and air from the climate. */
  private light() {
    const s = this.sky;
    this.scene.environment = this.climate.environment;
    this.scene.environmentIntensity = s.environment;
    this.sun.color.set(s.sunColor); this.sun.intensity = s.sunIntensity; this.sun.position.copy(this.climate.sunDir);
    G.uSunDir.value.copy(this.climate.sunDir);
    G.uSunLight.value.set(s.sunColor).multiplyScalar(s.sunIntensity * 0.09);
    G.uSkyLight.value.copy(s.atmosphere.ambient).multiplyScalar(0.55);
    G.uLamps.value = this.track.def.free ? s.dark : 1;
  }

  /** Let time pass on the open road. */
  pass(ms: number, config: Pick<RoomConfig, 'time' | 'season'>) { if (this.track.def.free) { this.climate.update(ms, config); this.light(); } }

  /** How deep inside the tunnel a point is, 0 to 1. */
  underground(p: { x: number; z: number }) {
    const t = this.track.tunnel;
    if (!t) return 0;
    const a = this.track.locate(p.x, p.z, -1, { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 });
    return Math.abs(a.lateral) > 10 ? 0 : THREE.MathUtils.smoothstep(Math.min(a.s - t[0], t[1] - a.s), -2, 14);
  }

  setStartLights(lit: number, go: boolean) { this.props.setStartLights(lit, go); }

  /** Aim the shadow map ahead of the camera, and feed rain with camera motion. */
  update(camera: THREE.PerspectiveCamera, focus: THREE.Vector3, dt: number) {
    const eye = camera.position, fwd = new THREE.Vector3();
    this.props.animate(dt, eye);
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    this.sun.shadow.ahead.copy(eye).addScaledVector(fwd, 52);
    this.sun.shadow.focus.copy(focus);
    if (this.fall) (this.fall.material.uniforms.uAmount!.value as THREE.Vector3).copy(this.climate.falling).multiplyScalar(1 - this.underground(eye));
    const drops = this.rain ?? this.fall;
    if (drops && dt > 0) {
      const v = (drops.material as THREE.ShaderMaterial).uniforms.uVel!.value as THREE.Vector3;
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
    this.unhook();
    this.climate.dispose();
    this.field.dispose();
  }
}
