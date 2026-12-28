import * as THREE from 'three';
import { FullscreenPass, hdrTarget } from './fullscreen.ts';

const LEVELS = 6;

/**
 * Emissive bloom. The frame is HDR, so lamps, neon, brake lights and boost
 * flames are simply brighter than 1 and pass a soft threshold; lit surfaces
 * mostly do not. The result runs down and back up a chain of half-size buffers.
 */
export class Bloom {
  private chain: THREE.WebGLRenderTarget[] = [];
  private readonly down = new FullscreenPass(/* glsl */ `
    uniform sampler2D tSrc; uniform vec2 uTexel; uniform bool uFirst; uniform float uThreshold, uKnee;
    vec3 s(float x, float y){ return texture(tSrc, vUv + vec2(x, y) * uTexel).rgb; }
    float luma(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }
    // Karis weighting stops single hot pixels from flickering as the camera moves.
    vec3 box(vec3 a, vec3 b, vec3 c, vec3 d){
      if (!uFirst) return (a + b + c + d) * .25;
      vec4 w = 1. / (1. + vec4(luma(a), luma(b), luma(c), luma(d)));
      return (a * w.x + b * w.y + c * w.z + d * w.w) / dot(w, vec4(1.));
    }
    void main(){
      vec3 tl = s(-2., 2.), t = s(0., 2.), tr = s(2., 2.), l = s(-2., 0.), m = s(0., 0.), r = s(2., 0.), bl = s(-2., -2.), b = s(0., -2.), br = s(2., -2.);
      vec3 c = box(s(-1., 1.), s(1., 1.), s(-1., -1.), s(1., -1.)) * .5
        + (box(tl, t, l, m) + box(t, tr, m, r) + box(l, m, bl, b) + box(m, r, b, br)) * .125;
      if (uFirst) {
        c = min(c, vec3(60.));
        float br2 = max(c.r, max(c.g, c.b));
        float soft = clamp(br2 - uThreshold + uKnee, 0., 2. * uKnee);
        c *= max(soft * soft / (4. * uKnee + 1e-4), br2 - uThreshold) / max(br2, 1e-4);
      }
      outColor = vec4(c, 1.);
    }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: false }, uThreshold: { value: 1.1 }, uKnee: { value: 0.5 } });
  private readonly up = new FullscreenPass(/* glsl */ `
    uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uWeight;
    vec3 s(float x, float y){ return texture(tSrc, vUv + vec2(x, y) * uTexel).rgb; }
    void main(){
      vec3 c = s(0., 0.) * 4. + (s(-1., 0.) + s(1., 0.) + s(0., -1.) + s(0., 1.)) * 2. + s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.);
      outColor = vec4(c / 16. * uWeight, 1.);
    }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 0.85 } }, { blending: THREE.AdditiveBlending, transparent: true });

  setSize(w: number, h: number) {
    this.chain.forEach((t) => t.dispose());
    this.chain = Array.from({ length: LEVELS }, (_, i) => hdrTarget(w / 2 ** (i + 1), h / 2 ** (i + 1)));
  }

  render(renderer: THREE.WebGLRenderer, source: THREE.WebGLRenderTarget): THREE.Texture {
    let src = source;
    this.chain.forEach((dst, i) => {
      const u = this.down.material.uniforms;
      u.tSrc!.value = src.texture;
      u.uTexel!.value.set(1 / src.width, 1 / src.height);
      u.uFirst!.value = i === 0;
      this.down.render(renderer, dst);
      src = dst;
    });
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    for (let i = LEVELS - 1; i > 0; i--) {
      const s = this.chain[i]!, u = this.up.material.uniforms;
      u.tSrc!.value = s.texture;
      u.uTexel!.value.set(1 / s.width, 1 / s.height);
      this.up.render(renderer, this.chain[i - 1]!);
    }
    renderer.autoClear = auto;
    return this.chain[0]!.texture;
  }
}
