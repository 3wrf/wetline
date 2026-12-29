import type { Profile, ResultRow, RideTime, RoomConfig, RoomListing, RoomState } from '@shared/net/protocol.ts';
import { climb, EXCLUSIVES, frameOf, reward, type Notice, type PublicPage, type Reward, type Showcase } from '@shared/career/career.ts';
import { Music } from '../audio/music.ts';
import { defaultConfig } from '@shared/race/room.ts';
import { loadTrack } from '@shared/track/track.ts';
import { CIRCUITS, FREE_RIDE, getTrackDef, type Season, type TrackDef, TRACKS } from '@shared/track/tracks.ts';
import { clamp } from '@shared/math.ts';
import { type Build, type BuildKey, cleanBuild, type Field, FIELDS, type Group, GROUPS, KEYS, randomBuild, stockBuild, tunedSpec } from '@shared/vehicle/build.ts';
import { CARS, getCar, GIFT, isCarId, PAINTS, type CarSpec } from '@shared/vehicle/cars.ts';
import { Game } from '../core/game.ts';
import { DRIVING, saveSettings, type DrivingId, type Settings, type ViewId, VIEWS } from '../core/settings.ts';
import { Account, type Paid } from '../net/account.ts';
import { SocketTransport, SoloTransport, type TransportEvents } from '../net/transport.ts';
import { DEFAULT_GRADE, LUT_PRESETS } from '../render/grade.ts';
import { startingQuality } from '../render/autoQuality.ts';
import type { QualityId } from '../render/quality.ts';
import { h, morph, time } from './dom.ts';
import { face } from './face.ts';
import { callFriends, FriendsView, inviteDialog } from './friends.ts';
import { Hud } from './hud.ts';
import { icon, type Icon } from './icons.ts';
import { carPicture, count, type Dialog, feedbackDialog, type Host, loginDialog, noticeDialog, passwordDialog, pictureDialog, profileView, progress } from './people.ts';
import { TrackMap } from './trackMap.ts';

