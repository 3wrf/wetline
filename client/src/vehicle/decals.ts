import * as THREE from 'three';

type Rect = readonly [number, number, number, number];
const NUMBERS = ['07', '44', '68', '19', '10', '23', '5', '51'];
const SPONSORS = ['NORRLAND TYRES', 'HALDEN OIL', 'MERIDIAN', 'OKTAV AUDIO', 'PIVOT BRAKES', 'STRAND FERRIES', 'KILN COFFEE', 'WETLINE'];
const S = 2048, CELL = 256;
const rect = (x: number, y: number, w: number, h: number): Rect => [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S];

/** Where each marking lives in the atlas, as u0, v0, u1, v1. All brands are invented. */
export const DECAL = {
  number: (n: string) => rect((NUMBERS.indexOf(n) % 8) * CELL, 0, CELL, CELL),
  sponsor: (i: number) => rect(0, 256 + i * 150, 850, 150),
  plate: (n: string) => rect(1024 + (NUMBERS.indexOf(n) % 2) * 512, 256 + Math.floor(NUMBERS.indexOf(n) / 2) * 140, 500, 136),
};
let atlas: THREE.CanvasTexture | undefined;
export function decalAtlas() {
  if (atlas) return atlas;
  const el = document.createElement('canvas');
  el.width = el.height = S;
  const c = el.getContext('2d')!, font = '"Saira Condensed", "Arial Narrow", sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  NUMBERS.forEach((n, i) => {
    const x = i * CELL + CELL / 2, y = CELL / 2;
    c.fillStyle = '#f1efe8'; c.beginPath(); c.arc(x, y, 118, 0, 7); c.fill();
    c.strokeStyle = '#15171a'; c.lineWidth = 7; c.beginPath(); c.arc(x, y, 109, 0, 7); c.stroke();
    c.fillStyle = '#101214'; c.font = `700 158px ${font}`; c.fillText(n, x, y + 10);
  });
  SPONSORS.forEach((s, i) => { c.fillStyle = '#f1efe8'; c.font = `700 118px ${font}`; c.fillText(s, 425, 256 + i * 150 + 82, 820); });
  NUMBERS.forEach((n, i) => {
    const x = 1024 + (i % 2) * 512, y = 256 + Math.floor(i / 2) * 140;
    c.fillStyle = '#e9e7df'; c.fillRect(x, y, 500, 136); c.fillStyle = '#1b3f7a'; c.fillRect(x, y, 56, 136);
    c.fillStyle = '#16181b'; c.font = `600 112px ${font}`; c.fillText(`WTL ${n.padStart(2, '0')}${'KRHNSBTV'[i]}`, x + 276, y + 74, 420);
  });
  atlas = new THREE.CanvasTexture(el);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  return atlas;
}
