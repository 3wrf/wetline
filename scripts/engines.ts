/**
 * Renders every car's engine offline and measures it: level, sharpest click, the strongest order,
 * and how far apart in tone any two cars are. With a folder argument it also writes a WAV of a rev sweep per car.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { EngineCore } from '../client/src/audio/engineCore.ts';
import { VOICES } from '../client/src/audio/voices.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
// @ts-expect-error a plain JavaScript helper, shared with buildAudio.mjs
import { decode, fft } from './pitch.mjs';

const RATE = 32000, dir = 'client/public/audio/', meta = JSON.parse(readFileSync(`${dir}banks.json`, 'utf8')), out = process.argv[2];
const sweep = (n: string) => (meta[n] ? { data: decode(`${dir}${n}.flac`, RATE), marks: Float32Array.from(meta[n].marks) } : null);
const print: Record<string, number[]> = {}, rows: Record<string, unknown> = {};
for (const car of CARS) {
  const v = VOICES[car.id]!;
  if (!v.firing) continue;
  const up = sweep(`${v.bank}_on`), down = sweep(`${v.bank}_off`);
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const make = () => new EngineCore((up ?? down)!, (down ?? up)!, RATE, rand, v.firing, v.model);
  const row: Record<string, string> = {}, tone: number[] = [];
  for (const [name, rpm] of [['idle', car.idle], ['mid', car.redline * 0.55], ['top', car.redline * 0.97]] as const) {
    const hz = rpm / 120, core = make(), x = new Float32Array(RATE * 3);
    for (let i = 0; i < x.length; i += 128) core.render(x.subarray(i, i + 128), hz, name === 'idle' ? 0 : 1);
    const y = x.subarray(RATE), n = 32768, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = y[i]! * (0.5 - 0.5 * Math.cos((6.283 * i) / n));
    fft(re, im);
    const mag = Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i]!, im[i]!));
    let best = 0, order = 0;
    for (let o = 1; o <= 24; o++) { const c = Math.round((o * hz * n) / RATE); let m = 0; for (let i = c - 3; i <= c + 3; i++) m = Math.max(m, mag[i] ?? 0); if (m > best) { best = m; order = o; } }
    let rms = 0, jump = 0;
    for (let i = 1; i < y.length; i++) { rms += y[i]! ** 2; jump = Math.max(jump, Math.abs(y[i]! - y[i - 1]!)); }
    rms = Math.sqrt(rms / y.length);
    row[name] = `rms ${rms.toFixed(2)} step ${(jump / rms).toFixed(1)} order ${order / 2}`;
    // Third-octave shape, with the exhaust and body resonances on top.
    const bands: number[] = [];
    for (let f = 40; f < 9000; f *= 1.26) { let e = 1e-9; for (let i = Math.floor((f * n) / RATE); i < (f * 1.26 * n) / RATE; i++) e += mag[i]! ** 2; bands.push(10 * Math.log10(e) + v.eq.reduce((a, [c, g, q]) => a + g / (1 + (q * (f / c - c / f)) ** 2), 0)); }
    const mean = bands.reduce((a, b) => a + b) / bands.length;
    tone.push(...bands.map((b) => b - mean));
  }
  print[car.name] = tone;
  rows[car.name] = row;
  if (out) {
    const core = make(), x = new Float32Array(RATE * 7);
    for (let i = 0; i < x.length; i += 128) { const t = i / RATE, up = t < 1 ? 0 : t < 4.5 ? (t - 1) / 3.5 : Math.max(0, 1 - (t - 4.5) / 2); core.render(x.subarray(i, i + 128), (car.idle + (car.redline - car.idle) * up) / 120, t > 1 && t < 4.5 ? 1 : 0); }
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', `${out}/${car.id}.wav`], { input: Buffer.from(x.buffer) });
  }
}
console.table(rows);
const names = Object.keys(print);
console.table(Object.fromEntries(names.map((a) => [a, Object.fromEntries(names.map((b) => [b.split(' ')[0], a === b ? '' : Math.sqrt(print[a]!.reduce((s, x, i) => s + (x - print[b]![i]!) ** 2, 0) / print[a]!.length).toFixed(1)]))])));
