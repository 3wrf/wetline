import * as THREE from 'three';
import type { Build } from '@shared/vehicle/build.ts';
import { patchLit } from '../render/patch.ts';
import { rubber } from '../world/textures.ts';
import { type CarGeometry, SIDE_SEAMS, TOP_SEAMS } from './carBody.ts';
import { SLOTS, SWATCH_GLSL, TINT_VERTEX } from './swatch.ts';

/** Clear covers keep full-strength reflections: only what is behind them is dimmed, by `opacity`. */
const clear = (o: THREE.MeshPhysicalMaterialParameters, key: string) => patchLit(new THREE.MeshPhysicalMaterial({
  metalness: 0, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...o,
}), { key });
const white = () => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; };

/** Woven carbon: a two-over, two-under twill whose threads catch the light in turn. Fades to its average far away. */
const CARBON = /* glsl */ `
  vec3 weave(vec2 p){
    p *= 210.; float w = length(fwidth(p)); vec2 c = floor(p), f = fract(p) - .5;
    float over = step(2., mod(c.x + c.y * 3., 4.)), across = mix(f.x, f.y, over), k = smoothstep(1.1, .25, w);
    float shade = mix(.55, (.35 + .65 * over) * (1. - 1.6 * across * across), k);
    return vec3(shade, mix(vec2(across, 0.), vec2(0., across), over).yx * k);
  }
  vec3 carbonAt(vec3 p, vec3 n){ n = abs(n); return weave(n.x > n.y && n.x > n.z ? p.zy : n.y > n.z ? p.xz : p.xy); }`;
const OBJECT = { head: 'varying vec3 vObj; varying vec3 vObjN; varying mat3 vBasis;', body: 'vObj = position; vObjN = normal; vBasis = normalMatrix;' };

const FINISH: Record<Build['finish'], { metal: number; rough: number; coat: number; coatRough: number; flake: number }> = {
  gloss: { metal: 0, rough: 0.5, coat: 1, coatRough: 0.018, flake: 0 }, metallic: { metal: 0.6, rough: 0.36, coat: 1, coatRough: 0.025, flake: 0.3 },
  pearl: { metal: 0.45, rough: 0.34, coat: 1, coatRough: 0.02, flake: 0.2 }, candy: { metal: 0.88, rough: 0.27, coat: 1, coatRough: 0.015, flake: 0.16 },
  satin: { metal: 0.5, rough: 0.46, coat: 0.3, coatRough: 0.42, flake: 0.1 }, matte: { metal: 0.05, rough: 0.82, coat: 0, coatRough: 0.5, flake: 0 },
  brushed: { metal: 0.95, rough: 0.34, coat: 0.35, coatRough: 0.18, flake: 0 }, chrome: { metal: 1, rough: 0.045, coat: 0, coatRough: 0, flake: 0 },
};
const LIVERIES = ['none', 'twin', 'offset', 'sill', 'split', 'twotone', 'fade', 'shards', 'waves', 'hex', 'camo', 'checker'] as const satisfies readonly Build['livery'][];
const PANELS = ['body', 'accent', 'black', 'carbon'] as const satisfies readonly Build['roof'][];

