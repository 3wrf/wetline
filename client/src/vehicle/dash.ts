import * as THREE from 'three';
import { clamp, damp, lerp } from '@shared/math.ts';
import { type CabinStyle, SCREEN } from './cabin.ts';

/** Everything the instruments show. */
export interface DashState { rpm: number; redline: number; kmh: number; gear: number; boost: number; topKmh: number; line1: string; line2: string; map: readonly { x: number; z: number }[]; at: { x: number; z: number; yaw: number } | null; electric: boolean }
const TAU = Math.PI * 2, FONT = '"Saira Condensed", "Arial Narrow", sans-serif';

/** Live instruments for the car you sit in, drawn to a small picture about thirty times a second. */
export class Dash {
  readonly texture: THREE.CanvasTexture;
  private readonly c: CanvasRenderingContext2D;
  private readonly still = document.createElement('canvas');
  private stillFor = '';
  private needle = 0;
  private sweep = 0;
  private due = 0;
  private map = '';
  private path: { p: Path2D; k: number; cx: number; cz: number } | null = null;

  constructor(private readonly style: CabinStyle) {
    const el = document.createElement('canvas');
    el.width = SCREEN.w; el.height = SCREEN.h;
    this.c = el.getContext('2d')!;
    this.still.width = SCREEN.w; this.still.height = SCREEN.h;
    this.texture = new THREE.CanvasTexture(el);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
  }

  update(s: DashState, dt: number) {
    // Needles have a little weight: quick, but never a jump.
    this.needle = damp(this.needle, clamp(s.rpm / s.redline, 0, 1.05), 24, dt); this.sweep = damp(this.sweep, s.kmh, 14, dt);
    if ((this.due -= dt) > 0) return;
    this.due = 1 / 32;
    const c = this.c, key = `${s.redline}${s.topKmh}`;
    if (this.stillFor !== key) { this.stillFor = key; this.back(this.still.getContext('2d')!, s); }
    c.drawImage(this.still, 0, 0);
    this.front(c, s); this.centre(c, s);
    this.texture.needsUpdate = true;
  }

  private text(c: CanvasRenderingContext2D, t: string, x: number, y: number, size: number, color = '#eceae4', weight = 600, align: CanvasTextAlign = 'center') { c.font = `${weight} ${size}px ${FONT}`; c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(t, x, y); }
  private readonly from = Math.PI * 0.75;
  private readonly to = Math.PI * 2.25;
  private dial(c: CanvasRenderingContext2D, x: number, y: number, r: number, max: number, step: number, label: string, hot: number) {
    const g = c.createRadialGradient(x, y, r * 0.2, x, y, r); g.addColorStop(0, '#15171a'); g.addColorStop(1, '#07080a');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.strokeStyle = '#777c81'; c.lineWidth = r * 0.03; c.beginPath(); c.arc(x, y, r * 0.985, 0, TAU); c.stroke();
    const n = Math.round(max / step), A = (v: number) => lerp(this.from, this.to, v / max);
    if (hot < max) { c.strokeStyle = '#d8301c'; c.lineWidth = r * 0.06; c.beginPath(); c.arc(x, y, r * 0.89, A(hot), this.to); c.stroke(); }
    for (let i = 0; i <= n * 5; i++) { const a = A((i * step) / 5), big = i % 5 === 0; c.strokeStyle = big ? '#f3f1ea' : '#8d9296'; c.lineWidth = r * (big ? 0.025 : 0.012); c.beginPath(); c.moveTo(x + Math.cos(a) * r * 0.92, y + Math.sin(a) * r * 0.92); c.lineTo(x + Math.cos(a) * r * (big ? 0.79 : 0.85), y + Math.sin(a) * r * (big ? 0.79 : 0.85)); c.stroke(); }
    for (let i = 0; i <= n; i++) { const a = A(i * step); this.text(c, String(i * step), x + Math.cos(a) * r * 0.64, y + Math.sin(a) * r * 0.64, r * 0.17); }
    this.text(c, label, x, y - r * 0.3, r * 0.115, '#a5aaad', 400);
  }
  private hand(c: CanvasRenderingContext2D, x: number, y: number, r: number, f: number, color = '#ff5a2a') {
    const a = lerp(this.from, this.to, clamp(f, 0, 1.03)), ca = Math.cos(a), sa = Math.sin(a);
    c.save(); c.shadowColor = 'rgb(0 0 0 / .7)'; c.shadowBlur = 6; c.shadowOffsetY = 4;
    c.fillStyle = color; c.beginPath(); c.moveTo(x + ca * r * 0.86, y + sa * r * 0.86); c.lineTo(x - sa * r * 0.03 - ca * r * 0.16, y + ca * r * 0.03 - sa * r * 0.16); c.lineTo(x + sa * r * 0.03 - ca * r * 0.16, y - ca * r * 0.03 - sa * r * 0.16); c.fill();
    c.restore(); c.fillStyle = '#1c1f22'; c.beginPath(); c.arc(x, y, r * 0.11, 0, TAU); c.fill();
  }
  private speedMax(s: DashState) { return Math.ceil((s.topKmh * 1.08) / 40) * 40; }

