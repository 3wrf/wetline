import { clamp, damp, lerp } from '@shared/math.ts';
import type { CarSpec } from '@shared/vehicle/cars.ts';
import { getCar } from '@shared/vehicle/cars.ts';
import { Ambience, type Scene } from './ambience.ts';
import type { Sweep } from './engineCore.ts';
import workletUrl from './engineWorklet.ts?worker&url';
import { VOICES, type Voice } from './voices.ts';

export interface EngineInput { rpm: number; throttle: number; shifting: boolean; /** 0 to 1: how far the boost has come alight. */ boost: number }
export interface RivalSound { id: number; car: string; x: number; z: number; vx: number; vz: number; speed: number; braking: boolean; slip: number }
export interface SoundFrame extends EngineInput {
  active: boolean; speed: number; slip: number; braking: boolean; offRoad: boolean; wet: number; rain: number;
  ear: { x: number; z: number; rightX: number; rightZ: number; vx: number; vz: number };
  rivals: RivalSound[];
  /** Nature round the car. */
  scene: Scene;
}
type Meta = Record<string, { rate: number; marks: number[] }>;
const BASE = `${import.meta.env.BASE_URL}audio/`;
const SHOTS = ['crash1', 'crash2', 'crash3', 'pop1', 'pop2', 'pop3', 'pop4', 'pop5'] as const;

/** One car's engine: recorded sweeps through the car's own exhaust and body. */
class EngineVoice {
  readonly out: GainNode;
  readonly voice: Voice;
  private node: AudioWorkletNode | null = null;
  private readonly tone: BiquadFilterNode;
  private readonly pre: GainNode;
  private readonly whine: { osc: OscillatorNode; gain: GainNode; order: number }[] = [];
  private readonly turbo: { osc: OscillatorNode; gain: GainNode; hiss: GainNode; band: BiquadFilterNode };
  private spool = 0;
  private lastLoad = 0;
  private popAt = 0;
  private overrun = 0;