function paintMaterial(geo: CarGeometry) {
  const far = geo.sill < 0, u = {
    uSide: { value: geo.sideSeams }, uTop: { value: geo.topSeams }, uSill: { value: new THREE.Vector2(geo.sill, geo.floor) }, uBeltY: { value: far ? 0.2 : geo.sill },
    uLivery: { value: 0 }, uLiveryColor: { value: new THREE.Color() }, uLiverySize: { value: 1 }, uAccent: { value: new THREE.Color() }, uFlip: { value: new THREE.Vector4() }, uFlake: { value: 0 }, uBrushed: { value: 0 }, uPanels: { value: new THREE.Vector3() },
  };
  const m = patchLit(new THREE.MeshPhysicalMaterial({ envMapIntensity: 1.2, clearcoat: 1 }), {
    key: 'paint', uniforms: u,
    vertexHead: `attribute vec3 color; varying vec3 vZone; ${OBJECT.head}`, vertex: `vZone = color; ${OBJECT.body}`,
    fragmentHead: /* glsl */ `varying vec3 vZone; ${OBJECT.head}
      uniform vec4 uSide[${SIDE_SEAMS}], uTop[${TOP_SEAMS}]; uniform vec2 uSill; uniform int uLivery; uniform vec3 uLiveryColor, uAccent, uPanels; uniform vec4 uFlip; uniform float uLiverySize, uFlake, uBrushed, uBeltY;
      float gTrim, gGap, gPanel; vec2 gLean; vec3 gWeave;
      ${CARBON}
      /** Distance to a segment, and which way it lies. */
      vec3 seg(vec2 p, vec4 s){ vec2 a = p - s.xy, b = s.zw - s.xy, q = a - b * clamp(dot(a, b) / dot(b, b), 0., 1.); float l = length(q); return vec3(l, q / max(l, 1e-5)); }
      #define EDGE(x) smoothstep(-fwidth(x), fwidth(x), x)
      float livery(vec3 nO){
        float ax = abs(vObj.x), z = vObj.z, y = vObj.y, k = uLiverySize, ends = step(.2, nO.y + step(.5, abs(nO.z)));
        // Side and top read as one unfolded sheet, so patterns run over the shoulder without a jump.
        vec2 q = vec2(z, y + (1. - ax) * .8);
        if (uLivery == 1) { float e = .09 * k - abs(ax - .16 * k); return EDGE(e) * ends; }
        if (uLivery == 2) { float e = .085 * k - abs(vObj.x - .3), f = .012 - abs(vObj.x - .3 + .14 * k); return max(EDGE(e), EDGE(f)) * ends; }
        if (uLivery == 3) { float b = y - uBeltY - .05 * z, e = .05 * k - abs(b - .1), f = .007 - abs(b - .14 - .05 * k); return max(EDGE(e), EDGE(f)) * step(.5, abs(nO.x)); }
        if (uLivery == 4) { float t = z + y * 1.1, e = -.35 + (k - 1.) * .7 - t, f = .035 - abs(t + .22 - (k - 1.) * .7); return max(EDGE(e), EDGE(f)); }
        if (uLivery == 5) { float e = uBeltY + .3 * k + .05 * z - y; return EDGE(e); }
        if (uLivery == 6) return smoothstep(1.1, -1.3, z + y * .5 - (k - 1.) * 1.2);
        if (uLivery == 7) {
          vec2 g = vec2(q.x * .8 + q.y * 1.5, q.x * -1.3 + q.y * .9) * 1.7 / k, c = floor(g), f = fract(g); float up = step(f.x, f.y), e = min(min(f.x, 1. - f.x), min(min(f.y, 1. - f.y), abs(f.x - f.y) * .7));
          return step(hash21(c + up * 17.3), smoothstep(1.4, -1.8, z)) * smoothstep(.02, .02 + fwidth(g.x) * 1.4, e);
        }
        if (uLivery == 8) { float t = (y - uBeltY) * 9. / k + sin(z * 2.1 + .6) * 1.1 + z * .8, e = sin(t * 2.) - .1; return EDGE(e) * smoothstep(1.9, 1., z) * step(.35, abs(nO.x) + ax * .2); }
        if (uLivery == 9) {
          vec2 p = q * 9. / k, r = vec2(1., 1.7320508), h = r * .5, a = mod(p, r) - h, b = mod(p - h, r) - h, g = dot(a, a) < dot(b, b) ? a : b;
          float d = max(abs(g.x), dot(abs(g), normalize(r))), e = .56 * smoothstep(1.3, -1.6, z) - d; return smoothstep(-fwidth(p.x), fwidth(p.x), e);
        }
        if (uLivery == 10) { float e = fbm2(q * 3.4 / k + 11.) - .52; return EDGE(e); }
        if (uLivery == 11) { float s = 26. / k, e = sin(z * s) * sin(q.y * s); return EDGE(e) * smoothstep(-.2, -.24, z + y * .5); }
        return 0.;
      }`,
    color: /* glsl */ `
      {
        vec3 nO = normalize(vObjN), view = normalize(vBasis * nO); vec3 vp = normalize(cameraPosition - vWorld);
        float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
        vec3 best = vec3(9.);
        if (abs(nO.x) > .45) { for (int i = 0; i < ${SIDE_SEAMS}; i++) { vec3 d = seg(vObj.zy, uSide[i]); if (d.x < best.x) best = d; } }
        else if (nO.y > .5) { vec2 q = vec2(abs(vObj.x), vObj.z); for (int i = 0; i < ${TOP_SEAMS}; i++) { vec3 d = seg(q, uTop[i]); if (d.x < best.x) best = d; } }
        // Capped, because the slope is meaningless where neighbouring pixels used different seam lists.
        float w = clamp(length(vec2(dFdx(best.x), dFdy(best.x))), .0008, .02);
        // A dark gap with rolled edges that catch the light.
        gGap = 1. - smoothstep(.0026, .0026 + w, best.x);
        gLean = best.yz * (1. - smoothstep(.0026, .0085 + w, best.x)) * (1. - gGap) * smoothstep(.006, .001, w);
        diffuseColor.rgb = mix(diffuseColor.rgb, uLiveryColor, livery(nO));
        // Pearl slides to its second colour as the surface turns away; candy deepens.
        diffuseColor.rgb = mix(diffuseColor.rgb, uFlip.rgb, uFlip.a * pow(1. - facing, 1.6));
        // Which panel this is: roof, bonnet or mirror may wear their own finish.
        float mark = 0.;
        if (vZone.r < .5 && vZone.g > .5) mark = uPanels.x; else if (vZone.b > .5 && vZone.r < .5) mark = uPanels.z; else if (vZone.r > .5 && vZone.g < .5) mark = uPanels.y; else if (vZone.b < .5) mark = 1.;
        else if (uPanels.y > .5 && nO.y > .35) {
          // Bonnet outline: straight sides, then the shut line round the nose.
          float x = abs(vObj.x), edge = x < uTop[3].x ? mix(uTop[3].w, uTop[3].y, x / uTop[3].x) : x < uTop[2].x ? mix(uTop[2].w, uTop[2].y, (x - uTop[2].z) / (uTop[2].x - uTop[2].z)) : mix(uTop[1].w, uTop[1].y, (x - uTop[1].z) / (uTop[1].x - uTop[1].z));
          if (vObj.z > uTop[0].y - .03 && vObj.z < edge && x < mix(uTop[0].x, uTop[0].z, clamp((vObj.z - uTop[0].y) / (uTop[0].w - uTop[0].y), 0., 1.))) mark = uPanels.y;
        }
        gPanel = mark; gWeave = vec3(.5, 0., 0.);
        if (mark > 2.5) { gWeave = carbonAt(vObj, nO); diffuseColor.rgb = vec3(.012 + .035 * gWeave.x); }
        else if (mark > 1.5) diffuseColor.rgb = vec3(.006);
        else if (mark > .5) diffuseColor.rgb = uAccent;
        gTrim = 1. - smoothstep(uSill.x - .035, uSill.x - .031, vObj.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), max(gTrim, gGap * .96));
      }`,
    surface: /* glsl */ `
      metalnessFactor *= 1. - max(gTrim, gGap); roughnessFactor = mix(roughnessFactor, .55, gTrim);
      if (gPanel > 1.5) { metalnessFactor = 0.; roughnessFactor = .45; }
      {
        vec3 lean = abs(vObjN.x) > .45 ? vec3(0., gLean.y, gLean.x) : vec3(gLean.x * sign(vObj.x), 0., gLean.y);
        vec3 tilt = normalize(vBasis * lean + 1e-6) * min(length(lean), 1.) * .55;
        normal = normalize(normal - tilt);
        #ifdef USE_CLEARCOAT
          clearcoatNormal = normalize(clearcoatNormal - tilt);
        #endif
        // Metal flakes sit under the lacquer, so only the base layer sparkles.
        float px = length(fwidth(vObj)), near = smoothstep(.0042, .0009, px) * (1. - step(1.5, gPanel));
        if (uFlake * near > .01) { vec3 c = floor(vObj * 760.); normal = normalize(normal + (vec3(hash21(c.xy + c.z * .37), hash21(c.yz + c.x * .71), hash21(c.zx + c.y * .53)) - .5) * uFlake * near); }
        if (uBrushed > .5) { float g = vnoise(vec2(vObj.z * 14., (vObj.y + vObj.x) * 1500.)) - .5; normal = normalize(normal + vBasis * vec3(g * .1, g * .12, 0.) * smoothstep(.004, .0008, px)); roughnessFactor += g * .1; }
      }`,
    // The road shades the lower body, and gaps let nothing in.
    reflection: '{ float ao = mix(.4, 1., smoothstep(uSill.y, uSill.y + .42, vObj.y)) * (1. - .9 * gGap); radiance *= ao; irradiance *= ao; clearcoatRadiance *= ao; }',
  });
  return { m, set(b: Build) {
    const f = FINISH[b.finish];
    m.color.set(b.paint); if (b.finish === 'chrome') m.color.lerp(new THREE.Color('#ffffff'), 0.55);
    m.metalness = f.metal; m.roughness = f.rough; m.clearcoat = Math.max(0.001, f.coat); m.clearcoatRoughness = f.coatRough;
    u.uFlake.value = f.flake; u.uBrushed.value = b.finish === 'brushed' ? 1 : 0;
    const second = new THREE.Color(b.finish === 'pearl' ? b.flip : b.paint); if (b.finish === 'candy') second.multiplyScalar(0.25);
    u.uFlip.value.set(second.r, second.g, second.b, b.finish === 'pearl' ? 0.95 : b.finish === 'candy' ? 0.8 : 0);
    u.uLivery.value = LIVERIES.indexOf(b.livery); u.uLiveryColor.value.set(b.liveryColor); u.uLiverySize.value = Math.exp(b.liverySize * 0.7); u.uAccent.value.set(b.accent);
    u.uPanels.value.set(PANELS.indexOf(b.roof), PANELS.indexOf(b.hood), PANELS.indexOf(b.mirrors));
  } };
}

