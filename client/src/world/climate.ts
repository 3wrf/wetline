import * as THREE from 'three';
import { clamp, lerp, smoothstep, wrap } from '@shared/math.ts';
import { DAY_MS, type RoomConfig } from '@shared/net/protocol.ts';
import { SEASONS, type Season, type SkyId, type TrackDef } from '@shared/track/tracks.ts';
import { FullscreenPass } from '../render/fullscreen.ts';
import { G } from '../render/globals.ts';
import { buildEnvironment, SkyDome, SKIES, type SkyPreset } from './sky.ts';

/** The hours the open road passes through, in order. */
export const HOURS: readonly SkyId[] = ['morning', 'noon', 'sunset', 'moon'];
const season = (s: Season) => new THREE.Vector3(s === 'winter' ? 1 : 0, s === 'autumn' ? 1 : 0, s === 'spring' ? 1 : 0);
const num = (a: number, b: number, k: number) => lerp(a, b, k);

/**
 * Sky, sunlight, air and time of year. A circuit has one of each. On the open road they change as one drives:
 * two photographed skies cross-fade, the sun swings over, and the light reflected in every surface follows.
 */
export class Climate {
  /** What the light is like right now. */
  readonly now: SkyPreset;
  readonly sunDir = new THREE.Vector3();
  readonly dome: SkyDome;
  /** 0 to 1, how much is falling: snow, leaves or petals. */
  readonly falling = new THREE.Vector3();
  private readonly hours: readonly SkyId[];
  private readonly envs: THREE.WebGLRenderTarget[];
  private readonly mixed: THREE.WebGLRenderTarget | null = null;
  private readonly pass: FullscreenPass | null = null;
  private last = '';

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly def: TrackDef) {
    this.hours = def.free ? HOURS : [def.sky];
    this.envs = this.hours.map((h) => buildEnvironment(renderer, h));
    const p = SKIES[this.hours[0]!];
    this.now = { ...p, atmosphere: { ...p.atmosphere, ambient: p.atmosphere.ambient.clone() } };
    this.dome = new SkyDome(p);
    if (def.free) {
      this.mixed = this.envs[0]!.clone();
      this.pass = new FullscreenPass(/* glsl */ `uniform samplerCube tA, tB; uniform float uMix, uFace, uMip;
        void main(){
          vec2 p = vUv * 2. - 1.; int f = int(uFace);
          vec3 d = f == 0 ? vec3(1., -p.y, -p.x) : f == 1 ? vec3(-1., -p.y, p.x) : f == 2 ? vec3(p.x, 1., p.y) : f == 3 ? vec3(p.x, -1., -p.y) : f == 4 ? vec3(p.x, -p.y, 1.) : vec3(-p.x, -p.y, -1.);
          outColor = mix(textureLod(tA, d, uMip), textureLod(tB, d, uMip), uMix);
        }`, { tA: { value: null }, tB: { value: null }, uMix: { value: 0 }, uFace: { value: 0 }, uMip: { value: 0 } });
    }
    this.set(0, 0, 0);
    G.uSeason.value.copy(season(def.season ?? 'summer'));
    this.falling.set(def.season === 'winter' ? 0.55 : 0, def.season === 'autumn' ? 0.35 : 0, 0);
  }

  get environment() { return (this.mixed ?? this.envs[0]!).texture; }

  /** Skies arrive after the first picture on a slow connection; take their light again when they do. */
  refresh() {
    this.hours.forEach((h, i) => { this.envs[i]!.dispose(); this.envs[i] = buildEnvironment(this.renderer, h); });
    this.last = '';
  }

  /** Move the clock: which two skies, and how far from one to the other. */
  private set(i: number, j: number, k: number) {
    const a = SKIES[this.hours[i]!], b = SKIES[this.hours[j]!], n = this.now, c = new THREE.Color();
    this.dome.show(a, b, k);
    const da = new THREE.Vector3(...a.sunDir).normalize(), db = new THREE.Vector3(...b.sunDir).normalize();
    // The sun sets before the moon takes over, so its light never crosses the sky backwards.
    const swap = (a.dark > 0.9) !== (b.dark > 0.9), dip = swap ? Math.abs(1 - 2 * k) ** 0.7 : 1;
    if (swap) this.sunDir.copy(k < 0.5 ? da : db); else this.sunDir.copy(da).lerp(db, k).normalize();
    n.sunColor = `#${(swap ? c.set(k < 0.5 ? a.sunColor : b.sunColor) : c.set(a.sunColor).lerp(new THREE.Color(b.sunColor), k)).getHexString()}`;
    n.sunIntensity = (swap ? (k < 0.5 ? a : b).sunIntensity : num(a.sunIntensity, b.sunIntensity, k)) * dip;
    // Exposure is a ratio, so it blends on a log scale.
    n.exposure = Math.exp(num(Math.log(a.exposure), Math.log(b.exposure), k));
    n.environment = num(a.environment, b.environment, k); n.dark = num(a.dark, b.dark, k);
    const x = a.atmosphere, y = b.atmosphere, z = n.atmosphere;
    z.density = num(x.density, y.density, k); z.falloff = num(x.falloff, y.falloff, k); z.shafts = num(x.shafts, y.shafts, k); z.ambient.copy(x.ambient).lerp(y.ambient, k);
    if (this.mixed) {
      const key = `${i}${j}${k.toFixed(2)}`;
      if (key !== this.last) {
        this.last = key;
        const u = this.pass!.material.uniforms;
        u.tA!.value = this.envs[i]!.texture; u.tB!.value = this.envs[j]!.texture; u.uMix!.value = k;
        // Six faces, each at every level of roughness.
        for (let mip = 0; mip < this.mixed.texture.mipmaps!.length; mip++) for (let face = 0; face < 6; face++) { u.uFace!.value = face; u.uMip!.value = mip; this.pass!.render(this.renderer, this.mixed, face, mip); }
        this.renderer.setRenderTarget(null);
      }
    }
  }

  /** `ms` is how long the drive has lasted. Each hour holds for a while, then gives way to the next; every day brings a new season. */
  update(ms: number, config: Pick<RoomConfig, 'time' | 'season'>) {
    if (!this.def.free) return;
    const hour = config.time === 'auto' ? wrap(ms / DAY_MS, 1) * 4 : HOURS.indexOf(config.time as SkyId);
    const i = Math.floor(hour) % 4, k = smoothstep(0.55, 1, hour - Math.floor(hour));
    this.set(i, (i + 1) % 4, k);
    const s = G.uSeason.value;
    if (config.season === 'auto') {
      const day = Math.max(0, ms) / DAY_MS, d = Math.floor(day), t = smoothstep(0.86, 1, day - d);
      s.copy(season(SEASONS[d % 4]!)).lerp(season(SEASONS[(d + 1) % 4]!), t);
    } else s.copy(season(config.season as Season));
    this.falling.set(clamp(s.x * 1.4 - 0.7, 0, 0.6), s.y * 0.3, s.z * 0.3);
    this.now.atmosphere.density *= 1 + s.x * 0.7;
  }

  dispose() { for (const e of this.envs) e.dispose(); this.mixed?.dispose(); this.pass?.dispose(); }
}
