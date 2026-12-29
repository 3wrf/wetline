import type { Track } from '@shared/track/track.ts';
import type { LapEvent } from '@shared/race/progress.ts';
import type { HudState } from '../core/game.ts';
import { h, put, time } from './dom.ts';
import { TrackMap } from './trackMap.ts';

const SHIFT_LIGHTS = 12;

/** The race display. Everything that moves does so through CSS transforms, so the browser smooths it without layout. */
export class Hud {
  private readonly pos = h('strong'); private readonly of = h('span');
  private readonly place = h('div', { className: 'place' }, this.pos, this.of);
  private readonly lap = h('b'); private readonly now = h('b'); private readonly best = h('b');
  private readonly speed = h('strong'); private readonly gear = h('b');
  private readonly revs = h('div', { className: 'revs' }, ...Array.from({ length: SHIFT_LIGHTS }, (_, i) => h('i', { className: i > 9 ? 'top' : i > 7 ? 'high' : '' })));
  private readonly boost = h('i');
  private readonly order = h('ol'); private readonly mapBox = h('div', { className: 'map' });
  private readonly note = h('div', { className: 'note', aria: { live: 'polite' } });
  private readonly lights = h('div', { className: 'lights' }, ...Array.from({ length: 5 }, () => h('i')));
  private readonly goSign = h('div', { className: 'gosign' }, 'Go');
  private readonly corner = h('div', { className: 'corner' }, h('i'), h('i'), h('i'), h('b', null, 'Brake'));
  private readonly song = h('div', { className: 'song', aria: { live: 'polite' } }, h('b'), h('span'));
  private songUntil = 0;
  private cornerUntil = 0;
  private readonly ping = h('span', { className: 'ping' });
  private readonly names = h('div', { className: 'names' });
  private readonly tags = new Map<number, HTMLElement>();
  private readonly rows = new Map<number, HTMLElement>();
  private map: TrackMap | null = null;
  private noteUntil = 0;
  private position = 0;
  private bestLap = 0;

  constructor(private readonly root: HTMLElement) {
    root.append(
      this.names, this.place, this.order, this.mapBox, this.lights, this.goSign, this.corner, this.note,
      h('div', { className: 'times' }, h('span', null, 'Lap'), this.lap, h('span', null, 'Time'), this.now, h('span', null, 'Best'), this.best),
      h('div', { className: 'dash' }, this.revs,
        h('div', { className: 'read' }, this.gear, h('span', null, 'Gear'), this.speed, h('span', null, 'km/h')),
        h('div', { className: 'boost' }, h('span', null, 'Boost'), h('div', { className: 'bar' }, this.boost))),
      this.ping, this.song,
    );
  }

  show(track: Track | null) {
    this.root.hidden = !track;
    this.note.className = 'note';
    this.noteUntil = 0;
    this.cornerUntil = 0;
    this.position = 0;
    this.bestLap = 0;
    this.order.replaceChildren();
    this.rows.clear();
    if (!track) return;
    this.map = new TrackMap(track);
    this.mapBox.replaceChildren(this.map.el);
  }

  /** Say what the radio has just started. */
  nowPlaying(title: string, by: string) {
    put(this.song.children[0]!, title);
    put(this.song.children[1]!, by);
    this.song.classList.add('show');
    this.songUntil = performance.now() + 5500;
  }