/** Added parts: carbon, black, or painted. */
function aeroMaterial() {
  const u = { uCarbon: { value: 1 } };
  const m = patchLit(new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.05 }), {
    key: 'aero', uniforms: u, vertexHead: OBJECT.head, vertex: OBJECT.body,
    fragmentHead: `${OBJECT.head} uniform float uCarbon; vec3 gW; ${CARBON}`,
    color: 'gW = vec3(.5, 0., 0.); if (uCarbon > .5) { gW = carbonAt(vObj, normalize(vObjN)); diffuseColor.rgb = vec3(.01 + .04 * gW.x); }',
    surface: 'normal = normalize(normal + vBasis * vec3(gW.y, gW.z, gW.y) * .35 * uCarbon);',
    reflection: '{ float ao = mix(.45, 1., smoothstep(.02, .45, vObj.y)); radiance *= ao; irradiance *= ao; }',
  });
  return { m, set(b: Build) {
    const f = FINISH[b.finish], painted = b.parts === 'body' || b.parts === 'accent';
    u.uCarbon.value = b.parts === 'carbon' ? 1 : 0;
    m.color.set(b.parts === 'body' ? b.paint : b.parts === 'accent' ? b.accent : '#0c0d0f');
    m.metalness = painted ? f.metal : 0; m.roughness = painted ? f.rough : 0.42; m.clearcoat = painted ? Math.max(0.001, f.coat) : b.parts === 'carbon' ? 0.9 : 0.12;
  } };
}

