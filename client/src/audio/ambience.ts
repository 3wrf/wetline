import { clamp } from '@shared/math.ts';

const LOOPS = ['snowwind', 'wind', 'birds', 'crickets', 'water'] as const;
type Loop = (typeof LOOPS)[number];
/** What can be heard, 0 to 1 each, and how often something calls out. */
export interface Scene extends Partial<Record<Loop, number>> { /** Wolves, owls and worse. */ haunted?: boolean; /** Owls at night. */ owls?: boolean; /** Ravens by day. */ ravens?: boolean }
const BASE = `${import.meta.env.BASE_URL}ambience/`;

/** Nature around the road: steady beds of wind, birds and water, and single calls from somewhere out there. */
export class Ambience {
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly beds = new Map<Loop, GainNode>();
  private readonly out: GainNode;
  /** Distance is mostly echo: calls go through a long, dark reverb. */
  private readonly far: ConvolverNode;
  private wait = 5;
  private twig = 20;

  constructor(private readonly c: AudioContext, dest: AudioNode) {
    this.out = c.createGain();
    this.far = c.createConvolver();
    const n = Math.round(c.sampleRate * 3.6), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let low = 0; for (let i = 0; i < n; i++) { const t = i / n; low += (Math.random() * 2 - 1 - low) * (0.32 - 0.26 * t); d[i] = i < c.sampleRate * 0.05 ? 0 : low * Math.exp(-5.2 * t); } }
    this.far.buffer = b;
    this.out.connect(dest);
    this.far.connect(this.out);
  }

  private load(name: string) {
    let p = this.buffers.get(name);
    if (!p) this.buffers.set(name, (p = fetch(`${BASE}${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(name)))).then((a) => this.c.decodeAudioData(a)).catch(() => null)));
    return p;
  }

  private bed(name: Loop) {
    let g = this.beds.get(name);
    if (g) return g;
    g = this.c.createGain(); g.gain.value = 0; g.connect(this.out);
    this.beds.set(name, g);
    void this.load(name).then((b) => {
      if (!b) return;
      const s = this.c.createBufferSource();
      s.buffer = b; s.loop = true; s.loopStart = 0.25; s.loopEnd = 0.25 + Math.round(b.duration - 1);
      s.start(0, 0.25 + Math.random() * (b.duration - 1.5)); s.connect(g!);
    });
    return g;
  }

  private async call(names: readonly string[], level: number, far: number, rate = 0.94 + Math.random() * 0.12) {
    const b = await this.load(names[Math.floor(Math.random() * names.length)]!);
    if (!b) return;
    const c = this.c, s = c.createBufferSource(), g = c.createGain(), pan = c.createStereoPanner(), dark = c.createBiquadFilter(), wet = c.createGain();
    s.buffer = b; s.playbackRate.value = rate; pan.pan.value = Math.random() * 1.7 - 0.85;
    dark.type = 'lowpass'; dark.frequency.value = 5200 - far * 3900; g.gain.value = level * (1 - far * 0.72); wet.gain.value = level * (0.25 + far * 1.5);
    s.connect(dark).connect(pan); pan.connect(g).connect(this.out); pan.connect(wet).connect(this.far);
    s.start();
  }

  /** `speed` hides the quiet beds under the road noise, as it does in a real car. `shut` is 1 inside the tunnel. */
  update(s: Scene, speed: number, shut: number, dt: number) {
    const t = this.c.currentTime, open = 1 - shut, hush = 1 - 0.55 * clamp(speed / 45, 0, 1);
    for (const k of LOOPS) { const v = (s[k] ?? 0) * open * hush; if (v > 0 || this.beds.has(k)) this.bed(k).gain.setTargetAtTime(v, t, 0.6); }
    if (dt <= 0) return;
    if (s.haunted) {
      if ((this.wait -= dt) <= 0) {
        this.wait = 13 + Math.random() * 20;
        const r = Math.random();
        if (r < 0.5) {
          void this.call(['howl1', 'howl2', 'howl3', 'howl4', 'howl5'], 0.36, 0.35 + Math.random() * 0.6);
          // Sometimes another answers from further off.
          if (Math.random() < 0.6) setTimeout(() => void this.call(['howl2', 'howl3', 'howl4', 'howl5'], 0.32, 0.95), 3500 + Math.random() * 3000);
        } else if (r < 0.62) void this.call(['pack'], 0.28, 0.85, 1);
        else if (r < 0.88) void this.call(['owl1', 'owl2', 'owl3'], 0.32, 0.4);
        else void this.call(['raven1', 'raven2'], 0.4, 0.55, 0.85);
      }
      if ((this.twig -= dt) <= 0) { this.twig = 14 + Math.random() * 26; void this.call(['twig1', 'twig2'], 0.55, 0.1, 0.75 + Math.random() * 0.3); }
    } else if ((s.owls || s.ravens) && (this.wait -= dt) <= 0) { this.wait = 25 + Math.random() * 35; void this.call(s.owls ? ['owl1', 'owl2', 'owl3'] : ['raven1', 'raven2'], 0.28, 0.6); }
  }
  silence() { for (const g of this.beds.values()) g.gain.setTargetAtTime(0, this.c.currentTime, 0.2); }
}