  constructor(private readonly a: Audio, private readonly c: AudioContext, readonly spec: CarSpec, dest: AudioNode) {
    const v = (this.voice = VOICES[spec.id] ?? VOICES['vanta-gt']!);
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.pre = c.createGain();
    const shape = c.createWaveShaper();
    // Slightly lopsided saturation adds the even harmonics of a loud exhaust.
    shape.curve = Float32Array.from({ length: 1025 }, (_, i) => { const x = (i - 512) / 512; return Math.tanh(x * 2.2 + 0.16) - Math.tanh(0.16); });
    shape.oversample = '2x';
    this.tone = c.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.5;
    let n: AudioNode = this.pre.connect(shape);
    for (const [f, g, q] of v.eq) { const e = c.createBiquadFilter(); e.type = 'peaking'; e.frequency.value = f; e.gain.value = g; e.Q.value = q; n = n.connect(e); }
    n.connect(this.tone).connect(this.out).connect(dest);

    const osc = c.createOscillator(), gain = c.createGain(), band = c.createBiquadFilter(), hiss = c.createGain();
    osc.type = 'sine'; gain.gain.value = 0; hiss.gain.value = 0; band.type = 'bandpass'; band.Q.value = 3;
    osc.connect(gain).connect(this.out); osc.start();
    a.noise('white').connect(band).connect(hiss).connect(this.out);
    this.turbo = { osc, gain, hiss, band };

    if (v.bank === 'electric') {
      // Motor and reduction-gear tones, each a fixed multiple of motor speed.
      for (const [order, level, type] of [[1, 0.35, 'triangle'], [4, 0.12, 'sine'], [8.02, 0.2, 'sine'], [11.7, 0.05, 'sine'], [24, 0.035, 'sine']] as const) {
        const o = c.createOscillator(), g = c.createGain();
        o.type = type; g.gain.value = level; o.connect(g).connect(this.pre); o.start();
        this.whine.push({ osc: o, gain: g, order });
      }
    } else void a.bank(v.bank).then((b) => {
      if (this.dead) return;
      this.node = new AudioWorkletNode(c, 'engine', { numberOfInputs: 0, outputChannelCount: [1] });
      this.node.port.postMessage({ on: b.on, off: b.off, firing: v.firing, model: v.model });
      this.node.connect(this.pre);
    });
    if (v.gearWhine) for (const [order, level] of [[11.3, 0.05], [18.7, 0.03]] as const) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'triangle'; g.gain.value = level * v.gearWhine; o.connect(g).connect(this.pre); o.start();
      this.whine.push({ osc: o, gain: g, order });
    }
  }
  private dead = false;

  update(s: EngineInput, level: number, doppler: number, muffle: number, dt: number) {
    const c = this.c, t = c.currentTime, v = this.voice, spec = this.spec, r = clamp((s.rpm - spec.idle) / (spec.redline - spec.idle), 0, 1.04);
    const load = s.shifting ? 0 : clamp(s.throttle, 0, 1);
    // Two turns of the crank to a cycle, so this is the pitch the real engine would have.
    const hz = (s.rpm / 120) * doppler;
    if (this.node) {
      this.node.parameters.get('hz')!.setTargetAtTime(hz, t, 0.012);
      this.node.parameters.get('load')!.setTargetAtTime(load, t, 0.03);
    }
    for (const w of this.whine) w.osc.frequency.setTargetAtTime(clamp((s.rpm / 60) * w.order * doppler, 8, 15000), t, 0.03);
    if (!v.firing) level *= clamp(s.rpm / 2500, 0, 1) * (0.35 + 0.65 * load);
    this.pre.gain.setTargetAtTime(v.drive * (0.45 + 0.55 * load) * (1 + 0.2 * s.boost), t, 0.04);
    this.tone.frequency.setTargetAtTime(Math.min(16000, (900 + 1800 * r + load * (3200 + 7000 * r)) * muffle), t, 0.05);
    this.out.gain.setTargetAtTime(level * v.level * (0.42 + 0.2 * r + 0.38 * load), t, 0.04);

    // Turbo: spools with load and revs, then dumps its pressure when the throttle shuts.
    if (v.turbo > 0) {
      const was = this.spool;
      this.spool = damp(this.spool, load * clamp(r * 1.8, 0, 1), load > 0.4 ? 2.2 : 5, dt);
      this.turbo.osc.frequency.setTargetAtTime(2200 + 6200 * this.spool, t, 0.05);
      this.turbo.gain.gain.setTargetAtTime(v.turbo * this.spool ** 2 * 0.022, t, 0.05);
      if (this.lastLoad > 0.5 && load < 0.3 && was > 0.45) {
        this.turbo.band.frequency.setValueAtTime(3400, t);
        this.turbo.band.frequency.exponentialRampToValueAtTime(1100, t + 0.35);
        const g = this.turbo.hiss.gain;
        g.cancelScheduledValues(t);
        for (let i = 0; i < 7; i++) { g.setTargetAtTime(v.turbo * was * 0.9 * (1 - i / 7), t + i * 0.045, 0.006); g.setTargetAtTime(v.turbo * was * 0.25 * (1 - i / 7), t + i * 0.045 + 0.022, 0.008); }
        g.setTargetAtTime(0, t + 0.32, 0.04);
      }
    }
    // Unburnt fuel lights in the exhaust on a shift or a lift at high revs.
    if (v.pops > 0 && this.lastLoad > 0.6 && load < 0.25 && r > 0.5) { this.overrun = s.shifting ? 0.09 : 0.55 + Math.random() * 0.5; this.popAt = 0.02; }
    if (load > 0.4) this.overrun = Math.min(this.overrun, 0.05);
    if (this.overrun > 0) {
      this.overrun -= dt;
      if ((this.popAt -= dt) <= 0) {
        this.popAt = 0.04 + Math.random() * 0.16;
        if (Math.random() < v.pops) this.a.shot(`pop${1 + Math.floor(Math.random() * 5)}` as 'pop1', level * (0.35 + Math.random() * 0.6), 0.8 + Math.random() * 0.5, this.out);
      }
    }
    this.lastLoad = load;
  }
  stop() {
    this.dead = true;
    this.out.gain.setTargetAtTime(0, this.c.currentTime, 0.04);
    setTimeout(() => {
      this.node?.port.postMessage(null);
      this.node?.disconnect(); this.turbo.osc.stop(); this.turbo.hiss.disconnect(); this.out.disconnect();
      for (const w of this.whine) w.osc.stop();
    }, 300);
  }
}

