import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';

/** What three keeps inside its cascaded shadow, which it does not describe in its types. */
interface Inside {
  _cameras: THREE.OrthographicCamera[]; _matrices: THREE.Matrix4[]; _frustums: THREE.Frustum[]; _viewports: THREE.Vector4[];
  _updateMatrix(c: THREE.Camera, m: THREE.Matrix4, f: THREE.Frustum, v: THREE.Vector4): void;
}
const NEAR = 12, FAR = 85, REACH = 420, INSET = 3;

/**
 * Two shadow maps side by side: a fine one round the player's car, about two centimetres to the texel, and a wide
 * one for the scenery. They are placed in the world rather than fitted to a camera, because the mirror in the road
 * and the main view share them.
 */
class PlacedShadow extends SunLightShadow {
  readonly focus = new THREE.Vector3();
  readonly ahead = new THREE.Vector3();
  private readonly turn = new THREE.Matrix4();
  private readonly back = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  override updateMatrices(light: THREE.Light) {
    const s = this as unknown as Inside, size = this.mapSize.x, k = INSET / size, down = this.at.setFromMatrixPosition(light.matrixWorld).negate().normalize();
    this.turn.lookAt(new THREE.Vector3(), down, Math.abs(down.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
    this.back.copy(this.turn).transpose();
    [this.focus, this.ahead].forEach((centre, i) => {
      const r = i ? FAR : NEAR, texel = (r * 2) / (size * (1 - 2 * k)), c = s._cameras[i]!, p = this.at.copy(centre).applyMatrix4(this.back);
      // Snapped to whole texels, so edges do not crawl as the car moves.
      p.x = Math.round(p.x / texel) * texel; p.y = Math.round(p.y / texel) * texel; p.z = Math.round(p.z) + REACH / 2;
      s._viewports[i]!.set(i + k, k, 1 - 2 * k, 1 - 2 * k);
      c.position.copy(p.applyMatrix4(this.turn)); c.quaternion.setFromRotationMatrix(this.turn);
      Object.assign(c, { left: -r, right: r, top: r, bottom: -r, near: 1, far: REACH });
      c.coordinateSystem = this.camera.coordinateSystem;
      c.updateProjectionMatrix(); c.updateMatrixWorld();
      s._updateMatrix(c, s._matrices[i]!, s._frustums[i]!, s._viewports[i]!);
    });
  }
  /** World to shadow map for the wide cascade, which the light shafts read. */
  get wide() { return (this as unknown as Inside)._matrices[1]!; }
}

// Three picks a cascade by distance from its own camera. Ours are picked by whether a point lies inside them.
{
  const from = 'float viewDepth = vSunShadowWorldPosition.w;', chunk = THREE.ShaderChunk.shadowmap_pars_fragment, a = chunk.indexOf('vec4 shadowWorldPosition ='), b = chunk.indexOf('return shadow;', a);
  if (a < 0 || b < 0 || !chunk.includes(from)) throw new Error('This version of three has a different sun shadow');
  THREE.ShaderChunk.shadowmap_pars_fragment = `${chunk.slice(0, a)}
    vec3 at = vSunShadowWorldPosition.xyz, lift = vSunShadowWorldNormal * sunLightShadow.shadowNormalBias; int o = shadowIndex * SUN_LIGHT_CASCADES;
    vec4 wide = sunShadowMatrix[o + 1] * vec4(at + lift, 1.), fine = sunShadowMatrix[o] * vec4(at + lift * .3, 1.);
    vec2 e = min(wide.xy - vec2(.5, 0.), vec2(1.) - wide.xy) * vec2(2., 1.), f = min(fine.xy, vec2(.5, 1.) - fine.xy) * vec2(2., 1.);
    float inWide = smoothstep(.004, .05, min(e.x, e.y)), inFine = smoothstep(.01, .08, min(f.x, f.y)) * step(fine.z, 1.), shadow = 1.;
    if (inFine < 1. && inWide > 0.) shadow = mix(1., getShadow(shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity, sunLightShadow.shadowBias, sunLightShadow.shadowRadius, wide), inWide);
    if (inFine > 0.) shadow = mix(shadow, getShadow(shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity, sunLightShadow.shadowBias, sunLightShadow.shadowRadius * .8, fine), inFine);
    ${chunk.slice(b)}`;
}

/** The sun or the moon. Its position is only a direction. */
export class Sun extends SunLight {
  declare shadow: PlacedShadow;
  constructor(color: THREE.ColorRepresentation, intensity: number, mapSize: number) {
    super(color, intensity);
    this.shadow = new PlacedShadow();
    this.shadow.mapSize.set(mapSize, mapSize);
    this.shadow.bias = -0.0004; this.shadow.normalBias = 0.06;
    this.castShadow = true;
  }
}
