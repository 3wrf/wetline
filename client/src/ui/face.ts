import { frameOf, type Card, type Emblem, type FrameId } from '@shared/career/career.ts';
import { h } from './dom.ts';

/** Emblems, drawn for a 100 by 100 disc. `k` is the disc's own colour, for cut-outs. */
const EMBLEM: Record<Emblem, string> = {
  helmet: '<path d="M21 60c0-24 14-37 33-37 17 0 27 11 27 29v8H56l-8 15H31c-7 0-10-6-10-15z"/><path fill="k" d="M54 42h26l1 12H56z"/>',
  tyre: '<circle cx="50" cy="50" r="30"/><circle fill="k" cx="50" cy="50" r="19"/><circle cx="50" cy="50" r="6"/><path d="M47 32h6v13h-6zM47 55h6v13h-6zM32 47h13v6H32zM55 47h13v6H55z"/>',
  flag: '<path d="M27 24h5v54h-5z"/><path d="M35 26h14v11H35zM63 26h13v11H63zM49 37h14v11H49zM35 48h14v11H35zM63 48h13v11H63z"/>',
  peak: '<path d="M16 72 41 30l13 21 8-11 22 32z"/><path fill="k" d="m41 38 7 12-7 5-6-4z"/>',
  bolt: '<path d="M58 18 28 55h18l-6 27 32-39H53z"/>',
  shield: '<path d="M50 20c9 6 17 8 26 8 0 25-7 42-26 53-19-11-26-28-26-53 9 0 17-2 26-8z"/><path fill="k" d="M50 31c6 4 11 5 16 6-1 16-6 27-16 34z"/>',
  piston: '<path d="M30 22h40v26H30z"/><path fill="k" d="M30 28h40v3H30zM30 34h40v3H30z"/><path d="M46 48h8v14h-8z"/><circle cx="50" cy="70" r="12"/><circle fill="k" cx="50" cy="70" r="5"/>',
  wolf: '<path d="m24 20 16 14h20l16-14-2 32-14 14-10 17-10-17-14-14z"/><path fill="k" d="m35 48 11 6-8 2zM65 48l-11 6 8 2z"/>',
};
/** Dark, light, highlight and mid tone of each frame's metal, and its stones. */
const METAL: Record<Exclude<FrameId, 'plain'>, readonly [string, string, string, string, string?]> = {
  bronze: ['#4b2a14', '#b87443', '#f3c9a0', '#85502a'], silver: ['#4c5357', '#b4bcc1', '#ffffff', '#7d868c'], gold: ['#5e4108', '#d9a52a', '#fff0b4', '#9c7212'],
  platinum: ['#3d4b56', '#c5d6df', '#ffffff', '#8499a6', '#dff3ff'], emerald: ['#4e4418', '#cdb25a', '#fff3c2', '#8d7730', '#27c07d'], sapphire: ['#39434c', '#b9c6d0', '#ffffff', '#7b8a97', '#3f82ff'],
  amethyst: ['#3f3350', '#b9a7d0', '#ffffff', '#7d6a98', '#a95cff'], ruby: ['#5c3c0c', '#dcae45', '#fff2c4', '#a07722', '#ff3550'], obsidian: ['#050607', '#3a4046', '#cfd8de', '#14181b', '#c9d4db'],
  inferno: ['#2b0b03', '#c2470d', '#ffd68a', '#6d2106', '#ffb02e'],
};
/** How many stones or lugs sit on each frame. */
const STUDS: Partial<Record<FrameId, number>> = { silver: 2, gold: 4, platinum: 4, emerald: 4, sapphire: 6, amethyst: 6, ruby: 8, obsidian: 12, inferno: 12 };

