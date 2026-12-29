import * as THREE from 'three';
import { FullscreenPass } from './fullscreen.ts';

const ldr = () => new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });

/**
 * Takes the finished picture to the screen. The 3D frame may be drawn smaller than the window to keep it
 * smooth; left to the browser that would look soft. Here edges are cleaned first, then the picture is
 * enlarged with a sharp filter that follows detail, and its local contrast is restored.
 */
export class Present {
  /** The graded frame, at the size it was drawn. */
  readonly input = ldr();
  private readonly clean = ldr();
  private readonly edges = new FullscreenPass(/* glsl */ `
    uniform sampler2D tFrame;
    const vec3 LUMA = vec3(.299, .587, .114);
    float at(ivec2 p){ return dot(texelFetch(tFrame, clamp(p, ivec2(0), textureSize(tFrame, 0) - 1), 0).rgb, LUMA); }
    void main(){
      ivec2 p = ivec2(gl_FragCoord.xy); vec2 px = 1. / vec2(textureSize(tFrame, 0));
      vec3 c = texelFetch(tFrame, p, 0).rgb; float m = dot(c, LUMA), n = at(p + ivec2(0, 1)), s = at(p - ivec2(0, 1)), e = at(p + ivec2(1, 0)), w = at(p - ivec2(1, 0));
      float hi = max(m, max(max(n, s), max(e, w))), lo = min(m, min(min(n, s), min(e, w))), range = hi - lo;
      outColor = vec4(c, 1.);
      if (range < max(.045, hi * .13)) return;
      float ne = at(p + ivec2(1, 1)), nw = at(p + ivec2(-1, 1)), se = at(p + ivec2(1, -1)), sw = at(p - ivec2(1, 1));
      bool flat_ = abs(nw + sw - 2. * w) + 2. * abs(n + s - 2. * m) + abs(ne + se - 2. * e) >= abs(nw + ne - 2. * n) + 2. * abs(w + e - 2. * m) + abs(sw + se - 2. * s);
      float a = flat_ ? s : w, b = flat_ ? n : e, ga = abs(a - m), gb = abs(b - m), sgn = gb >= ga ? 1. : -1.;
      vec2 across = flat_ ? vec2(0., px.y) : vec2(px.x, 0.), along = flat_ ? vec2(px.x, 0.) : vec2(0., px.y);
      float mid = .5 * (m + (sgn > 0. ? b : a)), steep = max(ga, gb) * .25; vec2 q = vUv + across * sgn * .5;
      // Walk both ways along the edge to find how far this pixel is from its ends.
      float d1 = 0., d2 = 0., e1 = 0., e2 = 0.; bool on1 = true, on2 = true;
      for (int i = 1; i <= 9; i++) {
        float t = i < 5 ? float(i) : float(i) * 1.6 - 3.;
        if (on1) { d1 = t; e1 = dot(textureLod(tFrame, q - along * t, 0.).rgb, LUMA) - mid; on1 = abs(e1) < steep; }
        if (on2) { d2 = t; e2 = dot(textureLod(tFrame, q + along * t, 0.).rgb, LUMA) - mid; on2 = abs(e2) < steep; }
        if (!on1 && !on2) break;
      }
      float near = d1 < d2 ? e1 : e2, shift = ((near < 0.) != (m - mid < 0.)) ? .5 - min(d1, d2) / (d1 + d2) : 0.;
      float blend = clamp(abs((2. * (n + s + e + w) + ne + nw + se + sw) / 12. - m) / range, 0., 1.); blend = blend * blend * (3. - 2. * blend);
      outColor.rgb = textureLod(tFrame, vUv + across * sgn * max(shift, blend * blend * .5), 0.).rgb;
    }`, { tFrame: { value: null } });
  private readonly show = new FullscreenPass(/* glsl */ `
    uniform sampler2D tFrame; uniform float uSharp;
    void main(){
      vec2 size = vec2(textureSize(tFrame, 0)), px = 1. / size, p = vUv * size, c = floor(p - .5) + .5, f = p - c;
      // Catmull-Rom in nine blended reads: keeps lines crisp where plain stretching would smear them.
      vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;
      vec2 a = (c - 1.) * px, b = (c + w2 / w12) * px, d = (c + 2.) * px;
      vec3 o = texture(tFrame, vec2(b.x, a.y)).rgb * w12.x * w0.y + texture(tFrame, vec2(a.x, b.y)).rgb * w0.x * w12.y + texture(tFrame, b).rgb * w12.x * w12.y + texture(tFrame, vec2(d.x, b.y)).rgb * w3.x * w12.y + texture(tFrame, vec2(b.x, d.y)).rgb * w12.x * w3.y;
      o /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
      vec3 n = texture(tFrame, vUv + vec2(0., px.y)).rgb, s = texture(tFrame, vUv - vec2(0., px.y)).rgb, e = texture(tFrame, vUv + vec2(px.x, 0.)).rgb, w = texture(tFrame, vUv - vec2(px.x, 0.)).rgb;
      vec3 lo = min(o, min(min(n, s), min(e, w))), hi = max(o, max(max(n, s), max(e, w)));
      // Sharpen less where contrast is already strong, so nothing gets a halo.
      vec3 k = sqrt(clamp(min(lo, 1. - hi) / max(hi, 1e-3), 0., 1.)) * uSharp; float g = min(k.r, min(k.g, k.b));
      outColor = vec4(clamp((o - (n + s + e + w) * .25 * g) / (1. - g), 0., 1.), 1.);
    }`, { tFrame: { value: null }, uSharp: { value: 0.4 } });

  setSize(w: number, h: number) { this.input.setSize(w, h); this.clean.setSize(w, h); }

  render(r: THREE.WebGLRenderer, enlarge: number) {
    this.edges.material.uniforms.tFrame!.value = this.input.texture;
    this.edges.render(r, this.clean);
    this.show.material.uniforms.tFrame!.value = this.clean.texture;
    this.show.material.uniforms.uSharp!.value = 0.32 + 0.3 * Math.min(1, Math.max(0, enlarge - 1) * 2);
    this.show.render(r, null);
  }
}
