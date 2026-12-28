import * as THREE from 'three';
import { clamp, mulberry32 } from '@shared/math.ts';

export interface PbrSet { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }
type Field = Float32Array;

/** Tileable value noise: lattice wraps at `cells`, so textures repeat without seams. */
function noise(size: number, cells: number, seed: number): Field {
  const r = mulberry32(seed), g = Float32Array.from({ length: cells * cells }, r), out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * cells, j = Math.floor(v), t = v - j, ty = t * t * (3 - 2 * t), j1 = ((j + 1) % cells) * cells, j0 = j * cells;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells, i = Math.floor(u), s = u - i, sx = s * s * (3 - 2 * s), i1 = (i + 1) % cells;
      const a = g[j0 + i]! + (g[j0 + i1]! - g[j0 + i]!) * sx, b = g[j1 + i]! + (g[j1 + i1]! - g[j1 + i]!) * sx;
      out[y * size + x] = a + (b - a) * ty;
    }
  }
  return out;
}
function fbm(size: number, cells: number, octaves: number, seed: number, gain = 0.5): Field {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves && cells << o <= size; o++, amp *= gain) {
    const n = noise(size, cells << o, seed + o * 17);
    for (let i = 0; i < out.length; i++) out[i]! += n[i]! * amp;
    total += amp;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

function texture(data: Uint8Array<ArrayBuffer>, size: number, srgb: boolean) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
const pack = (size: number, f: (i: number) => [number, number, number]) => {
  const d = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const c = f(i);
    for (let k = 0; k < 3; k++) d[i * 4 + k] = clamp(c[k]! * 255, 0, 255);
    d[i * 4 + 3] = 255;
  }
  return d;
};
/** Height field to tangent-space normals. */
function normals(h: Field, size: number, strength: number) {
  return texture(pack(size, (i) => {
    const x = i % size, y = (i / size) | 0;
    const at = (a: number, b: number) => h[((b + size) % size) * size + ((a + size) % size)]!;
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength, m = Math.hypot(dx, dy, 1);
    return [dx / m / 2 + 0.5, dy / m / 2 + 0.5, 1 / m / 2 + 0.5];
  }), size, false);
}
/** Albedo from a base colour range and mask, roughness stored in the green channel as glTF does. */
function set(size: number, h: Field, strength: number, color: (i: number) => [number, number, number], rough: (i: number) => number): PbrSet {
  return {
    map: texture(pack(size, color), size, true),
    normalMap: normals(h, size, strength),
    roughnessMap: texture(pack(size, (i) => [1, rough(i), 0]), size, false),
  };
}

const memo = <T,>(f: () => T) => { let v: T | undefined; return () => (v ??= f()); };

export const rubber = memo(() => {
  const n = 256, fine = noise(n, 128, 31), wide = fbm(n, 4, 4, 32);
  const h = fine.map((f, i) => {
    // Two circumferential grooves and angled sipes across the tread (v runs across the tyre).
    const x = i % n, y = ((i / n) | 0) / n;
    const groove = Math.abs(y - 0.36) < 0.03 || Math.abs(y - 0.64) < 0.03 ? 1 : 0;
    const sipe = ((x + Math.abs(y - 0.5) * n * 0.7) % 32) < 5 && (y < 0.33 || y > 0.67) ? 1 : 0;
    return f * 0.15 - Math.max(groove, sipe);
  });
  return set(n, h, 2.2, (i) => { const v = 0.035 + wide[i]! * 0.03; return [v, v, v]; }, (i) => 0.78 + wide[i]! * 0.15);
});
/** Fine metallic flake for car paint: many tiny facets, each tilted its own way. */
export const paintFlakes = memo(() => {
  const n = 256, r = mulberry32(41);
  const d = pack(n, () => { const a = r() * 6.283, m = r() ** 2 * 0.22; return [0.5 + Math.cos(a) * m, 0.5 + Math.sin(a) * m, 0.98]; });
  return texture(d, n, false);
});

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas');
  el.width = w; el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Alpha cards for foliage: a pine bough, or a spray of leaves on twigs. Shared by every world, never disposed. */