const svg = (inner: string, box = '0 0 100 100') => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="${box}" aria-hidden="true">${inner}</svg>`; return t.content.firstChild as unknown as HTMLElement; };

/** The metals are shared by every frame on the page, so they live in one hidden drawing. */
function metals() {
  if (document.getElementById('metals')) return;
  const s = svg(Object.entries(METAL).map(([id, [a, b, c, d]]) => `<linearGradient id="m-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}"/><stop offset=".22" stop-color="${b}"/><stop offset=".42" stop-color="${a}"/><stop offset=".58" stop-color="${d}"/><stop offset=".76" stop-color="${c}"/><stop offset="1" stop-color="${a}"/></linearGradient>`).join(''));
  s.id = 'metals';
  s.setAttribute('style', 'position:absolute;width:0;height:0');
  document.body.append(s);
}

function ring(id: Exclude<FrameId, 'plain'>) {
  const [dark, , light, , stone] = METAL[id], n = STUDS[id] ?? 0, fill = `url(#m-${id})`;
  let out = '';
  for (let i = 0; i < n; i++) {
    const a = (i * 360) / n + (n === 2 ? 90 : n === 4 && !stone ? 45 : 0), big = i === 0 || n < 5;
    out += `<g transform="rotate(${a} 60 60)">`;
    if (id === 'obsidian' || id === 'inferno') out += `<path d="M60 ${big ? 0 : 4} 65.5 14h-11z" fill="${fill}" stroke="${dark}" stroke-width=".6"/>`;
    else if (!stone) out += `<path d="M53 5.5h14l-2 8H55z" fill="${fill}" stroke="${dark}" stroke-width=".8"/>`;
    if (stone && (id !== 'obsidian' || i % 3 === 0)) { const s = big ? 5.4 : 3.9, y = id === 'obsidian' || id === 'inferno' ? 13 : 10.5; out += `<path d="M60 ${y - s} ${60 + s} ${y} 60 ${y + s} ${60 - s} ${y}z" fill="${stone}" stroke="${dark}" stroke-width=".9"/><path d="M60 ${y - s + 1} ${60 + s * 0.5} ${y - s * 0.2} 60 ${y} ${60 - s * 0.5} ${y - s * 0.2}z" fill="#fff" opacity=".6"/>`; }
    out += '</g>';
  }
  return svg(`<circle cx="60" cy="60" r="49.5" fill="none" stroke="${fill}" stroke-width="8"/><circle cx="60" cy="60" r="53.6" fill="none" stroke="${dark}" stroke-width="1"/><circle cx="60" cy="60" r="45.4" fill="none" stroke="${dark}" stroke-width="1.6"/><circle cx="60" cy="60" r="51.6" fill="none" stroke="${light}" stroke-width=".7" opacity=".55"/>${out}`, '0 0 120 120');
}

/** A driver's picture in the frame their level has earned. */
export function face(c: Pick<Card, 'id' | 'level' | 'look' | 'photo'>, size: number) {
  metals();
  const f = frameOf(c.level).id, el = h('div', { className: `face f-${f}`, style: `--size:${size}rem` },
    f === 'inferno' && fire(),
    c.photo ? h('img', { src: `/api/photo/${encodeURIComponent(c.id)}?v=${c.photo}`, alt: '', draggable: false }) : h('div', { className: 'emblem', style: `background:${c.look.color}` }, emblem(c.look.emblem, c.look.color)),
    f !== 'plain' && ring(f));
  el.dataset.key = `${f}${c.photo ? 'p' : 'e'}`;
  return el;
}
export function emblem(e: Emblem, disc: string) {
  const n = parseInt(disc.slice(1), 16), light = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255 > 0.6;
  // The colour comes from a player: only ever a checked hex value here.
  return svg(`<g fill="${light ? '#14181b' : '#ece9e2'}">${EMBLEM[e].replaceAll('fill="k"', `fill="${/^#[0-9a-f]{6}$/i.test(disc) ? disc : '#2a4a5c'}"`)}</g>`);
}

const W = 72, H = 90, CX = 36, CY = 52, R = 25;
let heat = new Float32Array(W * (H + 2)), image: ImageData | null = null, sheet: HTMLCanvasElement | null = null, running = false, last = 0;
/** Flames round the last frame. One small simulation feeds every copy on the page and rests when there is none. */
function fire() {
  const c = h('canvas', { className: 'fire', width: W, height: H });
  if (!running) { running = true; requestAnimationFrame(burn); }
  return c;
}
let idle = 0;
function burn(t: number) {
  const all = document.querySelectorAll<HTMLCanvasElement>('canvas.fire');
  if (!all.length) { if (++idle > 60) { running = false; idle = 0; return; } return void requestAnimationFrame(burn); }
  idle = 0;
  requestAnimationFrame(burn);
  if (t - last < 32) return;
  last = t;
  for (let k = 0; k < 150; k++) {
    const a = (k / 150) * Math.PI * 2, x = Math.round(CX + Math.cos(a) * R), y = Math.round(CY + Math.sin(a) * R), lick = Math.sin(a * 5 + t * 0.003) + Math.sin(a * 9 - t * 0.0047) + Math.random() * 1.6;
    heat[y * W + x] = Math.max(heat[y * W + x]!, 0.72 + lick * 0.16);
  }
  const next = new Float32Array(heat.length), sway = Math.sin(t * 0.0016) * 0.6;
  for (let y = 0; y < H - 1; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, from = i + W + (Math.random() < Math.abs(sway) * 0.5 ? Math.sign(sway) : 0);
    next[i] = Math.max(0, (heat[from - 1]! + heat[from]! * 2.4 + heat[from + 1]! + heat[from + W]!) / 5.46 - 0.004 - Math.random() * 0.026);
  }
  heat = next;
  sheet ??= Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = sheet.getContext('2d')!;
  image ??= g.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { const v = heat[i]!, o = i * 4; image.data[o] = Math.min(255, v * 640); image.data[o + 1] = Math.min(255, Math.max(0, v - 0.2) * 420); image.data[o + 2] = Math.min(255, Math.max(0, v - 0.55) * 420); image.data[o + 3] = Math.min(255, Math.max(0, v - 0.05) * 620); }
  g.putImageData(image, 0, 0);
  for (const c of all) { const d = c.getContext('2d')!; d.clearRect(0, 0, W, H); d.drawImage(sheet, 0, 0); }
}