  /** The printed part, drawn once. */
  private back(c: CanvasRenderingContext2D, s: DashState) {
    c.fillStyle = '#050607'; c.fillRect(0, 0, SCREEN.w, SCREEN.h);
    const k = s.redline / 1000, top = Math.ceil(k + 0.6);
    if (this.style.gauges === 'dials') { this.dial(c, 166, 162, 148, top, 1, 'RPM x1000', k); this.dial(c, 474, 162, 148, this.speedMax(s), 40, 'km/h', 1e9); }
    if (this.style.gauges === 'triple') { this.dial(c, 320, 162, 154, top, 1, 'RPM x1000', k); this.dial(c, 92, 186, 90, this.speedMax(s), 80, 'km/h', 1e9); this.dial(c, 548, 186, 90, 100, 25, 'BOOST', 1e9); }
  }

  private front(c: CanvasRenderingContext2D, s: DashState) {
    const g = s.electric ? (s.gear < 0 ? 'R' : 'D') : s.gear < 0 ? 'R' : String(s.gear + 1), v = String(Math.round(this.sweep)), hot = this.needle > 0.94, kind = this.style.gauges, max = this.speedMax(s), top = Math.ceil(s.redline / 1000 + 0.6), f = (this.needle * s.redline) / 1000 / top;
    if (kind === 'dials') {
      this.hand(c, 166, 162, 148, f); this.hand(c, 474, 162, 148, this.sweep / max);
      this.text(c, g, 166, 252, 52, hot ? '#ff5a3a' : '#eceae4', 700); this.text(c, v, 474, 252, 46, '#eceae4', 700);
      c.fillStyle = '#1f2326'; c.fillRect(296, 288, 48, 8); c.fillStyle = '#58a6ff'; c.fillRect(296, 288, 48 * s.boost, 8);
    } else if (kind === 'triple') {
      this.hand(c, 320, 162, 154, f, '#f2c200'); this.hand(c, 92, 186, 90, this.sweep / max, '#f2c200'); this.hand(c, 548, 186, 90, s.boost, '#58a6ff');
      this.text(c, g, 320, 256, 60, hot ? '#ff5a3a' : '#eceae4', 700); this.text(c, v, 92, 240, 30, '#eceae4', 700);
    } else if (kind === 'glass') {
      // Calm and wide: one arc of power, the speed, nothing else.
      this.text(c, v, 320, 140, 150, '#f3f1ea', 700); this.text(c, 'km/h', 320, 226, 28, '#8f979c', 400); this.text(c, g, 320, 276, 40, '#8fd0e0', 700);
      for (const [r, x, col, lab] of [[this.needle, 110, '#8fd0e0', 'POWER'], [s.boost, 530, '#58a6ff', 'BOOST']] as const) { c.lineWidth = 12; c.lineCap = 'round'; c.strokeStyle = '#1a2024'; c.beginPath(); c.arc(x, 160, 76, Math.PI * 0.75, Math.PI * 2.25); c.stroke(); c.strokeStyle = col; c.beginPath(); c.arc(x, 160, 76, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * clamp(r, 0.002, 1))); c.stroke(); this.text(c, lab, x, 160, 24, '#a5adb1', 400); }
    } else {
      // A bar of lights over the gear, as on a race car's display.
      const n = 26, race = kind === 'race';
      for (let i = 0; i < n; i++) { const on = i / n < this.needle, x = 24 + (i * 592) / n, h = race ? 34 : 26 + 34 * (i / n) ** 1.6; c.fillStyle = on ? (i > n * 0.86 ? '#ff3b26' : i > n * 0.66 ? '#f2c200' : race ? '#46d07a' : '#eceae4') : '#15191c'; c.fillRect(x, race ? 22 : 78 - h, 592 / n - 4, h); }
      this.text(c, g, 320, 196, 200, hot ? '#ff5a3a' : '#f5f3ec', 700); this.text(c, v, 118, 180, 100, '#eceae4', 700); this.text(c, 'km/h', 118, 244, 26, '#8f979c', 400);
      this.text(c, String(Math.round((this.needle * s.redline) / 50) * 50), 522, 180, 74, '#eceae4', 700); this.text(c, 'rpm', 522, 244, 26, '#8f979c', 400);
      c.fillStyle = '#1a1f22'; c.fillRect(24, 296, 592, 10); c.fillStyle = '#58a6ff'; c.fillRect(24, 296, 592 * s.boost, 10);
    }
  }

  /** Centre screen: where you are, and what is playing. */
  private centre(c: CanvasRenderingContext2D, s: DashState) {
    const [x, , w, h] = SCREEN.centre;
    c.save(); c.beginPath(); c.rect(x, 0, w, h); c.clip();
    c.fillStyle = '#0b1014'; c.fillRect(x, 0, w, h);
    const key = `${s.map.length}${s.map[0]?.x}`;
    if (this.map !== key) {
      this.map = key; this.path = null;
      if (s.map.length > 2) { const xs = s.map.map((p) => p.x), zs = s.map.map((p) => p.z), p = new Path2D(); s.map.forEach((q, i) => (i ? p.lineTo(-q.x, -q.z) : p.moveTo(-q.x, -q.z))); p.closePath(); this.path = { p, k: 2.4 * Math.min(w / (Math.max(...xs) - Math.min(...xs) + 200), h / (Math.max(...zs) - Math.min(...zs) + 200)), cx: 0, cz: 0 }; }
    }
    if (this.path && s.at) {
      // The map turns with the car, which stays in the middle.
      const k = Math.max(this.path.k, 0.35);
      c.save(); c.translate(x + w / 2, h * 0.55); c.rotate(s.at.yaw); c.scale(k, k); c.translate(s.at.x, s.at.z);
      c.lineJoin = 'round'; c.strokeStyle = '#2b3840'; c.lineWidth = 26 / k; c.stroke(this.path.p); c.strokeStyle = '#dfe6e8'; c.lineWidth = 12 / k; c.stroke(this.path.p); c.restore();
      c.fillStyle = '#f2c200'; c.beginPath(); c.moveTo(x + w / 2, h * 0.55 - 17); c.lineTo(x + w / 2 + 12, h * 0.55 + 13); c.lineTo(x + w / 2, h * 0.55 + 6); c.lineTo(x + w / 2 - 12, h * 0.55 + 13); c.fill();
    }
    c.fillStyle = 'rgb(8 12 15 / .9)'; c.fillRect(x, h - 74, w, 74); c.fillRect(x, 0, w, 40);
    this.text(c, s.line1, x + 18, 21, 26, '#c9d0d3', 600, 'left'); this.text(c, new Date().toTimeString().slice(0, 5), x + w - 18, 21, 26, '#c9d0d3', 600, 'right');
    this.text(c, s.line2 || 'Radio off', x + w / 2, h - 37, 30, s.line2 ? '#f3f1ea' : '#6d767b', 600);
    c.restore();
  }
  dispose() { this.texture.dispose(); }
}
