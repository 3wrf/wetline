/**
 * Cuts the CC0 nature recordings in assets-src/sounds into loops and single calls.
 * A loop is stored with a little of itself repeated at both ends, so the game can loop inside the file
 * and never touches the silence an MP3 adds.
 *   node scripts/buildAmbience.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';

const RATE = 44100, out = 'client/public/ambience';
mkdirSync(out, { recursive: true });
const decode = (id, from, len) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(len), '-i', `assets-src/sounds/${id}.mp3`, '-ac', '2', '-ar', String(RATE), '-af', 'highpass=f=60', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const save = (name, x, kbps) => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', '-', '-c:a', 'libmp3lame', '-b:a', `${kbps}k`, `${out}/${name}.mp3`], { input: Buffer.from(x.buffer) }); console.log(name, (x.length / 2 / RATE).toFixed(1) + 's', (statSync(`${out}/${name}.mp3`).size / 1024) | 0, 'KB'); };
const rms = (x) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

for (const [name, id, from, len, level] of [['snowwind', 608269, 8, 26, 0.11], ['wind', 717552, 60, 24, 0.09], ['birds', 844605, 80, 32, 0.07], ['crickets', 522299, 20, 18, 0.05], ['water', 469009, 40, 14, 0.08]]) {
  const fade = 2, x = decode(id, from, len + fade), n = len * RATE, f = fade * RATE, y = new Float32Array(n * 2);
  for (let i = 0; i < n * 2; i++) y[i] = x[i];
  // The tail beyond the end is mixed over the beginning, so the end runs straight into it.
  for (let i = 0; i < f; i++) for (const c of [0, 1]) { const k = i / f; y[i * 2 + c] = x[i * 2 + c] * Math.sin((k * Math.PI) / 2) + x[(n + i) * 2 + c] * Math.cos((k * Math.PI) / 2); }
  const pad = 0.5 * RATE, z = new Float32Array((n + pad * 2) * 2), g = level / rms(y);
  for (let i = 0; i < z.length; i++) z[i] = Math.tanh(y[(i - pad * 2 + y.length) % y.length] * g * 1.2) / 1.2;
  save(name, z, 96);
}
for (const [name, id, from, len] of [
  ['howl1', 500646, 1.3, 10.4], ['howl2', 500646, 28.8, 7], ['howl3', 500646, 40.2, 7.5], ['howl4', 369589, 0, 5.8], ['howl5', 369589, 6, 5.8], ['pack', 143568, 0, 18],
  ['owl1', 701135, 0, 1.6], ['owl2', 701135, 10, 1.8], ['owl3', 668709, 3.8, 2.4], ['raven1', 723570, 0.3, 3.3], ['raven2', 723570, 9.3, 1.9], ['twig1', 460249, 17, 1], ['twig2', 824111, 11, 2.2],
]) {
  const x = decode(id, from, len), g = 0.8 / peak(x), n = x.length / 2, a = 0.03 * RATE, b = Math.min(n * 0.3, 0.7 * RATE);
  for (let i = 0; i < n; i++) for (const c of [0, 1]) x[i * 2 + c] *= g * Math.min(1, i / a, (n - i) / b);
  save(name, x, 80);
}