  update(s: HudState) {
    this.root.classList.toggle('free', s.free);
    if (this.songUntil && performance.now() > this.songUntil) { this.songUntil = 0; this.song.classList.remove('show'); }
    put(this.pos, s.position ? String(s.position) : '–');
    put(this.of, `/ ${s.total}`);
    // A place won or lost gets a beat of its own.
    if (this.position && s.position && s.position !== this.position && !s.lights) this.pulse(s.position < this.position ? 'gain' : 'loss');
    this.position = s.position;
    put(this.lap, `${s.lap} / ${s.laps}`);
    put(this.now, time(s.lapMs));
    put(this.best, time(s.bestMs));
    put(this.speed, String(Math.round(s.speedKmh)));
    put(this.gear, s.gear < 0 ? 'R' : String(s.gear + 1));
    const r = Math.min(1, s.rpm / s.redline), lit = Math.round(Math.max(0, (r - 0.3) / 0.68) * SHIFT_LIGHTS);
    [...this.revs.children].forEach((el, i) => el.classList.toggle('on', i < lit));
    this.revs.classList.toggle('hot', r > 0.955);
    this.boost.style.transform = `scaleX(${s.boost.toFixed(3)})`;
    this.boost.classList.toggle('on', s.boosting);
    [...this.lights.children].forEach((el, i) => el.classList.toggle('on', i < s.lights));
    this.lights.classList.toggle('show', s.countdown > 0 && s.countdown <= 5);
    this.goSign.classList.toggle('show', s.go);
    // Long enough to be read, even if the speed is right again at once.
    if (s.corner) this.cornerUntil = performance.now() + 450;
    this.corner.classList.toggle('show', performance.now() < this.cornerUntil && !s.free);
    if (s.corner) this.corner.classList.toggle('left', s.corner > 0);
    put(this.ping, s.rtt ? `${Math.round(s.rtt)} ms` : '');
    this.map?.update(s.cars);
    if (!s.free) this.standings(s);
    if (s.wrongWay) this.say('Wrong way', 'bad', 300);
    if (this.noteUntil && performance.now() > this.noteUntil) { this.noteUntil = 0; this.note.classList.remove('show'); }
  }

  /** Each driver keeps a row; rows slide to their new place. */
  private standings(s: HudState) {
    for (const [id, el] of this.rows) if (!s.standings.some((x) => x.id === id)) { el.remove(); this.rows.delete(id); }
    s.standings.forEach((x, i) => {
      let li = this.rows.get(x.id);
      if (!li) { li = h('li', null, h('b'), h('span'), h('em')); this.rows.set(x.id, li); this.order.append(li); }
      li.classList.toggle('you', x.you);
      li.style.transform = `translateY(${i * 100}%)`;
      const gap = x.gapM / s.ownSpeed;
      put(li.children[0]!, String(i + 1));
      put(li.children[1]!, x.name);
      put(li.children[2]!, x.finished ? 'Finished' : x.you ? '' : `${gap > 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)}`);
    });
  }

  private pulse(kind: 'gain' | 'loss') {
    this.place.classList.remove('gain', 'loss');
    void this.place.offsetWidth; // restart the animation
    this.place.classList.add(kind);
  }

  lapEvent(e: LapEvent, best: boolean) {
    if (e.type === 'sector') return this.say(`Sector ${e.sector}   ${time(e.timeMs)}`, '', 1800);
    const d = this.bestLap ? (e.timeMs - this.bestLap) / 1000 : 0, gap = d ? `   ${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(3)}` : '';
    if (e.type === 'lap') this.say(`${best ? 'Best lap' : 'Lap'}   ${time(e.timeMs)}${gap}`, best ? 'good' : '', 3200);
    else this.say('Finished', 'good', 6000);
    if (!this.bestLap || e.timeMs < this.bestLap) this.bestLap = e.timeMs;
  }
  private say(text: string, tone: string, ms: number) {
    put(this.note, text);
    this.note.className = `note show ${tone}`;
    this.noteUntil = performance.now() + ms;
  }

  labels(list: { id: number; name: string; x: number; y: number; scale: number }[]) {
    for (const [id, el] of this.tags) if (!list.some((l) => l.id === id)) { el.remove(); this.tags.delete(id); }
    for (const l of list) {
      let el = this.tags.get(l.id);
      if (!el) { el = h('span', null, l.name); this.tags.set(l.id, el); this.names.append(el); }
      put(el, l.name);
      el.style.transform = `translate(${(l.x * 100).toFixed(2)}vw, ${(l.y * 100).toFixed(2)}vh) translate(-50%, -100%) scale(${l.scale.toFixed(2)})`;
      el.style.opacity = Math.min(1, (l.scale - 0.35) * 5).toFixed(2);
    }
  }
}