const RIM: Record<Build['rimFinish'], [number, number]> = { gloss: [0.35, 0.16], satin: [0.85, 0.3], polished: [1, 0.09], matte: [0.4, 0.62] };
const MARKS = ['none', 'arcs', 'ring', 'letters'] as const satisfies readonly Build['tyreMark'][];
let letters: THREE.CanvasTexture | undefined;
/** Raised lettering for the tyre wall, one strip repeated round it. */
function tyreLetters() {
  if (letters) return letters;
  const el = document.createElement('canvas'); el.width = 1024; el.height = 96;
  const c = el.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, 1024, 96); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.font = 'italic 700 92px "Saira Condensed", sans-serif';
  c.fillText('WETLINE', 270, 52); c.font = '600 58px "Saira Condensed", sans-serif'; c.fillText('RAIN SPORT', 740, 52);
  letters = new THREE.CanvasTexture(el); letters.wrapS = THREE.RepeatWrapping; letters.anisotropy = 8;
  return letters;
}

const metalMat = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 1, envMapIntensity: 1.3, side: THREE.DoubleSide, vertexColors: true }), { key: 'metal' });
/** Honeycomb mesh, drawn in the panel's own metres so cells are the same size on every car. */
const grilleMat = patchLit(new THREE.MeshStandardMaterial({ color: '#1a1c1f', roughness: 0.32, metalness: 0.7, side: THREE.DoubleSide, alphaToCoverage: true, map: white() }), {
  key: 'grille',
  color: `{
    vec2 p = vMapUv * 42., r = vec2(1., 1.7320508), h = r * .5, a = mod(p, r) - h, b = mod(p - h, r) - h, g = dot(a, a) < dot(b, b) ? a : b;
    float d = .5 - max(abs(g.x), dot(abs(g), normalize(r))), w = fwidth(p.x + p.y) * .7;
    float wire = 1. - smoothstep(.085 - w, .085 + w, d);
    // Far away the mesh averages out to a dark tint.
    diffuseColor.a = mix(wire, .5, smoothstep(.25, .8, w));
    diffuseColor.rgb *= .6 + .9 * smoothstep(.09, 0., d);
  }`,
});
const linerMat = new THREE.MeshBasicMaterial({ color: '#030304', side: THREE.DoubleSide });
const cabinMetal = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.85, side: THREE.DoubleSide, vertexColors: true }), { key: 'cabin-metal', reflection: 'radiance *= .7; irradiance *= .7;' });
/** What the driver's mirror shows. The picture is supplied while it is being drawn; otherwise it is dark glass. */
export const mirrorMat = new THREE.MeshBasicMaterial({ color: '#0d1114' });

