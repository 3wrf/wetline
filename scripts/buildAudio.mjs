/**
 * Turns the CC0 recordings in assets-src/ into game audio.
 * Engine banks: a sweep through the rev range, levelled, with a mark at the start of every
 * engine cycle so the client can play it back locked to any RPM.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decode, track } from './pitch.mjs';

const src = (id) => fileURLToPath(new URL(`../assets-src/sounds/${id}.mp3`, import.meta.url));
const out = fileURLToPath(new URL('../client/public/audio/', import.meta.url));
mkdirSync(out, { recursive: true });
const RATE = 32000, LOW = 4000;
const save = (name, x) => {
  const b = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32000), i * 2);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-compression_level', '12', `${out}${name}.flac`], { input: b });
};
const highpass = (x, hz) => { const k = Math.exp((-2 * Math.PI * hz) / RATE); for (let pass = 0; pass < 2; pass++) { let p = 0, y = 0; for (let i = 0; i < x.length; i++) { const v = x[i]; y = k * (y + v - p); p = v; x[i] = y; } } return x; };
/** Even out loudness over about a third of a second; the game sets level itself. */
const level = (x, target = 0.2, win = 0.35) => {
  const w = Math.round(win * RATE), pre = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) pre[i + 1] = pre[i] + x[i] * x[i];
  return x.map((v, i) => { const a = Math.max(0, i - w), b = Math.min(x.length, i + w); const g = target / (Math.sqrt((pre[b] - pre[a]) / (b - a)) + 1e-4); return Math.tanh(v * g * 0.9) / 0.9; });
};
const line = (pts, k) => (t) => { let i = 0; while (i < pts.length - 2 && t > pts[i + 1][0]) i++; const [a, x] = pts[i], [b, y] = pts[i + 1]; return k * (x + (y - x) * Math.min(1, Math.max(0, (t - a) / (b - a)))); };

/** source, from, to, rough cycle frequency over time, most the pitch may bend per second (log). */
const BANKS = {
  fa20_on: [183654, 5, 23.2, [[0, 18], [3, 25.6], [11, 44.8], [17.5, 60.8], [18, 61.5]], 0.4],
  fa20_off: [183654, 24.2, 30, [[0, 59], [0.4, 54], [2.8, 37], [5.8, 21]], 1.2],
  i6_on: [496171, 12, 25.3, [[0, 27], [6, 29.9], [8, 33.5], [10, 41.8], [12, 60], [13.3, 68]], 0.5],
  i6_off: [496171, 25.4, 27.7, [[0, 69], [1.6, 41], [2.3, 32]], 1.4],
  v8_on: [213665, 2, 13.6, [[0, 31], [1.5, 35.9], [4, 41.3], [8, 50.6], [11.6, 58]], 0.4],
  v8_off: [213665, 13.8, 16.8, [[0, 54], [3, 31]], 1.2],
  flat6_on: [113214, 24.9, 28.3, [[0, 16.5], [1, 20.5], [2, 27], [3.2, 33.5]], 0.7],
  flat6_off: [113214, 28.3, 29.9, [[0, 34], [0.8, 26], [1.5, 17.5]], 1.4],
  i4_on: [669623, 4.4, 9.3, [[0, 25], [2.4, 39], [4.8, 56]], 0.6],
  v12_off: [484191, 0.55, 3.38, [[0, 95], [0.45, 78.5], [0.95, 64], [1.45, 52], [2.25, 38.2], [2.85, 32]], 1.5],
};
const meta = {};
for (const [name, [id, a, b, guess, slope]] of Object.entries(BANKS)) {
  const low = decode(src(id), LOW, a, b - a), f = track(low, LOW, { lo: line(guess, 0.86), hi: line(guess, 1.16), slope });
  const freq = (t) => { const i = Math.min(f.length - 1.001, Math.max(0, t / 0.02)), k = i | 0; return f[k][1] + ((f[k + 1]?.[1] ?? f[k][1]) - f[k][1]) * (i - k); };
  // Step cycle by cycle, nudging each step to where the waveform best repeats.
  const marks = [0.03];
  for (;;) {
    const t0 = marks.at(-1), T = 1 / freq(t0 + 0.5 / freq(t0)), n = Math.round(T * 1.6 * LOW), i0 = Math.round(t0 * LOW);
    if (t0 + T * 2.8 > low.length / LOW) break;
    let best = -1e9, bt = T;
    for (let d = -0.05; d <= 0.05; d += 0.004) {
      const p = (t0 + T * (1 + d)) * LOW, k = p | 0, u = p - k; let s = 0, e = 1e-9, g = 1e-9;
      for (let i = 0; i < n; i++) { const x = low[i0 + i], y = low[k + i] * (1 - u) + low[k + i + 1] * u; s += x * y; e += x * x; g += y * y; }
      s = s / Math.sqrt(e * g) - (d / 0.05) ** 2 * 0.12;
      if (s > best) { best = s; bt = T * (1 + d); }
    }
    marks.push(t0 + bt);
  }
  const x = level(highpass(decode(src(id), RATE, a, b - a), 35));
  save(name, x);
  const hz = marks.slice(1).map((m, i) => 1 / (m - marks[i]));
  meta[name] = { rate: RATE, marks: marks.map((m) => Math.round(m * RATE * 10) / 10) };
  console.log(name, `${x.length / RATE | 0}s`, marks.length, 'cycles', `${Math.min(...hz).toFixed(1)}-${Math.max(...hz).toFixed(1)} Hz`);
}
writeFileSync(`${out}banks.json`, JSON.stringify(meta));

/** Seamless loop: fade the tail into the lead-in that precedes the loop start. */
const loop = (name, id, a, b, hp = 120) => {
  const x = level(highpass(decode(src(id), RATE, a, b - a), hp), 0.2, 0.6), n = Math.round(0.5 * RATE), y = x.slice(n);
  for (let i = 0; i < n; i++) { const t = i / n; y[y.length - n + i] = y[y.length - n + i] * Math.cos((t * Math.PI) / 2) + x[i] * Math.sin((t * Math.PI) / 2); }
  save(name, y);
};
loop('skid', 71739, 3.2, 13.8, 400);
loop('burnout', 71740, 3.3, 5.6, 300);
loop('gravel', 251662, 3, 12);
const shot = (name, id, a, len) => { const x = highpass(decode(src(id), RATE, a, len), 30); let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); const f = Math.min(x.length, RATE * 0.08); save(name, x.map((v, i) => (v / m) * 0.9 * Math.min(1, i / 60, (x.length - i) / f))); };
shot('crash1', 237375, 0.42, 2.2); shot('crash2', 332056, 0, 0.3); shot('crash3', 151624, 0, 0.9);
// Exhaust pops: the sharpest, best separated onsets in the anti-lag recording.
{
  const x = decode(src(797835), RATE, 0.9, 9), h = RATE / 200, e = []; for (let i = 0; i + h < x.length; i += h) { let s = 0; for (let k = 0; k < h; k++) s += x[i + k] ** 2; e.push(s); }
  const on = e.map((v, i) => [v / ((e[i - 2] ?? 1) + (e[i - 3] ?? 1) + 1e-5) * Math.sqrt(v), i]).slice(3).sort((p, q) => q[0] - p[0]), pick = [];
  for (const [, i] of on) if (pick.length < 5 && pick.every((p) => Math.abs(p - i) > 40)) pick.push(i);
  pick.forEach((i, k) => shot(`pop${k + 1}`, 797835, 0.9 + (i * h) / RATE - 0.006, 0.16));
}
