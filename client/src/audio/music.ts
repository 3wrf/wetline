export interface Song { title: string; by: string; url: string }
const BASE = `${import.meta.env.BASE_URL}music/`;
/** HoliznaCC0's lofi, public domain. */
const OWN: Song[] = ([['snow-drift', 'Snow Drift'], ['fire-place', 'Fire Place'], ['winter-blues', 'Winter Blues'], ['2-hour-delay-1', '2 Hour Delay'], ['spring-at-last', 'Spring At Last'], ['april-showers', 'April Showers'], ['sense-of-purpose', 'Sense of Purpose'], ['dreams-3', 'Dreams'], ['old-age', 'Old Age'], ['deja-vu', 'Deja Vu']] as const)
  .map(([f, title]) => ({ title, by: 'Holizna', url: `${BASE}${f}.mp3` }));

/** The car radio: the songs that come with the game, or the player's own files, which never leave their computer. */
export class Music {
  private readonly el = new Audio();
  songs: Song[] = OWN;
  private at = Math.floor(Math.random() * OWN.length);
  private volume = 0.5;
  private failed = 0;
  /** Wanted by the player, even while the browser has not yet allowed sound. */
  on = false;
  onChange: () => void = () => {};

  constructor() {
    this.el.preload = 'none';
    this.el.addEventListener('ended', () => this.skip(1));
    this.el.addEventListener('playing', () => { this.failed = 0; });
    // One bad file is passed over; a whole list of them stops the radio.
    this.el.addEventListener('error', () => { if (this.on && ++this.failed < this.songs.length) this.skip(1); else if (this.on) { this.on = false; this.onChange(); } });
  }
  get now(): Song | null { return this.on ? (this.songs[this.at] ?? null) : null; }
  get mine() { return this.songs !== OWN; }

  setVolume(v: number) { this.volume = v; this.el.volume = Math.min(1, v); }
  play(i = this.at) {
    this.at = ((i % this.songs.length) + this.songs.length) % this.songs.length;
    const s = this.songs[this.at]!;
    if (this.el.dataset.url !== s.url) { this.el.dataset.url = s.url; this.el.src = s.url; }
    this.on = true;
    this.setVolume(this.volume);
    // Refused until the first click or key press; `unlock` tries again.
    this.el.play().catch(() => {});
    this.onChange();
  }
  pause() { this.on = false; this.el.pause(); this.onChange(); }
  toggle() { if (this.on) this.pause(); else this.play(); }
  skip(d: number) { this.play(this.at + d); }
  unlock() { if (this.on && this.el.paused) this.el.play().catch(() => {}); }

  /** Play the player's own files. */
  use(files: Iterable<File>) {
    const list = [...files].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|ogg|opus|flac|wav|aac)$/i.test(f.name));
    if (!list.length) return false;
    this.clear();
    this.songs = list.map((f) => ({ title: f.name.replace(/\.[^.]+$/, ''), by: '', url: URL.createObjectURL(f) }));
    this.play(0);
    return true;
  }
  /** Back to the songs that come with the game. */
  reset() { this.clear(); this.songs = OWN; this.at = 0; if (this.on) this.play(0); else this.onChange(); }
  private clear() { if (this.mine) for (const s of this.songs) URL.revokeObjectURL(s.url); }
}