/** Every material one car wears. Shared shader programs, own colours. */
export class CarMaterials {
  readonly swatches = Array.from({ length: SLOTS }, () => new THREE.Color(0.02, 0.02, 0.02));
  private readonly u = { uSwatch: { value: this.swatches }, uRoom: { value: 0 } };
  /** Soft light inside the cabin, for whoever sits in it. */
  set room(v: number) { this.u.uRoom.value = v; }
  private readonly paintKit: ReturnType<typeof paintMaterial>;
  private readonly aeroKit = aeroMaterial();
  readonly paint: THREE.Material;
  readonly aero = this.aeroKit.m;
  readonly glass = clear({ color: '#020303', roughness: 0.03, envMapIntensity: 1.25, opacity: 0.5 }, 'glass') as THREE.MeshPhysicalMaterial;
  readonly lens = clear({ color: '#000000', roughness: 0.04, envMapIntensity: 1.1, opacity: 0.06 }, 'lens') as THREE.MeshPhysicalMaterial;
  readonly redLens = clear({ color: '#4a0406', roughness: 0.06, envMapIntensity: 1.1, opacity: 0.42, emissive: '#1a0102' }, 'red-lens') as THREE.MeshPhysicalMaterial;
  readonly trim = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.48, metalness: 0.1, side: THREE.DoubleSide }), { key: 'trim', uniforms: this.u, ...TINT_VERTEX, fragmentHead: `${SWATCH_GLSL} uniform float uRoom;`, color: 'diffuseColor.rgb *= swatch(vTint);', emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uRoom;', surface: 'roughnessFactor *= .85 + .3 * vnoise(vWorld.xz * 90. + vWorld.y * 70.);' });
  /** Leather, cloth and soft plastic, with a fine grain, in the car's own shade. */
  readonly soft = patchLit(new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0, side: THREE.DoubleSide }), {
    key: 'soft', uniforms: this.u, vertexHead: `${TINT_VERTEX.vertexHead} ${OBJECT.head}`, vertex: `${TINT_VERTEX.vertex} ${OBJECT.body}`, fragmentHead: `${SWATCH_GLSL} ${OBJECT.head} uniform float uRoom;`,
    color: 'diffuseColor.rgb *= swatch(vTint);',
    // Light from the windows above, and a warm strip in the footwells.
    emissive: '{ vec3 up = normalize(vObjN); totalEmissiveRadiance += diffuseColor.rgb * uRoom * (vec3(.75, .85, 1.) * (.7 + .5 * up.y) + vec3(1., .72, .42) * smoothstep(.75, .35, vObj.y) * 1.1); }',
    surface: `{
      float px = length(fwidth(vObj)), k = smoothstep(.0016, .0003, px); vec3 a = abs(normalize(vObjN)); vec2 p = (a.x > a.y && a.x > a.z ? vObj.zy : a.y > a.z ? vObj.xz : vObj.xy) * 620.;
      if (k > .01) { float h = vnoise(p) + .5 * vnoise(p * 2.3); vec2 g = vec2(vnoise(p + vec2(.35, 0.)) + .5 * vnoise(p * 2.3 + vec2(.8, 0.)) - h, vnoise(p + vec2(0., .35)) + .5 * vnoise(p * 2.3 + vec2(0., .8)) - h); normal = normalize(normal + vBasis * vec3(g.x, g.y, g.x) * .5 * k); roughnessFactor += (h - .75) * .22 * k; }
    }`,
    reflection: 'radiance *= .5; irradiance *= .8;',
  });
  readonly rim: THREE.MeshStandardMaterial = patchLit(new THREE.MeshStandardMaterial({ envMapIntensity: 1.35, side: THREE.DoubleSide }), {
    key: 'rim', uniforms: this.u, ...TINT_VERTEX, fragmentHead: SWATCH_GLSL, color: 'int gSlot = slotOf(vTint); diffuseColor.rgb *= swatch(vTint);',
    // The lip stays turned and bright whatever the face wears; the disc and barrel are bare metal.
    surface: 'if (gSlot == 5) { metalnessFactor = 1.; roughnessFactor = min(roughnessFactor, .14); } else if (gSlot < 0) { metalnessFactor = .85; roughnessFactor = .32; }',
  });
  private readonly tyreU = { uMark: { value: 0 }, uMarkColor: { value: new THREE.Color() }, uTyre: { value: new THREE.Vector2(0.27, 0.35) }, uLetters: { value: tyreLetters() } };
  readonly tyre = patchLit(new THREE.MeshStandardMaterial({ ...rubber() }), {
    key: 'tyre', uniforms: this.tyreU, vertexHead: OBJECT.head, vertex: OBJECT.body,
    fragmentHead: `${OBJECT.head} uniform int uMark; uniform vec3 uMarkColor; uniform vec2 uTyre; uniform sampler2D uLetters; float gRib;`,
    color: `{
      float rad = length(vObj.yz), t = (rad - uTyre.x) / (uTyre.y - uTyre.x), a = atan(vObj.z, vObj.y), wall = step(.55, abs(normalize(vObjN).x)), outer = step(0., vObj.x);
      // The wall: moulded ribs, two raised rings, and lettering that is always there, painted or not.
      float w = fwidth(t) + 1e-4, ring = smoothstep(.02 + w, .02, abs(t - .3)) + smoothstep(.015 + w, .015, abs(t - .8));
      float s = 0.; vec2 q = vec2(a / 6.2831853 * 3., (t - .4) / .32);
      if (q.y > 0. && q.y < 1.) s = textureGrad(uLetters, q, vec2(dFdx(t), dFdx(t)) * .3, vec2(dFdy(t), dFdy(t)) * .3).r;
      gRib = wall * (ring * .5 + s * .6 + (t > .82 ? .35 * step(.5, fract(a * 28.)) : 0.));
      diffuseColor.rgb *= 1. + gRib * .5;
      float m = 0., band = smoothstep(.06 + w, .06, abs(t - .55)), side = abs(fract(a / 6.2831853 * 2. + .5) - .5);
      if (uMark == 1) m = band * step(side, .2) ; else if (uMark == 2) m = smoothstep(.035 + w, .035, abs(t - .55)); else if (uMark == 3) m = s;
      diffuseColor.rgb = mix(diffuseColor.rgb, uMarkColor * .85, m * wall * outer);
    }`,
    surface: 'roughnessFactor *= 1. - .3 * uWetness; normal = normalize(normal + vBasis * vec3(0., vObj.yz) * -gRib * .5);',
  });
  readonly caliper = patchLit(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 }), { key: 'caliper' });
  readonly decal = patchLit(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, map: white() }), { key: 'decal' });
  readonly head = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  readonly tail = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  readonly metal = metalMat; readonly grille = grilleMat; readonly liner = linerMat; readonly cabinMetal = cabinMetal;
  smoke = 0;

  constructor(geo: CarGeometry) { this.paintKit = paintMaterial(geo); this.paint = this.paintKit.m; }

  set(b: Build, rimRadius: number, wheelRadius: number) {
    this.paintKit.set(b); this.aeroKit.set(b);
    [b.seats, b.belts, b.dash, b.cageColor, b.rimColor, b.lipColor, b.nuts, '#000000', b.helmet, b.suit, b.accent].forEach((c, i) => this.swatches[i]!.set(c));
    // Window colour stays subtle: the film darkens what is behind it more than it colours the surface.
    const t = (b.tint + 1) / 2;
    this.glass.color.set(b.tintColor).multiplyScalar(0.05 + 0.12 * t); this.glass.opacity = 0.26 + 0.62 * t;
    this.smoke = (b.tailTint + 1) / 2;
    this.lens.opacity = 0.03 + 0.42 * Math.max(0, b.tailTint); this.redLens.opacity = 0.32 + 0.45 * this.smoke; this.redLens.color.set('#4a0406').multiplyScalar(1 - 0.8 * this.smoke);
    this.head.color.set(b.headColor).multiplyScalar(13 * (1 - 0.35 * Math.max(0, b.tailTint)));
    [this.rim.metalness, this.rim.roughness] = RIM[b.rimFinish];
    this.caliper.color.set(b.caliper);
    this.tyreU.uMark.value = MARKS.indexOf(b.tyreMark); this.tyreU.uMarkColor.value.set(b.tyreColor); this.tyreU.uTyre.value.set(rimRadius, wheelRadius);
  }
  stickers(t: THREE.Texture) { if (this.decal.map !== t) { this.decal.map?.dispose(); this.decal.map = t; } }
  dispose() { this.decal.map?.dispose(); for (const m of [this.paint, this.aero, this.glass, this.lens, this.redLens, this.trim, this.soft, this.rim, this.tyre, this.caliper, this.decal, this.head, this.tail]) m.dispose(); }
}
