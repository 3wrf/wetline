import type { Firing } from './voices.ts';

/** One recorded sweep: samples, plus the sample position where each engine cycle begins. */
export interface Sweep { data: Float32Array; marks: Float32Array }

/** Exhaust note worked out from the firing order: a pressure pulse per cylinder, ringing in one of two pipes. */
export class Exhaust {
  private static readonly SHAPE = Float32Array.from({ length: 1024 }, (_, i) => { const x = (i / 1024) * 9; return x * Math.exp(1 - x); });
  private readonly lines: { d: Float32Array; at: number; low: number }[];
  private readonly amp: Float32Array;
  private last = 0;
  private readonly prev = [0, 0];
  private readonly slow = [0, 0];
  constructor(private readonly f: Firing, rate: number, private readonly random: () => number) {
    // An open pipe sounds at half a wave per trip, inverted at the end, so one trip is half a period.
    this.lines = f.pipe.map((hz) => ({ d: new Float32Array(Math.max(4, Math.round(rate / hz / 2))), at: 0, low: 0 }));
    this.amp = Float32Array.from(f.amp);
  }
  /** One sample at `phase` within the cycle. `rough` is 1 at idle, falling to 0 with revs. */
  next(phase: number, load: number, rough: number) {
    const f = this.f, S = Exhaust.SHAPE, k = 1024 / (9 * f.width * (1.25 - 0.45 * load));
    if (phase < this.last) for (let i = 0; i < this.amp.length; i++) this.amp[i] = f.amp[i]! * (1 + (this.random() * 2 - 1) * (0.05 + f.lope * rough));
    this.last = phase;
    let a = 0, b = 0;
    for (let i = 0; i < f.at.length; i++) {
      let d = phase - f.at[i]!;
      if (d < 0) d += 1;
      const n = (d * k) | 0;
      if (n >= 1024) continue;
      const v = S[n]! * this.amp[i]!;
      if (f.bank[i]) b += v; else a += v;
    }
    const hiss = (this.random() * 2 - 1) * f.breath * (0.25 + 0.75 * load);
    let out = 0;
    for (let p = 0; p < 2; p++) {
      const x = p ? b : a, l = this.lines[p]!;
      // Only the change in pressure is heard, and gas noise comes with it. The steady part is taken out first.
      this.slow[p]! += (x - this.slow[p]!) * 0.002;
      const push = (x - this.slow[p]!) * (1 + hiss) + hiss * x * 0.25, back = l.d[l.at]!;
      l.low += (back - l.low) * 0.42;
      const y = push - l.low * f.ring;
      l.d[l.at] = y;
      l.at = (l.at + 1) % l.d.length;
      out += y * 0.55 + (y - this.prev[p]!) * 2.2;
      this.prev[p] = y;
    }
    return out;
  }
}

interface Layer { sweep: Sweep; hz: Float32Array; a: number; b: number }

/**
 * Plays a recorded rev sweep at any engine speed. Short runs of whole engine cycles are taken
 * from the part of the recording nearest the wanted RPM and cross-faded on cycle boundaries,
 * so combustion pulses always line up. The result is the real engine, held or moved at will.
 */
export class EngineCore {
  private readonly on: Layer;
  private readonly off: Layer;
  private phase = 0;
  private from = 0;
  private hop = 0;
  private load = 0;
  private readonly exhaust: Exhaust | null;
  private gain = 1;
  private loud = 0;
  private real = 0;

  constructor(on: Sweep, off: Sweep, private readonly rate: number, private readonly random: () => number = Math.random, firing: Firing | null = null, private readonly model = 0) {
    this.exhaust = firing && model > 0 ? new Exhaust(firing, rate, random) : null;
    this.on = EngineCore.layer(on);
    this.off = EngineCore.layer(off);
  }
  private static layer(sweep: Sweep): Layer {
    const m = sweep.marks, n = m.length - 1, hz = new Float32Array(n);
    // Average over nine cycles: one misplaced mark must not attract grains.
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 4), b = Math.min(n, i + 5); hz[i] = (b - a) / (m[b]! - m[a]!); }
    return { sweep, hz, a: 0, b: 0 };
  }
  private pick(l: Layer, hz: number, hop: number, avoid: number) {
    const want = hz / this.rate, last = l.hz.length - hop * 2 - 1;
    let best = 0, err = Infinity;
    for (let i = 0; i < last; i++) { const e = Math.abs(l.hz[i]! - want); if (e < err) { err = e; best = i; } }
    // Wander among neighbouring cycles; returning to the same ones would buzz.
    let i = 0;
    for (let k = 0; k < 4; k++) { i = Math.max(0, Math.min(last, best + Math.round((this.random() - 0.5) * 18))); if (Math.abs(i - avoid) > 2) break; }
    return i;
  }
  private read(l: Layer, start: number, cycles: number) {
    const m = l.sweep.marks, d = l.sweep.data, c = Math.min(m.length - 1.001, start + cycles), i = c | 0;
    const p = m[i]! + (m[i + 1]! - m[i]!) * (c - i), k = p | 0, t = p - k;
    const x0 = d[k - 1] ?? 0, x1 = d[k] ?? 0, x2 = d[k + 1] ?? 0, x3 = d[k + 2] ?? 0;
    return x1 + 0.5 * t * (x2 - x0 + t * (2 * x0 - 5 * x1 + 4 * x2 - x3 + t * (3 * (x1 - x2) + x3 - x0)));
  }

  /** Add nothing but this engine to `out`. `hz` is engine cycles (two turns) per second; `load` 0 coasting .. 1 pulling. */
  render(out: Float32Array, hz: number, load: number) {
    const step = hz / this.rate, ease = 1 - Math.exp(-1 / (0.025 * this.rate));
    for (let s = 0; s < out.length; s++) {
      if (this.phase - this.from >= this.hop) {
        const hop = Math.max(2, Math.round(hz * 0.055)), first = this.hop === 0;
        for (const l of [this.on, this.off]) { l.a = first ? this.pick(l, hz, hop, -9) : l.b + this.hop; l.b = this.pick(l, hz, hop, l.a); }
        this.from = first ? this.phase : this.from + this.hop;
        this.hop = hop;
      }
      const c = this.phase - this.from, u = 0.5 - 0.5 * Math.cos((Math.PI * c) / this.hop);
      this.load += (load - this.load) * ease;
      let v = 0;
      if (this.load > 0.003) v += Math.sqrt(this.load) * (this.read(this.on, this.on.a, c) * (1 - u) + this.read(this.on, this.on.b, c) * u);
      if (this.load < 0.997) v += Math.sqrt(1 - this.load) * (this.read(this.off, this.off.a, c) * (1 - u) + this.read(this.off, this.off.b, c) * u);
      if (this.exhaust) {
        const rough = Math.max(0, Math.min(1, (22 - hz) / 14)), m = this.model + (0.85 - this.model) * rough, x = this.exhaust.next(this.phase % 1, this.load, rough);
        // Keep the model as loud as the recording it sits with.
        this.loud += (x * x - this.loud) * 0.0002; this.real += (v * v - this.real) * 0.0002;
        if ((s & 31) === 0) this.gain += (Math.min(6, Math.sqrt((this.real + 1e-5) / (this.loud + 1e-5))) - this.gain) * 0.02;
        v = v * Math.sqrt(1 - m) + x * this.gain * Math.sqrt(m);
      }
      out[s] = v;
      this.phase += step;
    }
    if (this.from > 4096) { this.from -= 4096; this.phase -= 4096; }
  }
}
