import * as THREE from 'three';
import { FullscreenPass, hdrTarget } from './fullscreen.ts';

/**
 * Light that arrives second hand. Around each pixel, nearby surfaces are found in the depth buffer; the more of the
 * sky they cover the darker the pixel (a, ambient occlusion), and what they shine is passed on to it (rgb, bounce).
 * Nine rotations are dealt out over each 3x3 block, which the depth-aware upsample in the grade then averages away.
 */
export class Indirect {
  target = hdrTarget(2, 2);
  private readonly pass: FullscreenPass;
  constructor() {
    this.pass = new FullscreenPass(/* glsl */ `
      uniform sampler2D tDepth, tScene; uniform mat4 uInvProj; uniform vec2 uTexel; uniform float uScale; uniform int uSteps;
      vec3 at(vec2 uv){ vec4 v = uInvProj * vec4(uv * 2. - 1., texture(tDepth, uv).r * 2. - 1., 1.); return v.xyz / v.w; }
      void main(){
        float depth = texture(tDepth, vUv).r;
        if (depth >= 1.) { outColor = vec4(0., 0., 0., 1.); return; }
        vec3 p = at(vUv);
        // Normal from whichever neighbours lie on the same surface.
        vec3 l = p - at(vUv - vec2(uTexel.x, 0.)), r = at(vUv + vec2(uTexel.x, 0.)) - p, d = p - at(vUv - vec2(0., uTexel.y)), u = at(vUv + vec2(0., uTexel.y)) - p;
        vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
        ivec2 cell = ivec2(gl_FragCoord.xy) % 3;
        float turn = float(cell.x + cell.y * 3) / 9., far = -p.z, reach = min(uScale * 2.6 / far, .16);
        float dark = 0.; vec3 lit = vec3(0.); vec2 shape = vec2(uTexel.x / uTexel.y, 1.);
        for (int i = 0; i < uSteps; i++) {
          float k = (float(i) + fract(turn * 4. + .5)) / float(uSteps), a = (float(i) * 2.399963 + turn * 6.2831853);
          vec2 uv = vUv + vec2(cos(a), sin(a)) * shape * reach * (k * k + .02);
          if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) continue;
          vec3 v = at(uv) - p; float len = length(v) + 1e-4, face = max(dot(n, v) / len - .08 - far * .0006, 0.);
          dark += face * smoothstep(1.5, .1, len);
          if (len < 5. && face > 0.) lit += min(texture(tScene, uv).rgb, vec3(5.)) * face * smoothstep(5., .2, len);
        }
        float fade = smoothstep(140., 60., far);
        outColor = vec4(lit / float(uSteps) * 1.5 * fade, mix(1., pow(clamp(1. - dark * 2.3 / float(uSteps), 0., 1.), 1.35), fade));
      }`, { tDepth: { value: null }, tScene: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() }, uScale: { value: 1 }, uSteps: { value: 8 } });
  }
  setSize(w: number, h: number) { this.target.dispose(); this.target = hdrTarget(w, h); }
  render(renderer: THREE.WebGLRenderer, scene: THREE.WebGLRenderTarget, camera: THREE.PerspectiveCamera, steps: number) {
    const u = this.pass.material.uniforms;
    u.tDepth!.value = scene.depthTexture; u.tScene!.value = scene.texture; u.uInvProj!.value.copy(camera.projectionMatrixInverse);
    u.uTexel!.value.set(1 / this.target.width, 1 / this.target.height);
    // Height of one metre at one metre away, as a share of the picture.
    u.uScale!.value = camera.projectionMatrix.elements[5]! / 2; u.uSteps!.value = steps;
    this.pass.render(renderer, this.target);
  }
}
