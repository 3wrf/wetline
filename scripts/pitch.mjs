/** Offline signal tools for the engine banks: decoding, FFT and pitch tracking. */
import { execFileSync } from 'node:child_process';
export function decode(file, rate, from = 0, len = 1e4) {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(len), '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { maxBuffer: 1 << 29 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let l = 2; l <= n; l <<= 1) { const a = (-2 * Math.PI) / l, h = l >> 1;
    for (let k = 0; k < h; k++) { const c = Math.cos(a * k), s = Math.sin(a * k); for (let i = k; i < n; i += l) { const x = re[i + h] * c - im[i + h] * s, y = re[i + h] * s + im[i + h] * c; re[i + h] = re[i] - x; im[i + h] = im[i] - y; re[i] += x; im[i] += y; } } }
}
export function spectrum(x, at, win, size) {
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < win; i++) re[i] = (x[Math.round(at - win / 2) + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win));
  fft(re, im);
  return Float64Array.from({ length: size / 2 }, (_, i) => Math.hypot(re[i], im[i]));
}
/** Viterbi track of the harmonic spacing between lo(t) and hi(t). Returns [seconds, Hz][] */
export function track(x, rate, { lo, hi, win = 0.14, hop = 0.02, harmonics = 14, slope = 1.2, top = 1400 }) {
  const size = 16384, n = Math.floor(x.length / rate / hop), G = 260, at = (g, a, b) => a * (b / a) ** (g / (G - 1));
  const cost = [], from = [];
  for (let k = 0; k < n; k++) {
    const t = k * hop, a = lo(t), b = hi(t), sp = spectrum(x, t * rate, Math.round(win * rate), size), bin = size / rate, wh = new Float64Array(sp.length);
    // Flatten the envelope so loud low harmonics do not decide alone.
    const pre = new Float64Array(sp.length + 1); for (let i = 0; i < sp.length; i++) pre[i + 1] = pre[i] + sp[i];
    for (let i = 0; i < sp.length; i++) { const w = Math.round(45 * bin), p = Math.max(0, i - w), q = Math.min(sp.length, i + w); wh[i] = Math.min(4, sp[i] / ((pre[q] - pre[p]) / (q - p) + 1e-9)); }
    const v = (f) => { const i = f * bin, j = i | 0; return j + 1 < wh.length ? wh[j] + (wh[j + 1] - wh[j]) * (i - j) : 0; };
    const c = new Float64Array(G), f0 = new Int16Array(G);
    for (let g = 0; g < G; g++) {
      const f = at(g, a, b); let s = 0, m = 0;
      for (let h = 1; h <= harmonics && h * f < top; h++) { s += v(h * f) - 0.5 * (v((h - 0.5) * f) + v((h + 0.5) * f)); m++; }
      let best = -1e9, bi = g;
      if (k) { const pa = lo(t - hop), pb = hi(t - hop); const g0 = (Math.log(f / pa) / Math.log(pb / pa)) * (G - 1);
        for (let d = -8; d <= 8; d++) { const p = Math.round(g0) + d; if (p < 0 || p >= G) continue; const r = Math.log(at(p, pa, pb) / f) / hop, q = cost[k - 1][p] - 0.35 * (r / slope) ** 2; if (q > best) { best = q; bi = p; } } }
      c[g] = (k ? best : 0) + s / Math.max(1, m); f0[g] = bi;
    }
    cost.push(c); from.push(f0);
  }
  let g = cost[n - 1].indexOf(Math.max(...cost[n - 1])); const out = [];
  for (let k = n - 1; k >= 0; k--) { out.unshift([k * hop, at(g, lo(k * hop), hi(k * hop))]); g = from[k][g]; }
  return out;
}