const topSpeed = (c: CarSpec) => Math.cbrt(c.power / c.drag) * 3.6;
const nth = (n: number) => `${n}${n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const range = (f: (c: CarSpec) => number) => { const v = CARS.map(f); return [Math.min(...v), Math.max(...v)] as const; };
const STATS: { label: string; value: (c: CarSpec) => number; text: (c: CarSpec) => string }[] = [
  { label: 'Top speed', value: topSpeed, text: (c) => `${Math.round(topSpeed(c))} km/h` },
  { label: 'Power to weight', value: (c) => c.power / c.mass, text: (c) => `${Math.round(c.power / c.mass)} W/kg` },
  { label: 'Tyre grip', value: (c) => c.grip, text: (c) => c.grip.toFixed(2) },
  { label: 'Downforce', value: (c) => c.downforce, text: (c) => `${Math.round(c.downforce * 55.6 ** 2 / 9.81)} kg at 200` },
  { label: 'Braking', value: (c) => c.brakeG, text: (c) => `${c.brakeG.toFixed(2)} g` },
];
const SWATCHES = [...PAINTS, '#b0452a', '#e8c020', '#5fd0c8', '#d7c7a8', '#a9adb2'];
const HOURS: [string, RideTime][] = [['Whole day', 'auto'], ['Morning', 'morning'], ['Midday', 'noon'], ['Sunset', 'sunset'], ['Night', 'moon']];
const YEAR: [string, Season | 'auto'][] = [['All year', 'auto'], ['Spring', 'spring'], ['Summer', 'summer'], ['Autumn', 'autumn'], ['Winter', 'winter']];
type Screen = 'ride' | 'home' | 'garage' | 'solo' | 'online' | 'lobby' | 'settings' | 'race' | 'results' | 'profile' | 'friends';

/** Menus and the flow between them. Holds no race logic. */
export class App {
  private readonly game: Game;
  private readonly hud: Hud;
  private screen: Screen = 'home';
  private back: Screen = 'home';
  private solo: RoomConfig = { ...defaultConfig(), open: false };
  private trip: RoomConfig = { ...defaultConfig(), track: FREE_RIDE.id, bots: 0, open: false };
  private readonly music = new Music();
  private rows: ResultRow[] = [];
  private pauseMenu: HTMLElement | null = null;
  private poll = 0;
  private toastTimer = 0;
  private busy = false;
  private view: HTMLElement | null = null;
  private curtainTimer = 0;
  /** The player is working the menus from the keyboard, so keep something focused. */
  private keys = false;

  private readonly stage: HTMLCanvasElement;
  private readonly account = new Account();
  /** A dialog over everything else, and how to draw it. */
  private sheet: { el: HTMLElement; draw: Dialog } | null = null;
  private waiting: Notice[] = [];
  /** The solo race under way, as the server knows it. */
  private ticket: { startAt: number; id: Promise<string | null> } | null = null;
  private earned: Paid | null = null;
  private missed: Reward | null = null;

  constructor(private readonly root: HTMLElement, hudRoot: HTMLElement, canvas: HTMLCanvasElement, private readonly toastEl: HTMLElement, private readonly settings: Settings) {
    this.stage = canvas;
    this.hud = new Hud(hudRoot);
    this.game = new Game(canvas, settings, {
      room: (r) => this.onRoom(r),
      lap: (e, best) => this.hud.lapEvent(e, best),
      results: (rows) => { this.rows = rows; this.settle(rows); },
      hud: (s) => this.hud.update(s),
      labels: (l) => this.hud.labels(l),
      error: (m) => this.toast(m),
      action: (a) => { if (a === 'pause') this.togglePause(); else if (a === 'music') this.radio(); else if (a === 'next') this.music.skip(1); else if (a === 'previous') this.music.skip(-1); },
    });
    this.music.setVolume(settings.volume * settings.music);
    this.music.onChange = () => {
      const s = this.music.now, box = this.root.querySelector('.music');
      settings.radio = this.music.on;
      saveSettings(settings);
      this.game.nowPlaying = s?.title ?? '';
      if (s) this.hud.nowPlaying(s.title, s.by); else if (this.screen === 'race') this.hud.nowPlaying('Music off', 'M turns it on');
      if (box) morph(box, this.musicBox());
    };
    addEventListener('pointerdown', () => { this.keys = false; this.game.audio.unlock(); this.music.unlock(); });
    addEventListener('click', (e) => { const b = (e.target as Element).closest?.('button'); if (b) this.game.audio.tap(b.classList.contains('go') || b.classList.contains('nav')); });
    addEventListener('keydown', (e) => {
      this.keys = true;
      this.game.audio.unlock();
      this.music.unlock();
      // Input marks the key as handled when it opened the menu; acting on it again would close it.
      if (e.key === 'Escape' && !e.defaultPrevented && this.pauseMenu && !this.sheet && !this.game.input.enabled) { e.preventDefault(); this.togglePause(); }
      else if (!e.defaultPrevented) this.steer(e);
      if (this.screen === 'garage' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !this.sheet && !(e.target instanceof HTMLInputElement)) this.stepCar(e.key === 'ArrowRight' ? 1 : -1);
    });
    addEventListener('resize', () => this.frame());
    let dragX: number | null = null;
    canvas.addEventListener('pointerdown', (e) => { if (!this.game.inRace) { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); } });
    canvas.addEventListener('pointermove', (e) => { if (dragX !== null) { this.game.drag -= (e.clientX - dragX) * 0.008; dragX = e.clientX; } });
    canvas.addEventListener('pointerup', () => { dragX = null; });
    this.go('home');
    const code = new URLSearchParams(location.search).get('room'), join = () => void this.connect((t) => t.send({ type: 'join', code: code! }));
    this.account.where = () => (this.screen === 'garage' ? 'Garage' : this.screen !== 'race' ? (this.game.transport && !this.game.transport.solo ? 'Online' : 'Menu') : getTrackDef(this.game.room?.config.track ?? '').free ? 'Free ride' : this.game.transport?.solo ? 'Race' : 'Online');
    this.account.onChange = () => this.signed();
    this.account.onNotices = (n) => { this.waiting = n; this.tell(); };
    this.account.busy = () => this.screen === 'race';
    this.account.onCircle = () => this.friendNews();
    void this.account.start().then(() => {
      if (code && this.account.me) join();
      else if (!this.account.me && this.screen === 'home' && !this.sheet) this.askLogin(code ? 'A friend is waiting for you.' : '', code ? join : undefined);
    });
  }

  get debug() { return this.game; }

  private go(s: Screen) {
    clearInterval(this.poll);
    this.screen = s;
    this.pauseMenu = null;
    if (s !== 'profile' && s !== 'garage' && this.game.onStage) this.stageCar(null);
    if (s !== 'garage') this.teaser = null;
    const views: Record<Screen, () => HTMLElement | null> = {
      home: () => this.home(), garage: () => this.garage(), ride: () => this.rideSetup(), solo: () => this.soloSetup(), online: () => this.online(), lobby: () => this.lobby(), settings: () => this.settingsView(), race: () => null, results: () => this.results(), profile: () => this.profile(), friends: () => this.friends.draw(this.account.circle),
    };
    const next = views[s](), same = this.root.dataset.screen === s && this.view;
    for (const p of this.root.querySelectorAll('.pause')) p.remove();
    if (same && next) this.view = morph(this.view!, next) as HTMLElement;
    else {
      this.dismiss(this.view);
      this.view = next;
      if (next) {
        next.classList.add('enter');
        this.root.append(next);
        if (this.keys) (this.sheet ? null : next.querySelector<HTMLElement>('.go') ?? next.querySelector<HTMLElement>('.nav, [aria-pressed="true"]'))?.focus({ preventScroll: true });
      }
    }
    this.root.dataset.screen = s;
    this.frame();
    this.hud.show(s === 'race' ? this.game.trackShape : null);
    if (s === 'race' && this.settings.radio && !this.music.on) this.music.play();
    if (this.sheet) this.root.append(this.sheet.el); else if (s !== 'race') this.tell();
    if (s === 'friends' || s === 'lobby') void this.account.lookUp();
    if (s === 'online') { void this.refreshRooms(); this.poll = window.setInterval(() => void this.refreshRooms(), 3000); }
  }

  /** Let a panel slide away instead of vanishing. */
  private dismiss(el: HTMLElement | null) {
    if (!el) return;
    el.classList.remove('enter');
    el.classList.add('leave');
    el.inert = true;
    setTimeout(() => el.remove(), 220);
  }

  /** Building a circuit takes a moment: fade the picture out, do the work unseen, fade back in. */
  private curtain(work: () => void) {
    clearTimeout(this.curtainTimer);
    this.stage.classList.add('away');
    this.curtainTimer = window.setTimeout(() => {
      work();
      // Two frames, so the first one shown is already the new scene.
      requestAnimationFrame(() => requestAnimationFrame(() => this.stage.classList.remove('away')));
    }, 200);
  }

  /** Up and down walk through the controls, Escape goes back. */
  private steer(e: KeyboardEvent) {
    if (this.screen === 'race' && !this.pauseMenu && !this.sheet) return;
    const box = this.sheet?.el ?? this.pauseMenu ?? this.view, at = document.activeElement;
    if (this.sheet && e.key === 'Escape') { this.shut(); return; }
    if (!box || at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type !== 'range' && e.key !== 'Escape')) return;
    if (e.key === 'Escape' && !this.pauseMenu && this.screen !== 'lobby') { box.querySelector<HTMLElement>('.plain')?.click(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), input')], i = all.indexOf(at as HTMLElement), d = e.key === 'ArrowDown' ? 1 : -1;
    all[i < 0 ? 0 : (i + d + all.length) % all.length]?.focus();
    e.preventDefault();
  }

  /** Centre the showroom car in whatever space the current panel leaves. */
  private frame() {
    const panel = { home: 430, friends: 544, profile: 544, garage: 470, ride: 544, solo: 544, online: 544, lobby: 544, settings: 544, race: 0, results: 0 }[this.screen];
    const wide = innerWidth > 900, free = wide ? 1 - panel / innerWidth : 1;
    // Step back until the car fits the free part of the window, then aim so it sits in the middle of it.
    this.game.back = wide ? Math.min(1.9, Math.max(1, 1.5 / (free * (innerWidth / innerHeight)))) : 1;
    this.game.shift = wide ? -(1 - free) : 0;
  }

  // --- Screens ---------------------------------------------------------------

  private home() {
    const nav = (label: string, i: Icon, f: () => void, locked = '', badge: Node | null = null) => h('button', { className: `nav${locked && !this.account.me ? ' locked' : ''}`, onclick: () => (locked ? this.members(locked, f) : f()) }, icon(i), h('b', null, label), badge, locked && !this.account.me && icon('lock'));
    const key = (text: string, ...keys: string[]) => h('div', null, h('span', null, ...keys.map((k) => h('kbd', null, k))), text);
    return h('section', { className: 'homewrap' }, this.driverCard(), h('div', { className: 'panel home' },
      h('h1', null, 'Wetline'),
      h('nav', null,
        nav('Race', 'race', () => this.go('solo')),
        nav('Free ride', 'ride', () => { this.go('ride'); this.curtain(() => this.showRide()); }, 'Log in to take the open road.'),
        nav('Online', 'online', () => this.go('online'), 'Log in to drive with friends.'),
        nav('Friends', 'friends', () => this.go('friends'), 'Log in to add friends.', this.friendBadge()),
        nav('Garage', 'garage', () => this.openGarage()),
        nav('Settings', 'settings', () => this.go('settings')),
        nav('Having an issue?', 'feedback', () => this.askFeedback()),
        this.account.me?.office && nav('Admin', 'key', () => void (location.href = this.account.me!.office!))),
      h('div', { className: 'keys' }, key('Drive', 'W', 'A', 'S', 'D'), key('Boost', 'Shift'), key('Handbrake', 'Space'), key('View', 'C'), key('Back on road', 'R'), key('Music', 'M'))));
  }

  // --- Driver, account and dialogs

  private readonly host: Host = { redraw: () => this.redrawSheet(), close: () => this.shut(), say: (t) => this.toast(t), account: this.account };
  private open(draw: Dialog) {
    this.shut(false);
    const el = h('div', { className: 'scrim enter' }, draw());
    el.onpointerdown = (e) => { if (e.target === el && this.sheet?.el === el && !el.querySelector('form')) this.shut(); };
    this.sheet = { el, draw };
    this.root.append(el);
    if (this.view) this.view.inert = true;
    el.querySelector<HTMLElement>('input, textarea, .go')?.focus({ preventScroll: true });
  }
  private redrawSheet() { if (this.sheet) morph(this.sheet.el.firstElementChild!, this.sheet.draw()); }
  private shut(next = true) {
    if (!this.sheet) return;
    this.dismiss(this.sheet.el);
    this.sheet = null;
    if (this.view) this.view.inert = false;
    if (next) this.tell();
  }
  /** Read out what the server had to say, once nothing else is going on. */
  private tell() {
    if (this.sheet || this.screen === 'race') return;
    if (!this.waiting.length) return this.answerCall();
    const list = this.waiting;
    this.waiting = [];
    const draw = noticeDialog(this.host, list);
    this.open(draw);
    // Shown once is enough, however it is closed.
    this.account.seen(list.map((n) => n.id));
  }
  private askLogin(why: string, done?: () => void) { this.open(loginDialog(this.host, why, done)); }
  private askFeedback() {
    const s = this.settings, g = this.game;
    this.open(feedbackDialog(this.host, () => `${this.screen}, ${getCar(s.profile.car).name}, ${g.trackShape.def.name}, ${s.autoQuality ? 'auto ' : ''}${s.quality} at ${Math.round(g.pipeline.scale * 100)}%, ${innerWidth}x${innerHeight}`));
  }
  /** Do something only account holders may, or offer to make one first. */
  private members(why: string, f: () => void) { if (this.account.me) f(); else this.askLogin(why, f); }

  /** Someone signed in or out, or their account changed. */
  private signed() {
    const me = this.account.me, s = this.settings, p = s.profile, name = me?.name ?? 'Guest';
    let car = p.car, build = p.build;
    if (me?.garage && (s.garageOf !== me.id || me.garage.at > s.garageAt)) {
      for (const c of CARS) if (me.garage.builds[c.id]) s.builds[c.id] = cleanBuild(c.id, me.garage.builds[c.id]);
      s.garageAt = me.garage.at; s.garageOf = me.id;
      car = me.garage.car; build = s.builds[car] ?? stockBuild(car);
    } else if (me && s.garageOf !== me.id) { s.garageOf = me.id; this.keepGarage(); }
    if (!me && getCar(car).member) { car = CARS[0]!.id; build = s.builds[car] ?? stockBuild(car); }
    if (name !== p.name || car !== p.car || build !== p.build) this.setProfile({ name, car, build }, false);
    if (!me && this.page?.mine) this.page = null;
    if (me && this.page?.mine) this.page = { ...me, mine: true };
    if (this.screen === 'race' || this.screen === 'lobby') return;
    if (this.screen === 'profile' && !this.page) return this.go('home');
    if (!me && (this.screen === 'online' || this.screen === 'ride' || this.screen === 'friends')) return this.go('home');
    this.go(this.screen);
  }
  private keepAt = 0;
  /** Builds follow the account to other computers. */
  private keepGarage() {
    if (!this.account.me) return;
    clearTimeout(this.keepAt);
    this.keepAt = window.setTimeout(() => {
      const s = this.settings;
      if (this.account.me?.id === s.garageOf) void this.account.dress({ garage: { at: s.garageAt, car: s.profile.car, builds: s.builds } }).catch(() => {});
    }, 2500);
  }

  private driverCard() {
    const me = this.account.me;
    if (!me) return h('div', { className: 'driver guest' }, h('div', null, h('b', null, 'Guest'), h('span', null, 'Your wins are not saved')), h('button', { className: 'go', onclick: () => this.askLogin('') }, 'Log in'));
    return h('button', { className: 'driver', title: 'Open your profile', onclick: () => this.openProfile() }, h('div', { className: 'pic' }, face(me, 5.6), h('span', { className: 'level' }, String(me.level))),
      h('div', null, h('b', null, me.name), h('span', null, `Level ${me.level}`), progress(me.xp), h('span', { className: 'money' }, icon('coin'), count(me.money))));
  }

  // --- Friends

  private readonly friends = new FriendsView({
    back: () => this.go('home'), open: (id) => this.openProfile(id), join: (code) => this.joinRoom(code),
    add: (name) => void this.account.befriend(name).then(() => this.friends.clear(), (e) => this.toast((e as Error).message)),
    remove: (id) => void this.account.unfriend(id).catch((e) => this.toast((e as Error).message)),
  }, () => this.refresh(['friends']));
  /** Invites already answered or turned down on this page. */
  private readonly heard = new Set<string>();
  /** Friends called to the room this driver is in now. */
  private called = { code: '', ids: new Set<string>() };
  private joinRoom(code: string) { void this.connect((t) => t.send({ type: 'join', code })); }
  /** Redraw in place, if one of these screens is showing. Leaves focus and dialogs alone. */
  private refresh(screens: Screen[]) {
    if (!this.view || !screens.includes(this.screen) || (this.screen === 'lobby' && !this.game.room) || (this.screen === 'profile' && !this.page)) return;
    const next = this.screen === 'friends' ? this.friends.draw(this.account.circle) : this.screen === 'lobby' ? this.lobby() : this.screen === 'profile' ? this.profile() : this.home();
    this.view = morph(this.view, next) as HTMLElement;
  }
  private friendNews() { this.refresh(['home', 'friends', 'lobby', 'profile']); this.tell(); }
  private friendBadge() {
    const c = this.account.circle, here = c.friends.filter((f) => f.here).length;
    return c.asks.length ? h('span', { className: 'badge new', title: 'Friend requests' }, String(c.asks.length)) : here ? h('span', { className: 'badge', title: 'Friends here now' }, String(here)) : null;
  }
  private answerCall() {
    const i = this.account.circle.invites.find((x) => !this.heard.has(x.id) && x.code !== this.game.room?.code);
    if (!i) return;
    this.heard.add(i.id);
    this.open(inviteDialog(this.host, i, () => this.joinRoom(i.code)));
  }
  private callIn(code: string) {
    if (this.called.code !== code) this.called = { code, ids: new Set() };
    const { ids } = this.called;
    return callFriends(this.account.circle, code, ids, (f) => {
      ids.add(f.id); this.refresh(['lobby']);
      this.account.invite(f.id).catch((e) => { ids.delete(f.id); this.refresh(['lobby']); this.toast((e as Error).message); });
      // Someone who missed it can be called again.
      setTimeout(() => { if (ids.delete(f.id)) this.refresh(['lobby']); }, 30_000);
    });
  }
  private friendship(id: string, name: string) {
    const c = this.account.circle, has = (l: { id: string }[]) => l.some((x) => x.id === id);
    if (!this.account.me) return null;
    if (has(c.friends)) return { text: 'Your friend' };
    if (has(c.sent)) return { text: 'Friend request sent' };
    return { text: has(c.asks) ? 'Accept friend' : 'Add friend', go: () => void this.account.befriend(name).catch((e) => this.toast((e as Error).message)) };
  }

  private page: (PublicPage & { mine: boolean }) | null = null;
  private slot = 0;
  private profileBack: Screen = 'home';
  private openProfile(id?: string) {
    const show = (p: PublicPage, mine: boolean) => { this.profileBack = this.screen === 'lobby' || this.screen === 'friends' ? this.screen : 'home'; this.page = { ...p, mine }; this.slot = Math.max(0, p.showcase.findIndex(Boolean)); this.stageCar(p.showcase[this.slot] ?? null); this.go('profile'); };
    if (!id || id === this.account.me?.id) return show(this.account.me!, true);
    this.account.page(id).then((p) => show(p, false), (e) => this.toast((e as Error).message));
  }
  private stageCar(s: { car: string; build: Build; neon?: string } | null) { this.game.onStage = s; this.game.refreshShowroom(); }
  private profile() {
    const p = this.page!, now = this.settings.profile;
    const change = (i: number, s: Showcase | null) => {
      const showcase = p.showcase.map((x, k) => (k === i ? s : x));
      this.slot = i; this.stageCar(s);
      this.account.dress({ showcase }).catch((e) => this.toast((e as Error).message));
    };
    return profileView(p, p.mine, this.slot, (s) => this.game.picture(s.car, s.build), {
      friend: p.mine ? null : this.friendship(p.id, p.name),
      back: () => this.go(this.profileBack), show: (i) => { this.slot = i; this.stageCar(p.showcase[i] ?? null); this.go('profile'); },
      put: (i) => change(i, { car: now.car, build: { ...now.build } }), clear: (i) => change(i, null),
      picture: () => this.open(pictureDialog(this.host)), password: () => this.open(passwordDialog(this.host)),
      leave: () => void this.account.leave().catch((e) => this.toast((e as Error).message)),
    });
  }

  // --- Prize money

  /** A solo race has begun: let the server know, so it can pay for it. */
  private enterRace(r: RoomState) {
    if (this.ticket?.startAt === r.startAt) return;
    this.earned = this.missed = null;
    this.ticket = { startAt: r.startAt, id: this.account.me && this.game.transport?.solo && !getTrackDef(r.config.track).free ? this.account.raceStart(r.config).catch(() => null) : Promise.resolve(null) };
  }
  private settle(rows: ResultRow[]) {
    const c = this.game.room?.config, place = rows.findIndex((r) => r.id === this.game.you) + 1, mine = rows[place - 1], t = this.ticket;
    if (!this.game.transport?.solo || !c || !mine?.timeMs) return;
    if (!this.account.me) { this.missed = reward({ place, field: rows.length, humans: 1, laps: c.laps, lapM: loadTrack(c.track).length, botSkill: c.botSkill }); return; }
    void t?.id.then(async (id) => {
      try { if (!id) throw new Error('This race could not be counted. The server did not answer when it began.'); const paid = await this.account.raceFinish(id, place, mine.timeMs); if (this.ticket === t) this.paid(paid); else this.account.set(paid.me); } catch (e) { this.toast((e as Error).message); }
    });
  }
  private paid(p: Paid) { this.earned = p; this.account.set(p.me); }
  private prize() {
    const p = this.earned, m = this.missed;
    if (m) return h('div', { className: 'prize miss' }, h('p', null, `Log in to earn ${count(m.xp)} XP and ${count(m.money)} credits from a race like this.`), h('button', { className: 'go', onclick: () => this.askLogin('Your next race can count towards your level and prize money.') }, 'Log in'));
    if (!p) return null;
    const was = climb(p.me.xp - p.xp), now = climb(p.me.xp), up = now.level > p.before, frame = frameOf(now.level);
    const el = h('div', { className: `prize${up ? ' up' : ''}`, style: `--from:${(up ? 0 : was.share).toFixed(3)}` }, face(p.me, 4.6),
      h('div', null, h('b', null, up ? `Level ${now.level}` : `+${count(p.xp)} XP`), h('span', null, up ? (frame.id !== frameOf(p.before).id ? `New frame: ${frame.name}` : `+${count(p.xp)} XP`) : `Level ${now.level}`), progress(p.me.xp)),
      h('div', { className: 'won' }, h('b', null, `+${count(p.money)}`), h('span', null, `${count(p.me.money)} credits in all`)));
    el.dataset.key = `prize${p.me.xp}`;
    return el;
  }

  private openGarage() { this.back = this.screen; this.go('garage'); }
  private stepCar(d: number) {
    const all: string[] = [...CARS, ...EXCLUSIVES].map((c) => c.id), i = all.indexOf(this.teaser ?? this.settings.profile.car);
    this.pick(all[(i + d + all.length) % all.length]!);
  }
  /** A car on show that this driver cannot take out: not for sale yet, or for account holders. */
  private teaser: string | null = null;
  private pick(car: string) {
    const s = this.settings, soon = EXCLUSIVES.find((x) => x.id === car);
    if (soon || (getCar(car).member && !this.account.me)) {
      this.teaser = car; this.tab = 'car';
      this.stageCar(soon ? { car: soon.base, build: { ...stockBuild(soon.base), ...soon.shape, glow: 'steady', glowColor: soon.neon }, neon: soon.neon } : { car, build: stockBuild(car) });
      this.go('garage');
      this.root.querySelector(`[data-key="${car}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      return;
    }
    this.teaser = null; this.game.onStage = null;
    this.setProfile({ ...s.profile, car, build: s.builds[car] ?? stockBuild(car) });
    this.game.audio.preview(getCar(car));
    this.go('garage');
    this.root.querySelector(`[data-key="${car}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
  private sendAt = 0;
  private setProfile(p: Profile, changed = true) {
    this.settings.profile = p;
    if (changed) { this.settings.garageAt = Date.now(); this.keepGarage(); }
    saveSettings(this.settings);
    this.game.refreshShowroom();
    // Dragging a slider changes the car many times a second; the room only needs to hear where it ends up.
    clearTimeout(this.sendAt);
    this.sendAt = window.setTimeout(() => this.game.transport?.send({ type: 'profile', profile: this.settings.profile }), 160);
  }

  // --- Garage: the panel draws itself from the shared list of options
  private tab: Group | 'car' = 'car';
  private dress(change: Partial<Build>, redraw = true) {
    const { profile, builds } = this.settings, build = cleanBuild(profile.car, { ...profile.build, ...change });
    builds[profile.car] = build;
    this.setProfile({ ...profile, build });
    if (redraw) this.go('garage');
  }

  private field(key: BuildKey) {
    const f: Field = FIELDS[key], b = this.settings.profile.build, value = b[key], set = (v: string | number | boolean, redraw = true) => this.dress({ [key]: v } as Partial<Build>, redraw);
    const row = (...body: (Node | false)[]) => { const el = h('div', { className: `opt ${f.kind}` }, h('span', null, f.label), ...body); el.dataset.key = key; return el; };
    const button = (text: string, on: boolean, act: () => void) => h('button', { aria: { pressed: String(on) }, onclick: act }, text);
    switch (f.kind) {
      case 'choice': return row(h('div', { className: 'seg', role: 'group', aria: { label: f.label } }, ...Object.entries(f.options).map(([k, name]) => button(name, k === value, () => set(k)))));
      case 'flag': return row(h('div', { className: 'seg', role: 'group', aria: { label: f.label } }, button('Off', !value, () => set(false)), button('On', !!value, () => set(true))));
      case 'color': {
        const own = stockBuild(this.settings.profile.car)[key] as string, list = [...new Set([own, ...SWATCHES])];
        return row(h('div', { className: 'paints', role: 'group', aria: { label: f.label } },
          ...list.map((c) => h('button', { style: `background:${c}`, title: c, aria: { label: `${f.label} ${c}`, pressed: String(c === value) }, onclick: () => set(c) })),
          h('input', { type: 'color', value: value as string, title: 'Any colour', aria: { label: `${f.label}: any colour` }, oninput: (e) => set((e.target as HTMLInputElement).value, false), onchange: () => this.go('garage') })));
      }
      case 'range': {
        const at = (v: number) => `--at:${(v + 1) / 2}`;
        return row(h('div', { className: 'slide' }, h('input', { type: 'range', min: '-1', max: '1', step: '0.05', value: String(value), aria: { label: f.label }, style: at(value as number), oninput: (e) => { const el = e.target as HTMLInputElement; let v = Number(el.value); if (Math.abs(v) < 0.06) { v = 0; el.value = '0'; } el.style.setProperty('--at', String((v + 1) / 2)); set(v, false); }, onchange: () => this.go('garage') }), h('em', null, f.ends[0]), h('em', null, f.ends[1])));
      }
      case 'text': return row(h('input', { value: value as string, maxLength: f.max, spellcheck: false, aria: { label: f.label }, oninput: (e) => set((e.target as HTMLInputElement).value, false) }));
    }
  }

  /** The bench beside a car nobody can drive yet. */
  private onShow(id: string) {
    const soon = EXCLUSIVES.find((x) => x.id === id);
    const panel = soon
      ? h('div', { className: 'panel spec soon' }, h('div', { className: 'opts' }, h('h2', null, soon.name), h('p', { className: 'tag' }, 'Coming soon'), h('p', null, soon.blurb), h('p', { className: 'price' }, icon('coin'), count(soon.price)),
        h('p', { className: 'hint' }, this.account.me ? `You have ${count(this.account.me.money)}. Win races to save up for it.` : 'Log in and win races to save up for it.'), !this.account.me && h('button', { onclick: () => this.askLogin('Prize money is kept on your account.') }, 'Log in')))
      : h('div', { className: 'panel spec soon' }, h('div', { className: 'opts' }, h('h2', null, getCar(id).name), h('p', { className: 'tag' }, 'Free with an account'), h('p', null, getCar(id).blurb), h('button', { className: 'go', onclick: () => this.askLogin('Make an account and this car is yours at once.', () => this.pick(id)) }, 'Log in and take it')));
    panel.dataset.key = `show-${id}`;
    return panel;
  }
  private garage() {
    const shown = this.teaser;
    const { car: id, build } = this.settings.profile, car = getCar(id), driven = tunedSpec(car, build);
    const stats = () => h('dl', null, ...STATS.flatMap((s) => {
      const [lo, hi] = range(s.value), f = clamp(0.2 + (0.8 * (s.value(driven) - lo)) / (hi - lo), 0.04, 1);
      return [h('dt', null, s.label), h('dd', null, h('span', { className: 'bar' }, h('i', { style: `transform:scaleX(${f.toFixed(3)})` })), s.text(driven))];
    }), h('dt', null, 'Drive'), h('dd', null, `${car.drivetrain}, ${car.cylinders ? `${car.cylinders} cylinders` : 'electric'}, ${car.mass} kg`));
    const tabs: [Group | 'car', string][] = [['car', 'Car'], ...(Object.entries(GROUPS) as [Group, string][])];
    this.game.focus = shown ? 'car' : this.tab;
    const body = this.tab === 'car'
      ? [h('p', null, car.blurb), stats(),
        h('div', { className: 'row' }, h('button', { onclick: () => this.dress(randomBuild(id, Math.random)) }, 'Surprise me'), h('button', { onclick: () => this.dress(stockBuild(id)) }, 'Back to standard')),
        h('div', { className: 'row' }, h('button', { onclick: () => void this.copyBuild() }, 'Copy design'), h('button', { onclick: () => void this.pasteBuild() }, 'Paste design'))]
      : [this.tab === 'drive' && h('p', { className: 'hint' }, 'Only these change how the car drives. Everything else is looks.'), ...(this.tab === 'drive' ? [stats()] : []),
        ...KEYS.filter((k) => FIELDS[k].group === this.tab && ((FIELDS[k] as Field).when?.(build) ?? true)).map((k) => this.field(k))];
    const panel = h('div', { className: 'panel spec' }, h('h2', null, car.name), h('div', { className: 'opts' }, ...body));
    panel.dataset.key = this.tab;
    return h('section', { className: 'garage' },
      h('header', null, h('button', { className: 'plain', onclick: () => { this.tab = 'car'; this.game.focus = 'car'; this.go(this.back); } }, this.back === 'lobby' ? 'Back to room' : 'Back'), this.account.me ? h('p', { className: 'money' }, icon('coin'), count(this.account.me.money)) : h('button', { className: 'go', onclick: () => this.askLogin('') }, 'Log in')),
      shown ? h('div', { className: 'bench' }, this.onShow(shown)) : h('div', { className: 'bench' },
        h('nav', { className: 'tabs', aria: { label: 'What to change' } }, ...tabs.map(([k, name]) => h('button', { aria: { pressed: String(k === this.tab) }, onclick: () => { this.tab = k; this.go('garage'); this.root.querySelector('.opts')?.scrollTo(0, 0); } }, name))),
        panel),
      h('div', { className: 'cars', role: 'group', aria: { label: 'Cars' } },
        ...CARS.map((c) => { const el = h('button', { aria: { pressed: String(c.id === (shown ?? id)) }, onclick: () => this.pick(c.id) }, carPicture(c.id), h('b', null, c.name), h('span', null, c.id === GIFT ? (this.account.me ? 'Your gift' : 'Free with an account') : c.drivetrain)); el.dataset.key = c.id; return el; }),
        ...EXCLUSIVES.map((c) => { const el = h('button', { className: 'later', aria: { pressed: String(c.id === shown) }, onclick: () => this.pick(c.id) }, carPicture(c.base), h('b', null, c.name), h('span', null, 'Coming soon')); el.dataset.key = c.id; return el; })));
  }

  private async copyBuild() {
    const { car, build } = this.settings.profile;
    try { await navigator.clipboard.writeText(`wetline:${btoa(JSON.stringify({ car, build }))}`); this.toast('Design copied. Send it to a friend.'); } catch { this.toast('The browser did not allow copying'); }
  }
  private async pasteBuild() {
    try {
      const raw = (await navigator.clipboard.readText()).trim(), { car, build } = JSON.parse(atob(raw.replace(/^wetline:/, ''))) as { car: string; build: unknown };
      if (!isCarId(car)) throw new Error();
      if (getCar(car).member && !this.account.me) return this.pick(car);
      this.settings.builds[car] = cleanBuild(car, build);
      this.pick(car);
      this.toast('Design loaded');
    } catch { this.toast('There is no Wetline design on the clipboard'); }
  }

  // --- Free ride and the radio

  private pickField<T>(label: string, options: [string, T][], value: T, set: (v: T) => void, editable = true) {
    return h('div', { className: 'field' }, h('span', null, label),
      h('div', { className: 'seg', role: 'group', aria: { label } }, ...options.map(([text, v]) => h('button', { disabled: !editable, aria: { pressed: String(v === value) }, onclick: () => set(v) }, text))));
  }
  /** Hour and season of the open road. */
  private skyFields(c: RoomConfig, change: (p: Partial<RoomConfig>) => void, editable = true) {
    return [this.pickField('Time of day', HOURS, c.time, (time) => change({ time }), editable), this.pickField('Season', YEAR, c.season, (season) => change({ season }), editable)];
  }
  private showRide() { this.game.ride = this.trip; this.game.loadWorld(FREE_RIDE.id); }
  private rideSetup() {
    const change = (p: Partial<RoomConfig>) => { this.trip = { ...this.trip, ...p }; this.game.ride = this.trip; this.go('ride'); };
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, FREE_RIDE.name),
      h('p', null, FREE_RIDE.blurb),
      ...this.skyFields(this.trip, change),
      h('p', { className: 'hint' }, 'Whole day passes from morning to night in eight minutes. All year brings a new season every day.'),
      h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => this.startSolo(this.trip) }, 'Start driving'), h('button', { onclick: () => this.openGarage() }, 'Change car')),
      this.musicBox(),
      h('p', { className: 'hint' }, 'To ride with friends, open a room under Online and choose The Long Way.'));
  }

  private radio() { this.music.toggle(); }
  private musicBox() {
    const m = this.music, s = this.settings, song = m.now;
    return h('div', { className: 'music' },
      h('div', { className: 'now' }, h('b', null, song ? song.title : 'Music is off'), h('span', null, song ? song.by : '')),
      h('div', { className: 'row' }, h('button', { onclick: () => m.skip(-1) }, 'Previous'), h('button', { onclick: () => m.toggle() }, m.on ? 'Turn off' : 'Play'), h('button', { onclick: () => m.skip(1) }, 'Next')),
      h('label', { className: 'field' }, h('span', null, 'Music volume'), h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(s.music), style: `--at:${s.music}`, oninput: (e) => { const el = e.target as HTMLInputElement; s.music = Number(el.value); el.style.setProperty('--at', el.value); m.setVolume(s.volume * s.music); saveSettings(s); } })),
      h('div', { className: 'row' }, h('button', { onclick: () => this.chooseFiles() }, 'Play my own songs'), m.mine && h('button', { onclick: () => m.reset() }, 'Back to the game songs')),
      h('p', { className: 'hint' }, 'Your songs stay on this computer. Pick them again next time you play.'));
  }
  private chooseFiles() {
    const i = h('input', { type: 'file', multiple: true, accept: 'audio/*,.mp3,.m4a,.flac,.ogg,.opus,.wav' });
    i.onchange = () => { if (i.files?.length && !this.music.use(i.files)) this.toast('None of those files are songs'); };
    i.click();
  }

  /** Track, laps and opponents. Shared by solo setup and the online lobby. */
  private configForm(c: RoomConfig, change: (p: Partial<RoomConfig>) => void, editable: boolean, tracks: readonly TrackDef[]) {
    const def = getTrackDef(c.track);
    const pick = <T,>(label: string, options: [string, T][], value: T, set: (v: T) => void) => this.pickField(label, options, value, set, editable);
    return h('div', { className: 'config' },
      h('div', { className: 'tracks', role: 'group', aria: { label: 'Track' } }, ...tracks.map((t) => h('button', { disabled: !editable, aria: { pressed: String(t.id === c.track) }, onclick: () => change({ track: t.id }) },
        t.free ? h('div', { className: 'road' }) : new TrackMap(loadTrack(t.id)).el as unknown as HTMLElement, h('b', null, t.name), h('span', null, t.free ? 'Free ride' : `${(loadTrack(t.id).length / 1000).toFixed(1)} km`)))),
      h('p', null, def.blurb),
      ...(def.free ? this.skyFields(c, change, editable) : [
        pick('Laps', [['1', 1], ['3', 3], ['5', 5], ['10', 10]], c.laps, (laps) => change({ laps })),
        pick('Computer drivers', [['None', 0], ['3', 3], ['5', 5], ['7', 7]], c.bots, (bots) => change({ bots })),
        c.bots > 0 && pick('Their pace', [['Relaxed', 0.15], ['Steady', 0.5], ['Quick', 1]], c.botSkill, (botSkill) => change({ botSkill }))]));
  }

  private soloSetup() {
    const change = (p: Partial<RoomConfig>) => { this.solo = { ...this.solo, ...p }; this.go('solo'); if (p.track) this.curtain(() => this.game.loadWorld(this.solo.track)); };
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, 'Race'),
      this.configForm(this.solo, change, true, CIRCUITS), h('button', { className: 'go', onclick: () => this.startSolo(this.solo) }, 'Start race'));
  }

  private startSolo(config = this.solo) {
    this.dismiss(this.pauseMenu);
    this.dismiss(this.view);
    this.view = null;
    this.curtain(() => {
      this.game.leave();
      const t = new SoloTransport(this.transportEvents(), this.settings.profile, config);
      this.game.transport = t;
      t.send({ type: 'start' });
    });
  }

  private online() {
    const code = h('input', { placeholder: 'Code', maxLength: 4, autocomplete: 'off', spellcheck: false, className: 'code', aria: { label: 'Room code' } });
    const join = () => { const v = this.root.querySelector<HTMLInputElement>('.code')?.value.trim(); if (v) void this.connect((t) => t.send({ type: 'join', code: v })); };
    code.onkeydown = (e) => { if (e.key === 'Enter') join(); };
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, 'Online'),
      h('div', { className: 'row' }, h('button', { className: 'go', onclick: () => void this.connect((t) => t.send({ type: 'create', config: { ...this.solo, bots: 0, open: true } })) }, 'Open a room'), code, h('button', { onclick: join }, 'Join')),
      h('h3', null, 'Open rooms'), h('div', { className: 'rooms', id: 'rooms' }, h('p', null, 'Looking for rooms')));
  }

  private async refreshRooms() {
    const box = this.root.querySelector('#rooms');
    if (!box) return;
    let list: RoomListing[];
    try {
      const r = await fetch('/api/rooms');
      if (!r.ok) throw new Error();
      list = (await r.json()) as RoomListing[];
    } catch { return box.replaceChildren(h('p', null, 'The race server is not answering. Start it with npm run dev or npm start.')); }
    box.replaceChildren(...(list.length ? list.map((r) => h('button', { disabled: r.players >= r.capacity, onclick: () => void this.connect((t) => t.send({ type: 'join', code: r.code })) },
      h('b', null, r.host || r.code), h('span', null, getTrackDef(r.track).name), h('span', null, getTrackDef(r.track).free ? 'Free ride' : r.laps === 1 ? '1 lap' : `${r.laps} laps`), h('span', null, `${r.players} of ${r.capacity}`), h('span', null, r.phase !== 'racing' ? 'Waiting' : getTrackDef(r.track).free ? 'Driving' : 'Racing')))
      : [h('p', null, 'No rooms yet. Open one and share its code.')]));
  }

  private lobby() {
    const room = this.game.room!, host = room.hostId === this.game.you, me = room.entrants.find((e) => e.id === this.game.you);
    const humans = room.entrants.filter((e) => !e.bot), send = this.game.transport!;
    const free = !!getTrackDef(room.config.track).free;
    const waiting = humans.filter((e) => e.id !== room.hostId && !e.ready).length;
    return h('section', { className: 'panel wide lobby' },
      h('button', { className: 'plain', onclick: () => this.exit('online') }, 'Leave room'),
      h('div', { className: 'row' }, h('h2', null, 'Room ', h('code', null, room.code)), h('button', { onclick: () => void this.copyInvite(room.code) }, 'Copy invite link')),
      h('ul', { className: 'drivers' }, ...humans.map((e) => h('li', null, e.who ? h('button', { className: 'bare', title: `Open the profile of ${e.name}`, onclick: () => this.openProfile(e.who!.id) }, face(e.who, 2.6)) : h('i', { style: `background:${e.build.paint}` }), h('b', null, e.name, e.who ? h('small', null, `Level ${e.who.level}`) : null), h('span', null, getCar(e.car).name), h('em', null, e.id === room.hostId ? 'Host' : room.phase === 'racing' ? 'Racing' : e.ready ? 'Ready' : 'Not ready')))),
      this.callIn(room.code),
      this.configForm(room.config, (config) => send.send({ type: 'config', config }), host && room.phase !== 'racing', TRACKS),
      h('div', { className: 'row' },
        room.phase === 'racing' ? h('p', null, 'A race is running. You join the next one.')
          : host ? h('button', { className: 'go', onclick: () => send.send({ type: 'start' }) }, free ? 'Start driving' : 'Start race')
            : h('button', { className: 'go', onclick: () => send.send({ type: 'ready', ready: !me?.ready }) }, me?.ready ? 'Not ready' : 'Ready'),
        h('button', { onclick: () => this.openGarage() }, 'Change car'),
        host && room.phase === 'lobby' && waiting > 0 && h('p', null, `Waiting on ${waiting}`),
        !host && room.phase === 'lobby' && h('p', null, free ? 'The host starts the ride.' : 'The host starts the race.')));
  }

  private async copyInvite(code: string) {
    const url = new URL(location.href);
    url.search = `?room=${code}`;
    try { await navigator.clipboard.writeText(url.href); this.toast('Invite link copied'); } catch { this.toast(`Share the code ${code}`); }
  }

  private results() {
    const room = this.game.room, host = room?.hostId === this.game.you, solo = this.game.transport?.solo, win = this.rows[0]?.timeMs ?? 0;
    const place = this.rows.findIndex((r) => r.id === this.game.you) + 1;
    return h('section', { className: 'panel results' }, h('h2', null, place === 1 ? 'You won' : place ? `You finished ${nth(place)}` : 'Race over'), this.prize(),
      h('table', null, h('thead', null, h('tr', null, ...['', 'Driver', 'Car', 'Best lap', 'Total'].map((t) => h('th', null, t)))),
        h('tbody', null, ...this.rows.map((r, i) => h('tr', { className: r.id === this.game.you ? 'you' : '' }, h('td', null, String(i + 1)), h('td', null, r.name), h('td', null, getCar(r.car).name), h('td', null, time(r.bestLapMs)),
          h('td', null, !r.timeMs ? (r.bot ? 'Still racing' : 'Did not finish') : i === 0 ? time(r.timeMs) : `+${((r.timeMs - win) / 1000).toFixed(3)}`))))),
      h('div', { className: 'row' },
        host && h('button', { className: 'go', onclick: () => this.game.transport?.send({ type: 'start' }) }, 'Race again'),
        solo ? h('button', { onclick: () => this.exit('solo') }, 'Change setup') : h('button', { onclick: () => (host ? this.game.transport?.send({ type: 'lobby' }) : this.go('lobby')) }, 'Back to room'),
        h('button', { onclick: () => this.exit('home') }, 'Main menu')));
  }

  private settingsView() {
    const s = this.settings, save = () => { saveSettings(s); this.game.pipeline.grade.apply(s.grade); };
    const slider = (label: string, min: number, max: number, get: () => number, set: (v: number) => void, text: (v: number) => string) => {
      const out = h('output', null, text(get()));
      return h('label', { className: 'field' }, h('span', null, label), h('input', { type: 'range', min: String(min), max: String(max), step: '0.01', value: String(get()), oninput: (e) => { const el = e.target as HTMLInputElement, v = Number(el.value); set(v); el.nextElementSibling!.textContent = text(v); el.style.setProperty('--at', String((v - min) / (max - min))); save(); }, style: `--at:${(get() - min) / (max - min)}` }), out);
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`, signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(2);
    const seg = <T extends string>(label: string, list: readonly T[], value: T, set: (v: T) => void) => h('div', { className: 'field' }, h('span', null, label), h('div', { className: 'seg', role: 'group', aria: { label } }, ...list.map((x) => h('button', { aria: { pressed: String(x === value) }, onclick: () => { set(x); save(); this.go('settings'); } }, x[0]!.toUpperCase() + x.slice(1)))));
    const g = s.grade;
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, 'Settings'),
      slider('Volume', 0, 1, () => s.volume, (v) => { s.volume = v; this.game.audio.setVolume(v); this.music.setVolume(v * s.music); }, pct),
      this.musicBox(),
      seg<DrivingId>('Driving help', Object.keys(DRIVING) as DrivingId[], s.driving, (d) => { s.driving = d; }),
      h('p', { className: 'hint' }, DRIVING[s.driving].note),
      h('div', { className: 'field' }, h('span', null, 'View'), h('div', { className: 'seg', role: 'group', aria: { label: 'View' } }, ...(Object.entries(VIEWS) as [ViewId, string][]).map(([k, name]) => h('button', { aria: { pressed: String(k === s.view) }, onclick: () => { s.view = this.game.camera.mode = k; save(); this.go('settings'); } }, name)))),
      h('p', { className: 'hint' }, 'Driver puts you behind the wheel. C changes the view while you drive, Q and E look to the sides.'),
      seg<QualityId | 'auto'>('Detail', ['auto', 'low', 'medium', 'high'], s.autoQuality ? 'auto' : s.quality, (q) => { s.autoQuality = q === 'auto'; if (q !== 'auto') s.quality = q; else s.quality = startingQuality(this.game.pipeline.gpu); this.curtain(() => this.game.applyQuality()); }),
      h('p', { className: 'hint' }, `Drawing on ${this.game.pipeline.gpu}. If your computer has a second, faster graphics chip, set your browser to High performance in Windows display settings.`),
      h('h3', null, 'Colour grade'),
      seg('Look', LUT_PRESETS, g.preset, (p) => { g.preset = p; }),
      slider('Exposure', -1.5, 1.5, () => g.exposure, (v) => { g.exposure = v; }, signed),
      slider('Contrast', 0.7, 1.4, () => g.contrast, (v) => { g.contrast = v; }, pct),
      slider('Saturation', 0, 1.6, () => g.saturation, (v) => { g.saturation = v; }, pct),
      slider('Temperature', -1, 1, () => g.temperature, (v) => { g.temperature = v; }, signed),
      slider('Bloom', 0, 2, () => g.bloom, (v) => { g.bloom = v; }, pct),
      slider('Film grain', 0, 1, () => g.grain, (v) => { g.grain = v; }, pct),
      slider('Motion blur', 0, 1, () => g.motion, (v) => { g.motion = v; }, pct),
      h('button', { onclick: () => { s.grade = { ...DEFAULT_GRADE }; save(); this.go('settings'); } }, 'Reset colour grade'));
  }

  // --- Connection and race flow ------------------------------------------------

  private transportEvents(): TransportEvents {
    return {
      message: (m) => { if (m.type === 'reward') this.paid(m); else this.game.onMessage(m); }, snapshot: (s) => this.game.onSnapshot(s),
      closed: (why) => { this.game.leave(); this.go('online'); this.toast(why); },
    };
  }

  private async connect(then: (t: SocketTransport) => void) {
    if (this.busy) return;
    this.busy = true;
    try {
      let t = this.game.transport;
      if (!(t instanceof SocketTransport)) {
        t = await SocketTransport.connect(this.transportEvents(), this.settings.profile);
        this.game.leave();
        this.game.transport = t;
      }
      then(t as SocketTransport);
    } catch (e) { this.toast((e as Error).message); } finally { this.busy = false; }
  }

  private onRoom(r: RoomState) {
    if (r.phase === 'racing') this.enterRace(r);
    const solo = this.game.transport?.solo;
    if (r.phase === 'racing' && this.game.inRace) {
      const mine = r.entrants.find((e) => e.id === this.game.you);
      // Someone who arrives mid-race waits in the lobby.
      if (!mine || mine.slot < 0) { if (this.screen !== 'garage' && this.screen !== 'profile') this.go('lobby'); }
      else if (this.screen !== 'race') this.go('race');
      else if (this.pauseMenu) this.pauseMenu = morph(this.pauseMenu, this.pauseView()) as HTMLElement;
    } else if (r.phase === 'results') {
      if (this.screen === 'race') this.go('results');
      else if (this.screen !== 'results' && this.screen !== 'garage' && this.screen !== 'profile') this.go('lobby');
      this.game.input.enabled = false;
    } else if (!solo && this.screen !== 'garage' && this.screen !== 'profile') this.go('lobby');
  }

  private togglePause() {
    if (this.screen !== 'race') return;
    if (this.pauseMenu) {
      this.dismiss(this.pauseMenu);
      this.pauseMenu = null;
      this.setPaused(false);
      return;
    }
    this.setPaused(true);
    this.pauseMenu = this.pauseView();
    this.root.append(this.pauseMenu);
    this.pauseMenu.querySelector<HTMLElement>('.go')!.focus();
  }
  private pauseView() {
    const g = this.game, room = g.room!, solo = g.transport?.solo, free = !!getTrackDef(room.config.track).free, host = room.hostId === g.you;
    const change = (config: Partial<RoomConfig>) => { if (solo) this.trip = { ...this.trip, ...config }; g.transport?.send({ type: 'config', config }); };
    return h('section', { className: 'panel pause enter' }, h('h2', null, solo ? 'Paused' : 'Menu'), !solo && h('p', null, free ? 'The others drive on while this is open.' : 'The race carries on while this is open.'),
      h('button', { className: 'go', onclick: () => this.togglePause() }, 'Resume'),
      ...(free && host ? this.skyFields(room.config, change) : []),
      this.musicBox(),
      h('div', { className: 'row' },
        solo && !free && h('button', { onclick: () => this.startSolo() }, 'Restart race'),
        !solo && free && host && h('button', { onclick: () => g.transport?.send({ type: 'lobby' }) }, 'Bring everyone back to the room'),
        h('button', { onclick: () => this.askFeedback() }, 'Having an issue?'),
        h('button', { onclick: () => this.exit(!solo ? 'online' : free ? 'ride' : 'solo') }, !solo ? 'Leave room' : free ? 'End drive' : 'Quit race')));
  }
  private setPaused(on: boolean) {
    this.game.paused = on;
    this.game.input.enabled = !on;
    this.game.input.clear();
    if (this.game.transport instanceof SoloTransport) this.game.transport.paused = on;
  }

  private exit(to: Screen) {
    this.dismiss(this.pauseMenu);
    this.pauseMenu = null;
    if (this.screen !== 'race' && this.screen !== 'results') { this.game.leave(); this.go(to); return; }
    this.hud.show(null);
    this.curtain(() => { this.game.leave(); this.go(to); });
  }

  private toast(text: string) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), 4500);
  }
}