const card = (kind: 'pine' | 'leaf') => canvas(512, 512, (c) => {
  const r = mulberry32(kind === 'pine' ? 51 : 52);
  // Bleed colour under transparent texels so mipmaps do not grow pale fringes.
  c.fillStyle = kind === 'pine' ? 'rgba(44,62,38,0.004)' : 'rgba(84,104,44,0.004)';
  c.fillRect(0, 0, 512, 512);
  c.lineCap = 'round';
  if (kind === 'pine') {
    const twig = (x: number, y: number, a: number, len: number, depth: number) => {
      const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
      c.strokeStyle = '#4a3b2a'; c.lineWidth = 1.5 + depth * 2;
      c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
      for (let k = 0; k < len / 1.7; k++) {
        const t = r() ** 0.9, px = x + (ex - x) * t, py = y + (ey - y) * t;
        for (const side of [-1, 1]) {
          const na = a + side * (0.55 + r() * 0.5), nl = 15 + r() * 14;
          // Newer growth at the tips is paler.
          c.strokeStyle = `hsl(${95 + r() * 32} ${22 + r() * 16}% ${15 + r() * 13 + t * 9}%)`; c.lineWidth = 2.1;
          c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); c.stroke();
        }
      }
      if (depth > 0) for (let k = 1; k <= 7; k++) for (const s of [-1, 1]) twig(x + ((ex - x) * k) / 8, y + ((ey - y) * k) / 8, a + s * (0.7 + r() * 0.2), len * (0.5 - k * 0.04), depth - 1);
    };
    twig(10, 256, 0, 455, 1);
  } else {
    const leaf = (x: number, y: number, a: number, l: number) => {
      const h = 74 + r() * 30, s = 34 + r() * 22, v = 24 + r() * 20;
      c.save(); c.translate(x, y); c.rotate(a);
      const g = c.createLinearGradient(0, -l * 0.3, 0, l * 0.3);
      g.addColorStop(0, `hsl(${h} ${s}% ${v + 6}%)`); g.addColorStop(0.49, `hsl(${h} ${s}% ${v}%)`); g.addColorStop(0.51, `hsl(${h} ${s}% ${v - 6}%)`); g.addColorStop(1, `hsl(${h} ${s}% ${v - 3}%)`);
      c.fillStyle = g;
      c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(l * 0.35, -l * 0.42, l, 0); c.quadraticCurveTo(l * 0.35, l * 0.42, 0, 0); c.fill();
      c.strokeStyle = `hsl(${h} ${s - 8}% ${v + 14}%)`; c.lineWidth = 0.8; c.beginPath(); c.moveTo(0, 0); c.lineTo(l * 0.92, 0); c.stroke();
      c.restore();
    };
    for (let k = 0; k < 15; k++) {
      const a = (k / 15) * 6.283 + r() * 0.4, len = 120 + r() * 100;
      let x = 256 + Math.cos(a) * 14, y = 256 + Math.sin(a) * 14, b = a;
      for (let d = 0; d < len; d += 9) {
        const nx = x + Math.cos(b) * 9, ny = y + Math.sin(b) * 9;
        c.strokeStyle = '#4d4028'; c.lineWidth = 2.4 - (d / len) * 1.6; c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.stroke();
        x = nx; y = ny; b += (r() - 0.5) * 0.35;
        for (const s of [-1, 1]) leaf(x, y, b + s * (0.6 + r() * 0.7), 22 + r() * 13);
      }
      leaf(x, y, b, 30);
    }
  }
});
const cards = { pine: memo(() => card('pine')), leaf: memo(() => card('leaf')) };
export const foliageCard = (kind: 'pine' | 'leaf') => cards[kind]();

const FONT = '"Saira Condensed", "Arial Narrow", sans-serif';
export const BANNERS = 8;
/** Fictional trackside sponsors, one per row. */
export const bannerAtlas = memo(() => canvas(1024, 1024, (c) => {
  const rows: [string, string, string][] = [
    ['NORRLAND TYRES', '#101214', '#f2c200'], ['HALDEN OIL', '#7d1017', '#f4efe6'], ['MERIDIAN', '#e9e6df', '#152238'], ['OKTAV AUDIO', '#152238', '#d9dde2'],
    ['PIVOT BRAKES', '#c9541a', '#101214'], ['STRAND FERRIES', '#0f3d3a', '#e9e6df'], ['KILN COFFEE', '#e9e6df', '#7d1017'], ['WETLINE', '#101214', '#e9e6df'],
  ];
  rows.forEach(([text, bg, fg], i) => {
    c.fillStyle = bg; c.fillRect(0, i * 128, 1024, 128);
    c.fillStyle = fg; c.font = `700 92px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, 512, i * 128 + 69, 960);
  });
}));

export const SIGNS = 8;
/** Vertical neon signs, tubes on black, one per column. */
export const neonAtlas = memo(() => canvas(1024, 512, (c) => {
  c.fillStyle = '#000'; c.fillRect(0, 0, 1024, 512);
  const words: [string, string][] = [['HOTEL', '#ff3b52'], ['NOODLE', '#ffb02e'], ['GARAGE', '#39d7ff'], ['CINEMA', '#ff5bd0'], ['OPEN 24', '#7dff8a'], ['TYRES', '#ffd84a'], ['ARCADE', '#a77bff'], ['DINER', '#ff6a3a']];
  words.forEach(([w, color], i) => {
    const x = i * 128 + 64, step = 440 / w.length;
    c.strokeStyle = color; c.lineWidth = 5; c.strokeRect(i * 128 + 14, 14, 100, 484);
    c.font = `600 ${Math.min(84, step * 1.05)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    [...w].forEach((ch, k) => {
      const y = 42 + step * (k + 0.5);
      c.lineWidth = 6; c.strokeText(ch, x, y);
      c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.strokeText(ch, x, y);
      c.strokeStyle = color;
    });
  });
}));

export const chevron = memo(() => canvas(256, 128, (c) => {
  c.fillStyle = '#0a0a0a'; c.fillRect(0, 0, 256, 128);
  c.strokeStyle = '#ffc21a'; c.lineWidth = 24;
  for (const x of [48, 128, 208]) { c.beginPath(); c.moveTo(x - 22, 16); c.lineTo(x + 22, 64); c.lineTo(x - 22, 112); c.stroke(); }
}));
