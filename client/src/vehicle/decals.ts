import * as THREE from 'three';
import type { Build } from '@shared/vehicle/build.ts';

type Rect = readonly [number, number, number, number];
const SPONSORS = ['NORRLAND TYRES', 'HALDEN OIL', 'MERIDIAN', 'OKTAV AUDIO', 'PIVOT BRAKES', 'STRAND FERRIES', 'KILN COFFEE', 'WETLINE'];
const S = 1024;
const rect = (x: number, y: number, w: number, h: number): Rect => [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S];
/** Where each marking lives on a car's sticker sheet, as u0, v0, u1, v1. */
export const DECAL = { number: rect(0, 0, 400, 400), plate: rect(410, 0, 600, 400), banner: rect(0, 410, 1024, 150), sponsor: (i: number) => rect(0, 570 + i * 150, 850, 150) };

/** Width and height of each plate shape, in metres. */
export const PLATES = { long: [0.37, 0.1], slim: [0.37, 0.074], short: [0.27, 0.125], tall: [0.2, 0.15] } as const;

export const decalKey = (b: Build) => [b.numberStyle, b.number, b.sponsors, b.banner, b.plate, b.plateShape, b.plateStyle, b.plateInk, b.plateMark, b.accent, b.livery === 'none' ? '' : b.liveryColor, b.paint].join('|');
const bright = (c: string) => { const n = parseInt(c.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255; };
/** One car's own stickers. All brands are invented. */
export function drawDecals(b: Build, el = document.createElement('canvas')) {
  el.width = el.height = S;
  const c = el.getContext('2d')!, font = '"Saira Condensed", "Arial Narrow", sans-serif', ink = bright(b.paint) > 0.5 ? '#131517' : '#f1efe8';
  c.clearRect(0, 0, S, S);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  if (b.numberStyle !== 'none') {
    const plain = b.numberStyle === 'plain';
    if (b.numberStyle === 'disc') { c.fillStyle = '#f1efe8'; c.beginPath(); c.arc(200, 200, 186, 0, 7); c.fill(); c.strokeStyle = '#15171a'; c.lineWidth = 11; c.beginPath(); c.arc(200, 200, 171, 0, 7); c.stroke(); }
    if (b.numberStyle === 'square') { c.fillStyle = '#f1efe8'; c.beginPath(); c.roundRect(16, 40, 368, 320, 26); c.fill(); c.fillStyle = b.livery === 'none' ? '#c0241a' : b.liveryColor; c.fillRect(16, 318, 368, 22); }
    c.fillStyle = plain ? ink : '#101214'; c.font = `700 ${plain ? 330 : b.numberStyle === 'disc' ? 246 : 270}px ${font}`; c.fillText(b.number, 200, b.numberStyle === 'square' ? 186 : 216, plain ? 390 : 310);
  }
  if (b.plateShape !== 'none') plate(c, b, font);
  if (b.banner) { c.fillStyle = 'rgb(8 9 10 / .82)'; c.fillRect(0, 410, S, 150); c.fillStyle = '#f1efe8'; c.font = `700 116px ${font}`; c.fillText(b.banner.toUpperCase(), 512, 492, 980); }
  if (b.sponsors) { const first = (Number(b.number) || 0) % SPONSORS.length; for (let i = 0; i < 3; i++) { c.fillStyle = ink; c.font = `700 118px ${font}`; c.fillText(SPONSORS[(first + i) % SPONSORS.length]!, 425, 570 + i * 150 + 82, 820); } }
  return el;
}
/** The number plate, drawn in its true proportions and squeezed onto its part of the sheet. */
function plate(c: CanvasRenderingContext2D, b: Build, font: string) {
  const [w, h] = PLATES[b.plateShape as keyof typeof PLATES], W = 600, H = (W * h) / w, base = { white: '#e9e7df', black: '#121416', yellow: '#e2b21c', steel: '#9ba1a5', carbon: '#1a1c1f', body: b.paint, accent: b.accent }[b.plateStyle];
  c.save(); c.translate(410, 0); c.scale(1, 400 / H); c.beginPath(); c.rect(0, 0, W, H); c.clip();
  c.fillStyle = base; c.fillRect(0, 0, W, H);
  if (b.plateStyle === 'carbon') for (let y = 0; y < H; y += 9) for (let x = 0; x < W; x += 9) { c.fillStyle = (x + y) % 18 ? '#25282c' : '#15171a'; c.fillRect(x, y, 9, 9); }
  if (b.plateStyle === 'steel') for (let y = 0; y < H; y += 2) { c.fillStyle = `rgb(${y % 6 ? '255 255 255' : '0 0 0'} / ${0.03 + ((y * 37) % 11) / 160})`; c.fillRect(0, y, W, 2); }
  // Letters the same shade as the plate would vanish: fall back to black or white.
  const dark = bright(base) < 0.5, ink = Math.abs(bright(b.plateInk) - bright(base)) < 0.2 ? (dark ? '#f1efe8' : '#16181b') : b.plateInk, tall = H > 240;
  let left = 18, top = 0;
  if (b.plateMark === 'band') { const s = tall ? 78 : 62; c.fillStyle = '#1b3f7a'; c.fillRect(0, 0, s, H); c.fillStyle = '#e9e7df'; c.font = `700 42px ${font}`; c.fillText('W', s / 2, H - 34); left = s + 10; }
  else if (b.plateMark === 'bar') { const s = Math.round(H * (tall ? 0.16 : 0.14)); c.fillStyle = b.accent; c.fillRect(0, 0, W, s); top = s; }
  else if (b.plateMark === 'stripes') { for (const [i, k] of [b.accent, ink, b.accent].entries()) { c.fillStyle = k; c.beginPath(); c.moveTo(20 + i * 26, H); c.lineTo(36 + i * 26, H); c.lineTo(36 + i * 26 + H * 0.3, 0); c.lineTo(20 + i * 26 + H * 0.3, 0); c.fill(); } left = 92 + H * 0.3; }
  else if (b.plateMark !== 'none') {
    const s = Math.min(100, H * 0.62), y = (H - s) / 2; c.fillStyle = b.accent; if (Math.abs(bright(b.accent) - bright(base)) < 0.15) c.fillStyle = ink;
    const p = b.plateMark === 'peak' ? [0, 1, 0.36, 0.12, 0.54, 0.5, 0.68, 0.3, 1, 1] : [0.62, 0, 0.12, 0.58, 0.44, 0.58, 0.34, 1, 0.9, 0.38, 0.56, 0.38];
    c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(20 + p[i]! * s, y + p[i + 1]! * s); c.fill(); left = 34 + s;
  }
  const room = W - left - 20, size = Math.min(H - top, tall ? 250 : 220) * 0.86;
  c.fillStyle = ink; c.font = `600 ${size}px ${font}`; c.fillText(b.plate || '-', left + room / 2, top + (H - top) / 2 + size * 0.055, room);
  c.restore();
}
export function decalTexture(b: Build) {
  const t = new THREE.CanvasTexture(drawDecals(b));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