interface Rival { engine: EngineVoice; pan: StereoPannerNode; squeal: GainNode; v: number; load: number }

/** The mix. Engines, tyres and impacts are real recordings (assets-src/CREDITS.md); wind, spray and turbo are filtered noise. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private fx!: GainNode;
  private send!: GainNode;
  private room!: ConvolverNode;
  private volume = 0.6;
  private spec: CarSpec | null = null;
  private engine: EngineVoice | null = null;
  private readonly rivals = new Map<number, Rival>();
  private meta: Promise<Meta> | null = null;
  private readonly banks = new Map<string, Promise<{ on: Sweep; off: Sweep }>>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly noises = new Map<string, AudioBufferSourceNode>();
  private layers: Partial<Record<'skid' | 'burnout' | 'gravel' | 'wind' | 'buffet' | 'spray' | 'roll' | 'rain' | 'jet', { gain: GainNode; filter: BiquadFilterNode; source: AudioBufferSourceNode }>> = {};
  private urban = 0;
  private ambience: Ambience | null = null;
  private tunnelSend!: GainNode;
  private under = 0;
  private lastHit = 0;
  private demo: { t: number; engine: EngineVoice } | null = null;
  private ready: Promise<void> = new Promise(() => {});

  /** Browsers only allow audio after a click or key press. */
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const glue = c.createDynamicsCompressor();
    glue.threshold.value = -16; glue.ratio.value = 3; glue.attack.value = 0.008; glue.release.value = 0.2;
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -3; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.08;
    this.fx = c.createGain();
    this.send = c.createGain();
    this.room = c.createConvolver();
    this.fx.connect(glue);
    this.fx.connect(this.send).connect(this.room).connect(glue);
    glue.connect(this.master).connect(limit).connect(c.destination);
    this.setSpace(this.urban);
    // The tunnel: hard walls close by and a tail that rolls away down the bore.
    const bore = c.createConvolver(), n = Math.round(2.6 * c.sampleRate), ir = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) { const t = i / n; low += (Math.random() * 2 - 1 - low) * (0.5 - 0.4 * t); d[i] = i < 0.014 * c.sampleRate ? 0 : low * Math.exp(-5 * t) * (1 + 0.5 * Math.sin(i * 0.031 + ch)); }
      for (let k = 0; k < 9; k++) d[Math.floor((0.016 + 0.024 * k + Math.random() * 0.006) * c.sampleRate)]! += (k % 2 ? -1 : 1) * 0.8 * 0.78 ** k;
    }
    bore.buffer = ir;
    this.tunnelSend = c.createGain();
    this.tunnelSend.gain.value = 0;
    this.fx.connect(this.tunnelSend).connect(bore).connect(glue);
    this.ambience = new Ambience(c, glue);

    const layer = (name: keyof Audio['layers'], source: AudioBufferSourceNode, type: BiquadFilterType, f: number, q: number) => {
      const filter = c.createBiquadFilter(), gain = c.createGain();
      filter.type = type; filter.frequency.value = f; filter.Q.value = q; gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(this.fx);
      this.layers[name] = { gain, filter, source };
    };
    layer('wind', this.noise('pink'), 'bandpass', 500, 0.5);
    layer('buffet', this.noise('brown'), 'lowpass', 120, 0.7);
    layer('spray', this.noise('white'), 'bandpass', 3800, 0.5);
    layer('roll', this.noise('brown'), 'bandpass', 190, 0.8);
    layer('jet', this.noise('brown'), 'bandpass', 160, 0.6);
    layer('rain', this.noise('pink'), 'highpass', 1800, 0.3);
    this.ready = c.audioWorklet.addModule(workletUrl);
    this.ready.catch((e) => console.error('Engine sound unavailable', e));
    for (const n of ['skid', 'burnout', 'gravel'] as const) void this.load(n).then((b) => {
      const s = c.createBufferSource();
      s.buffer = b; s.loop = true; s.start();
      layer(n, s, 'lowpass', 9000, 0.4);
    });
    for (const n of SHOTS) void this.load(n);
    if (this.spec) this.setCar(this.spec);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** 1 inside the road tunnel, where every sound comes back off the walls. */
  setTunnel(k: number) {
    if (Math.abs(k - this.under) < 0.01 && k !== 0 && k !== 1) return;
    if (k === this.under) return;
    this.under = k;
    if (this.ctx) this.tunnelSend.gain.setTargetAtTime(k * 0.5, this.ctx.currentTime, 0.08);
  }

  /** Echo: tight slap off city walls, or a faint open-air tail. */
  setSpace(urban: number) {
    this.urban = urban;
    const c = this.ctx;
    if (!c) return;
    const len = lerp(0.7, 1.5, urban), b = c.createBuffer(2, Math.round(len * c.sampleRate), c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / c.sampleRate;
        low += (Math.random() * 2 - 1 - low) * lerp(0.6, 0.12, t / len); // air and brick swallow treble first
        d[i] = t < 0.012 ? 0 : low * Math.exp((-6 * t) / len);
      }
      for (let k = 0; k < 6; k++) d[Math.floor((0.018 + 0.021 * k + Math.random() * 0.012) * c.sampleRate)]! += (Math.random() < 0.5 ? -1 : 1) * 0.55 * 0.7 ** k;
    }
    this.room.buffer = b;
    this.send.gain.setTargetAtTime(lerp(0.09, 0.3, urban), c.currentTime, 0.1);
  }

  /** Shared looping noise source. */
  noise(kind: 'white' | 'pink' | 'brown') {
    let n = this.noises.get(kind);
    if (n) return n;
    const c = this.ctx!, b = c.createBuffer(2, c.sampleRate * 5, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch), p = [0, 0, 0];
      let m = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        p[0] = 0.99765 * p[0]! + w * 0.099; p[1] = 0.963 * p[1]! + w * 0.2965; p[2] = 0.57 * p[2]! + w * 1.0527;
        m = 0.985 * m + w * 0.17;
        d[i] = kind === 'white' ? w * 0.5 : kind === 'pink' ? (p[0]! + p[1]! + p[2]! + w * 0.18) * 0.22 : m;
      }
      // Fade across the loop point, which would otherwise tick.
      const f = 2000;
      for (let i = 0; i < f; i++) { const u = i / f; d[d.length - f + i] = d[d.length - f + i]! * (1 - u) + d[i]! * u; }
    }
    n = c.createBufferSource();
    n.buffer = b; n.loop = true; n.loopStart = 2000 / c.sampleRate; n.start();
    this.noises.set(kind, n);
    return n;
  }

  private async load(name: string) {
    const c = this.ctx!, r = await fetch(`${BASE}${name}.flac`);
    if (!r.ok) throw new Error(`Missing sound ${name}`);
    const b = await c.decodeAudioData(await r.arrayBuffer());
    this.buffers.set(name, b);
    return b;
  }
  bank(name: string) {
    let p = this.banks.get(name);
    if (!p) this.banks.set(name, (p = (async () => {
      this.meta ??= fetch(`${BASE}banks.json`, { cache: 'no-cache' }).then((r) => r.json() as Promise<Meta>);
      const m = await this.meta;
      const sweep = async (n: string): Promise<Sweep> => {
        const b = await this.load(n), k = b.sampleRate / m[n]!.rate;
        return { data: b.getChannelData(0), marks: Float32Array.from(m[n]!.marks, (x) => x * k) };
      };
      const has = (k: string) => (m[`${name}_${k}`] ? sweep(`${name}_${k}`) : null);
      const up = await has('on'), down = await has('off'), on = (up ?? down)!, off = (down ?? up)!;
      await this.ready;
      return { on, off };
    })()));
    return p;
  }

  setCar(spec: CarSpec) {
    this.spec = spec;
    this.demo?.engine.stop();
    this.demo = null;
    if (!this.ctx) return;
    this.engine?.stop();
    this.engine = new EngineVoice(this, this.ctx, spec, this.fx);
  }
  /** A short rev for the garage, so cars can be compared by ear. */
  preview(spec: CarSpec) {
    if (!this.ctx) return;
    this.demo?.engine.stop();
    this.demo = { t: -0.12, engine: new EngineVoice(this, this.ctx, spec, this.fx) };
  }

  update(s: SoundFrame, dt: number) {
    const c = this.ctx;
    if (!c || dt <= 0) { if (c) this.quiet(); return; }
    const t = c.currentTime, on = s.active ? 1 : 0, L = this.layers;
    this.ambience?.update(s.scene, s.speed, this.under, dt);
    const set = (k: keyof Audio['layers'], gain: number, freq?: number, rate?: number) => {
      const l = L[k];
      if (!l) return;
      l.gain.gain.setTargetAtTime(gain, t, 0.05);
      if (freq) l.filter.frequency.setTargetAtTime(freq, t, 0.08);
      if (rate) l.source.playbackRate.setTargetAtTime(rate, t, 0.08);
    };
    this.engine?.update(s, on * 0.62, 1, 1, dt);
    const v = s.speed, k = clamp(v / 75, 0, 1), slip = clamp(s.slip, 0, 1) * clamp(v / 7, 0, 1), dry = 1 - 0.6 * s.wet;
    // Squeal builds from a chirp to a howl; on standing water it is mostly spray.
    set('skid', on * (s.offRoad ? 0 : slip ** 1.3 * 0.42 * dry), 2500 + 6000 * slip, 0.84 + 0.2 * slip + 0.12 * k);
    set('burnout', on * (s.offRoad ? 0 : clamp(slip * 1.8 - 0.8, 0, 1) * 0.3 * dry), 7000, 0.8 + 0.25 * k);
    set('gravel', on * (s.offRoad ? clamp(v / 14, 0, 1) * 0.6 : 0), 2500 + v * 90, 0.75 + 0.6 * k);
    const gust = 0.85 + 0.15 * Math.sin(t * 1.7) * Math.sin(t * 0.63 + 1);
    set('wind', on * k ** 2 * 0.5 * gust, 350 + v * 17);
    set('buffet', on * k ** 2.2 * 0.5 * gust, 70 + v * 1.6);
    set('roll', on * clamp(v / 50, 0, 1) * 0.3, 120 + v * 5);
    set('jet', on * s.boost ** 1.4 * 0.55 * gust, 150 + 260 * s.boost);
    set('spray', on * s.wet * clamp(v / 40, 0, 1) * (0.09 + 0.16 * slip), 2600 + v * 45);
    set('rain', s.rain * (on ? 0.05 : 0.09), 1800);

    if (this.demo) {
      const d = this.demo, spec = d.engine.spec;
      d.t += dt;
      const blip = (a: number, b: number) => (d.t > a && d.t < b ? 1 : 0), th = Math.max(blip(0.25, 0.55), blip(1.0, 1.75));
      this.demoRpm = damp(d.t < 0 ? spec.idle : this.demoRpm, th ? spec.redline * 0.97 : spec.idle, th ? 3.4 : 2.4, dt);
      d.engine.update({ rpm: this.demoRpm, throttle: th, shifting: false, boost: 0 }, clamp(1 - (d.t - 2.4) / 1.1, 0, 1) * 0.5, 1, 1, dt);
      if (d.t > 3.8) { d.engine.stop(); this.demo = null; }
    }
    this.updateRivals(s, dt);
  }
  private demoRpm = 0;

  private updateRivals(s: SoundFrame, dt: number) {
    const e = s.ear, c = this.ctx!, t = c.currentTime;
    const near = s.rivals.map((r) => ({ r, d: Math.hypot(r.x - e.x, r.z - e.z) })).filter((q) => q.d < 140).sort((a, b) => a.d - b.d).slice(0, 4);
    for (const [id, v] of this.rivals) if (!near.some((q) => q.r.id === id)) { v.engine.stop(); setTimeout(() => v.pan.disconnect(), 400); this.rivals.delete(id); }
    for (const { r, d } of near) {
      let v = this.rivals.get(r.id);
      if (!v) {
        const pan = c.createStereoPanner(), squeal = c.createGain();
        pan.connect(this.fx); squeal.gain.value = 0; squeal.connect(pan);
        L: { const sk = this.layers.skid; if (!sk) break L; sk.source.connect(squeal); }
        v = { engine: new EngineVoice(this, c, getCar(r.car), pan), pan, squeal, v: r.speed, load: 0.5 };
        this.rivals.set(r.id, v);
      }
      const spec = v.engine.spec, dx = (r.x - e.x) / Math.max(d, 0.5), dz = (r.z - e.z) / Math.max(d, 0.5);
      // Speed of approach along the line of sight bends the pitch.
      const away = (r.vx - e.vx) * dx + (r.vz - e.vz) * dz, doppler = clamp(343 / (343 + away), 0.75, 1.35);
      const acc = (r.speed - v.v) / dt;
      v.v = r.speed;
      v.load = damp(v.load, r.braking || acc < -1.5 ? 0 : 1, 9, dt);
      const gear = this.gearing(spec, r.speed);
      const level = 0.55 / (1 + (d / 9) ** 1.5);
      v.engine.update({ rpm: gear, throttle: v.load, shifting: false, boost: 0 }, level, doppler, 1 / (1 + d / 60), dt);
      v.pan.pan.setTargetAtTime(clamp((dx * e.rightX + dz * e.rightZ) * clamp(d / 5, 0, 1) * 0.85, -1, 1), t, 0.05);
      v.squeal.gain.setTargetAtTime(r.slip ** 1.4 * level * (1 - 0.6 * s.wet) * 0.8, t, 0.06);
    }
  }
  /** Rivals only send speed, so work out the revs their gearbox would hold. */
  private gearing(spec: CarSpec, speed: number) {
    const vMax = Math.cbrt((spec.power * 1.42) / spec.drag) * 1.02, top = spec.gears.at(-1)!;
    for (const g of spec.gears) { const rpm = (speed / vMax) * (g / top) * spec.redline; if (rpm < spec.redline * 0.95) return Math.max(spec.idle, rpm); }
    return spec.redline;
  }

  private quiet() {
    const t = this.ctx!.currentTime;
    this.ambience?.silence();
    for (const l of Object.values(this.layers)) l.gain.gain.setTargetAtTime(0, t, 0.05);
    this.engine?.out.gain.setTargetAtTime(0, t, 0.05);
    for (const r of this.rivals.values()) { r.engine.out.gain.setTargetAtTime(0, t, 0.05); r.squeal.gain.setTargetAtTime(0, t, 0.05); }
  }

  shot(name: (typeof SHOTS)[number], level: number, rate: number, dest?: AudioNode) {
    const c = this.ctx, b = this.buffers.get(name);
    if (!c || !b || level < 0.01) return;
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = b; s.playbackRate.value = rate; g.gain.value = level;
    s.connect(g).connect(dest ?? this.fx);
    s.start();
  }
  hit(strength: number) {
    const now = performance.now();
    if (now - this.lastHit < 110) return; // physics can report one contact many times
    this.lastHit = now;
    const p = clamp(strength / 16, 0.06, 1), r = 0.85 + Math.random() * 0.3;
    this.shot('crash3', p * 0.7, r * (1.15 - p * 0.3));
    if (p > 0.2) this.shot('crash2', p * 0.7, r * 0.8);
    if (p > 0.45) this.shot('crash1', p, r);
  }
  /** A soft, short tap under menu presses. */
  tap(up = false) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.frequency.setValueAtTime(up ? 520 : 380, t);
    o.frequency.exponentialRampToValueAtTime(up ? 340 : 190, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(this.master);
    o.start(); o.stop(t + 0.08);
  }
  /** Start lights and lap chimes. */
  beep(freq: number, length: number, level = 0.25) {
    const c = this.ctx;
    if (!c) return;
    for (const [m, a] of [[1, 1], [2, 0.22], [3.01, 0.08]] as const) {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
      o.frequency.value = freq * m;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level * a, t + 0.006);
      g.gain.setValueAtTime(level * a, t + length * 0.7);
      g.gain.linearRampToValueAtTime(0, t + length);
      o.connect(g).connect(this.fx);
      o.start(); o.stop(t + length + 0.02);
    }
  }
}
