import * as THREE from 'three';
import { G, MAX_HEADLIGHTS } from './globals.ts';

export interface PatchOptions {
  /** Declarations, then code run after `transformed` is ready, in the vertex shader. */
  vertexHead?: string;
  vertex?: string;
  fragmentHead?: string;
  /** Runs right after the albedo map, may edit `diffuseColor`. */
  color?: string;
  /** Runs after roughness/metalness/normal are known, may edit them. */
  surface?: string;
  /** Runs once image-based light is gathered, may edit `radiance`. */
  reflection?: string;
  /** May add to `totalEmissiveRadiance`. */
  emissive?: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** Must differ between materials whose patches differ. */
  key: string;
}

/**
 * Extends a stock PBR material with the lighting this game adds: the baked
 * light field (street lamps, neon) and up to four cars' headlights. Going
 * through three's own BRDF keeps every surface responding consistently.
 */
export function patchLit<T extends THREE.MeshStandardMaterial>(material: T, o: PatchOptions): T {
  material.customProgramCacheKey = () => o.key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: G.uTime, uNoise: G.uNoise, uWetness: G.uWetness, uRain: G.uRain, uLightField: G.uLightField, uLightFieldRect: G.uLightFieldRect,
      uHeadPos: G.uHeadPos, uHeadDir: G.uHeadDir, ...o.uniforms,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorld;
        uniform float uTime;
        ${o.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${o.vertex ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 worldP = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          worldP = instanceMatrix * worldP;
        #endif
        vWorld = (modelMatrix * worldP).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorld;
        uniform float uTime, uWetness, uRain;
        uniform sampler2D uLightField;
        uniform vec4 uLightFieldRect;
        uniform vec4 uHeadPos[${MAX_HEADLIGHTS}];
        uniform vec4 uHeadDir[${MAX_HEADLIGHTS}];
        ${NOISE_GLSL}
        ${o.fragmentHead ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${o.color ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.surface ?? ''}\n${o.emissive ?? ''}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${o.reflection ?? ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 nW = inverseTransformDirection(normal, viewMatrix);
          vec3 vW = normalize(cameraPosition - vWorld);
          vec4 field = texture2D(uLightField, (vWorld.xz - uLightFieldRect.xy) * uLightFieldRect.zw);
          // Lamps hang about nine metres up: fade the field out above them.
          vec3 lamp = field.rgb * smoothstep(12., 6., vWorld.y - field.a);
          reflectedLight.directDiffuse += lamp * (.3 + .7 * max(nW.y, 0.)) * BRDF_Lambert(material.diffuseContribution);
          float gloss = 1. - material.roughness;
          float up = max(reflect(-vW, nW).y, 0.);
          float fres = .04 + .96 * pow(1. - max(dot(nW, vW), 0.), 5.);
          reflectedLight.directSpecular += lamp * pow(up, mix(4., 90., gloss)) * gloss * mix(vec3(fres), material.specularColorBlended, .5) * 1.6
            // Mirror-smooth water shows the lamps themselves in the planar reflection; a broad glow there would count them twice.
            * smoothstep(.02, .28, material.roughness);
          for (int i = 0; i < ${MAX_HEADLIGHTS}; i++) {
            if (uHeadPos[i].w <= 0.) continue;
            vec3 d = vWorld - uHeadPos[i].xyz;
            float dist = length(d);
            if (dist > 95.) continue;
            d /= max(dist, .01);
            float axis = dot(d, uHeadDir[i].xyz);
            float cone = smoothstep(.8, .985, axis);
            if (cone <= 0.) continue;
            float fall = uHeadPos[i].w * cone / (1. + dist * dist * .006) * smoothstep(95., 55., dist) * smoothstep(1., 20., dist);
            vec3 lightC = vec3(1., .95, .86) * fall;
            float nl = max(dot(nW, -d), 0.);
            reflectedLight.directDiffuse += lightC * (nl + .05) * BRDF_Lambert(material.diffuseContribution);
            vec3 h = normalize(vW - d);
            reflectedLight.directSpecular += lightC * pow(max(dot(nW, h), 0.), mix(8., 220., gloss)) * gloss * nl * .2;
          }
        }`);
  };
  return material;
}

/** Cheap value noise for shaders. */
export const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
uniform sampler2D uNoise;
float vnoise(vec2 p){
  vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f);
  #ifdef NOISE_FLAT
    return textureLod(uNoise, (i + f + .5) / 256., 0.).r;
  #else
    return texture(uNoise, (i + f + .5) / 256.).r;
  #endif
}
float fbm2(vec2 p){ return vnoise(p) * .55 + vnoise(p * 2.13 + 7.1) * .3 + vnoise(p * 4.31 + 3.7) * .15; }
`;
