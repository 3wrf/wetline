import * as THREE from 'three';

/**
 * Parts whose colour the driver chooses do not store a colour but a slot number, written as
 * red 1, blue 0 and the slot in green. The shader looks the slot up in the car's own palette,
 * so one shared geometry can wear any colours. No real part here is a pure red-to-yellow.
 */
export const SLOTS = 16;
const slot = (i: number) => new THREE.Color().setRGB(1, (i + 0.5) / SLOTS, 0, THREE.LinearSRGBColorSpace);
export const SWATCH = { seat: slot(0), belt: slot(1), dash: slot(2), cage: slot(3), rim: slot(4), lip: slot(5), nut: slot(6), helmet: slot(8), suit: slot(9), accent: slot(10) };
export const SWATCH_GLSL = /* glsl */ `
  varying vec3 vTint; uniform vec3 uSwatch[${SLOTS}];
  int slotOf(vec3 c){ return c.r > .985 && c.b < .004 ? int(c.g * ${SLOTS}. ) : -1; }
  vec3 swatch(vec3 c){ int i = slotOf(c); return i < 0 ? c : uSwatch[clamp(i, 0, ${SLOTS - 1})]; }`;
export const TINT_VERTEX = { vertexHead: 'attribute vec3 color; varying vec3 vTint;', vertex: 'vTint = color;' };
