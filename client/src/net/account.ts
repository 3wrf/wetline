import type { FeedbackKind, Look, Me, Notice, PublicPage, Reward, Showcase, SoloRace } from '@shared/career/career.ts';

export interface Paid extends Reward { before: number; me: Me }
const BEAT_MS = 30_000;

/** The signed-in driver, or a guest. Talks to the server about everything outside the race itself. */
export class Account {
  me: Me | null = null;
  /** The server has answered at least once. */
  known = false;
  onChange: () => void = () => {};
  onNotices: (n: Notice[]) => void = () => {};
  where: () => string = () => 'Menu';
  private readonly guest: string;
  private readonly got = new Set<string>();
  private timer = 0;

  constructor() {
    let id = '';
    try { id = localStorage.getItem('wetline.guest') ?? ''; } catch { /* private browsing */ }
    if (!/^[\w-]{8,40}$/.test(id)) { id = `g${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(36)).join('')}`.slice(0, 24); try { localStorage.setItem('wetline.guest', id); } catch { /* same */ } }
    this.guest = id;
  }

  /** Learn who is signed in, then keep in touch. */
  async start() {
    addEventListener('pagehide', () => navigator.sendBeacon('/api/bye', new Blob([JSON.stringify({ guest: this.guest })], { type: 'application/json' })));
    addEventListener('pageshow', (e) => { if (e.persisted) void this.beat(); });
    try { const r = await fetch('/api/me'); if (r.ok) { this.known = true; this.set(((await r.json()) as { me: Me | null }).me); } } catch { /* playing without the server still works */ }
    this.timer = window.setInterval(() => void this.beat(), BEAT_MS);
    void this.beat();
  }
  /** Read on this page already, though an answer sent before then may still name them. */
  private readonly read = new Set<string>();
  private async beat() {
    clearInterval(this.timer); this.timer = window.setInterval(() => void this.beat(), BEAT_MS);
    const got = [...this.got], as = this.me?.id;
    try {
      const r = await this.post<{ me: Me | null; notices: Notice[]; ready: boolean }>('beat', { where: this.where(), active: !document.hidden, got });
      for (const g of got) this.got.delete(g);
      // An answer from before signing in or out says nothing about now, nor does one from a server still waking up.
      if (as !== this.me?.id || !r.ready) return;
      this.known = true;
      if (JSON.stringify(r.me) !== JSON.stringify(this.me)) this.set(r.me);
      const fresh = r.notices.filter((n) => !this.read.has(n.id));
      if (fresh.length) this.onNotices(fresh);
    } catch { /* tried again at the next beat */ }
  }
  /** The player has read these. */
  seen(ids: string[]) { for (const i of ids) { this.got.add(i); this.read.add(i); } void this.beat(); }

  private async post<T>(what: string, body: object = {}): Promise<T> {
    let r: Response;
    try { r = await fetch(`/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, guest: this.guest }) }); } catch { throw new Error('The server is not answering. Check your connection and try again.'); }
    const j = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(j.error ?? 'The server is not answering. Try again in a moment.');
    return j;
  }
  set(me: Me | null) { this.me = me; this.onChange(); }

  async enter(how: 'login' | 'signup', name: string, password: string) { this.set((await this.post<{ me: Me }>(how, { name, password })).me); void this.beat(); }
  async leave() { await this.post('logout'); this.set(null); }
  async dress(b: { look?: Look; showcase?: (Showcase | null)[]; picture?: string | null; garage?: Me['garage'] }) { const as = this.me?.id, { me } = await this.post<{ me: Me }>('dress', b); if (this.me?.id === as) this.set(me); }
  password(old: string, next: string) { return this.post('password', { old, next }); }
  feedback(kind: FeedbackKind, text: string, where: string) { return this.post('feedback', { kind, text, where }); }
  async page(id: string): Promise<PublicPage> {
    const r = await fetch(`/api/player/${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error('That profile could not be opened.');
    return (await r.json()) as PublicPage;
  }
  async raceStart(c: SoloRace) { return (await this.post<{ ticket: string }>('race/start', { track: c.track, laps: c.laps, bots: c.bots, botSkill: c.botSkill })).ticket; }
  raceFinish(ticket: string, place: number, timeMs: number) { return this.post<Paid>('race/finish', { ticket, place, timeMs }); }
}
