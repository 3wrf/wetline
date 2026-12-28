import type { Profile, ResultRow, RoomConfig, RoomListing, RoomState } from '@shared/net/protocol.ts';
import { defaultConfig } from '@shared/race/room.ts';
import { loadTrack } from '@shared/track/track.ts';
import { getTrackDef, TRACKS } from '@shared/track/tracks.ts';
import { CARS, getCar, PAINTS, type CarSpec } from '@shared/vehicle/cars.ts';
import { Game } from '../core/game.ts';
import { saveSettings, type Settings } from '../core/settings.ts';
import { SocketTransport, SoloTransport, type TransportEvents } from '../net/transport.ts';
import { DEFAULT_GRADE, LUT_PRESETS } from '../render/grade.ts';
import { startingQuality } from '../render/autoQuality.ts';
import type { QualityId } from '../render/quality.ts';
import { h, morph, time } from './dom.ts';
import { Hud } from './hud.ts';
import { TrackMap } from './trackMap.ts';

const topSpeed = (c: CarSpec) => Math.cbrt(c.power / c.drag) * 3.6;
const range = (f: (c: CarSpec) => number) => { const v = CARS.map(f); return [Math.min(...v), Math.max(...v)] as const; };
const STATS: { label: string; value: (c: CarSpec) => number; text: (c: CarSpec) => string }[] = [
  { label: 'Top speed', value: topSpeed, text: (c) => `${Math.round(topSpeed(c))} km/h` },
  { label: 'Power to weight', value: (c) => c.power / c.mass, text: (c) => `${Math.round(c.power / c.mass)} W/kg` },
  { label: 'Tyre grip', value: (c) => c.grip, text: (c) => c.grip.toFixed(2) },
  { label: 'Downforce', value: (c) => c.downforce, text: (c) => `${Math.round(c.downforce * 55.6 ** 2 / 9.81)} kg at 200` },
  { label: 'Braking', value: (c) => c.brakeG, text: (c) => `${c.brakeG.toFixed(2)} g` },
];
type Screen = 'home' | 'garage' | 'solo' | 'online' | 'lobby' | 'settings' | 'race' | 'results';

/** Menus and the flow between them. Holds no race logic. */
export class App {
  private readonly game: Game;
  private readonly hud: Hud;
  private screen: Screen = 'home';
  private back: Screen = 'home';
  private solo: RoomConfig = { ...defaultConfig(), open: false };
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

  constructor(private readonly root: HTMLElement, hudRoot: HTMLElement, canvas: HTMLCanvasElement, private readonly toastEl: HTMLElement, private readonly settings: Settings) {
    this.stage = canvas;
    this.hud = new Hud(hudRoot);
    this.game = new Game(canvas, settings, {
      room: (r) => this.onRoom(r),
      lap: (e, best) => this.hud.lapEvent(e, best),
      results: (rows) => { this.rows = rows; },
      hud: (s) => this.hud.update(s),
      labels: (l) => this.hud.labels(l),
      error: (m) => this.toast(m),
      action: (a) => { if (a === 'pause') this.togglePause(); },
    });
    addEventListener('pointerdown', () => { this.keys = false; this.game.audio.unlock(); });
    addEventListener('click', (e) => { const b = (e.target as Element).closest?.('button'); if (b) this.game.audio.tap(b.classList.contains('go') || b.classList.contains('nav')); });
    addEventListener('keydown', (e) => {
      this.keys = true;
      this.game.audio.unlock();
      // Input marks the key as handled when it opened the menu; acting on it again would close it.
      if (e.key === 'Escape' && !e.defaultPrevented && this.pauseMenu && !this.game.input.enabled) { e.preventDefault(); this.togglePause(); }
      else if (!e.defaultPrevented) this.steer(e);
      if (this.screen === 'garage' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target instanceof HTMLInputElement)) this.stepCar(e.key === 'ArrowRight' ? 1 : -1);
    });
    addEventListener('resize', () => this.frame());
    let dragX: number | null = null;
    canvas.addEventListener('pointerdown', (e) => { if (!this.game.inRace) { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); } });
    canvas.addEventListener('pointermove', (e) => { if (dragX !== null) { this.game.drag -= (e.clientX - dragX) * 0.008; dragX = e.clientX; } });
    canvas.addEventListener('pointerup', () => { dragX = null; });
    this.go('home');
    const code = new URLSearchParams(location.search).get('room');
    if (code) void this.connect((t) => t.send({ type: 'join', code }));
  }

  get debug() { return this.game; }

  private go(s: Screen) {
    clearInterval(this.poll);
    this.screen = s;
    this.pauseMenu = null;
    const views: Record<Screen, () => HTMLElement | null> = {
      home: () => this.home(), garage: () => this.garage(), solo: () => this.soloSetup(), online: () => this.online(), lobby: () => this.lobby(), settings: () => this.settingsView(), race: () => null, results: () => this.results(),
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
        if (this.keys) (next.querySelector<HTMLElement>('.go') ?? next.querySelector<HTMLElement>('.nav, [aria-pressed="true"]'))?.focus({ preventScroll: true });
      }
    }
    this.root.dataset.screen = s;
    this.frame();
    this.hud.show(s === 'race' ? this.game.trackShape : null);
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
    if (this.screen === 'race' && !this.pauseMenu) return;
    const box = this.pauseMenu ?? this.view, at = document.activeElement;
    if (!box || (at instanceof HTMLInputElement && at.type !== 'range' && e.key !== 'Escape')) return;
    if (e.key === 'Escape' && !this.pauseMenu && this.screen !== 'lobby') { box.querySelector<HTMLElement>('.plain')?.click(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), input')], i = all.indexOf(at as HTMLElement), d = e.key === 'ArrowDown' ? 1 : -1;
    all[i < 0 ? 0 : (i + d + all.length) % all.length]?.focus();
    e.preventDefault();
  }

  /** Centre the showroom car in whatever space the current panel leaves. */
  private frame() {
    const panel = { home: 400, garage: 300, solo: 544, online: 544, lobby: 544, settings: 544, race: 0, results: 0 }[this.screen];
    const wide = innerWidth > 900, free = wide ? 1 - panel / innerWidth : 1;
    // Step back until the car fits the free part of the window, then aim so it sits in the middle of it.
    this.game.back = Math.min(1.9, Math.max(1, 1.5 / (free * (innerWidth / innerHeight))));
    this.game.shift = wide ? -(1 - free) * 2.3 * (innerWidth / innerHeight) * this.game.back : 0;
  }

  // --- Screens ---------------------------------------------------------------

  private home() {
    const nav = (label: string, detail: string, f: () => void) => h('button', { className: 'nav', onclick: f }, h('b', null, label), h('span', null, detail));
    return h('section', { className: 'panel home' },
      h('h1', null, 'Wetline'),
      h('nav', null,
        nav('Race', 'Against computer drivers', () => this.go('solo')),
        nav('Online', 'Open a room or join one', () => this.go('online')),
        nav('Garage', getCar(this.settings.profile.car).name, () => this.openGarage()),
        nav('Settings', 'Picture, sound, name', () => this.go('settings'))),
      h('p', { className: 'keys' }, 'W A S D or arrows to drive. Shift boosts, Space is the handbrake, R recovers, C changes camera. Gamepads work too.'));
  }

  private openGarage() { this.back = this.screen; this.go('garage'); }
  private stepCar(d: number) {
    const i = CARS.findIndex((c) => c.id === this.settings.profile.car);
    this.pick({ car: CARS[(i + d + CARS.length) % CARS.length]!.id });
  }
  private pick(p: Partial<Profile>) {
    const prev = this.settings.profile;
    // A new car arrives in its own colour until the driver chooses one.
    if (p.car && prev.paint === getCar(prev.car).defaultColor) p.paint = getCar(p.car).defaultColor;
    this.setProfile({ ...prev, ...p });
    if (p.car) this.game.audio.preview(getCar(p.car));
    this.go('garage');
    this.root.querySelector(`[data-key="${this.settings.profile.car}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
  private setProfile(p: Profile) {
    this.settings.profile = p;
    saveSettings(this.settings);
    this.game.refreshShowroom();
    this.game.transport?.send({ type: 'profile', profile: p });
  }

  private garage() {
    const { car: id, paint } = this.settings.profile, car = getCar(id);
    const choice = (key: string, el: HTMLButtonElement, on: boolean) => { el.dataset.key = key; el.setAttribute('aria-pressed', String(on)); return el; };
    return h('section', { className: 'garage' },
      h('header', null, h('button', { className: 'plain', onclick: () => this.go(this.back) }, this.back === 'lobby' ? 'Back to room' : 'Back'), h('p', null, `All ${CARS.length} cars are unlocked and free.`)),
      h('div', { className: 'panel spec' },
        h('h2', null, car.name), h('p', null, car.blurb),
        h('dl', null, ...STATS.flatMap((s) => {
          const [lo, hi] = range(s.value), f = 0.2 + (0.8 * (s.value(car) - lo)) / (hi - lo);
          return [h('dt', null, s.label), h('dd', null, h('span', { className: 'bar' }, h('i', { style: `transform:scaleX(${f.toFixed(3)})` })), s.text(car))];
        }), h('dt', null, 'Drive'), h('dd', null, `${car.drivetrain}, ${car.cylinders ? `${car.cylinders} cylinders` : 'electric'}, ${car.mass} kg`)),
        h('div', { className: 'paints', role: 'group', aria: { label: 'Paint colour' } },
          ...[...new Set([car.defaultColor, ...PAINTS])].map((c) => choice(c, h('button', { style: `background:${c}`, title: c, aria: { label: `Paint ${c}` }, onclick: () => this.pick({ paint: c }) }), c === paint)),
          h('input', { type: 'color', value: paint, title: 'Any colour', aria: { label: 'Any colour' }, onchange: (e) => this.pick({ paint: (e.target as HTMLInputElement).value }) }))),
      h('div', { className: 'cars', role: 'group', aria: { label: 'Cars' } },
        ...CARS.map((c) => choice(c.id, h('button', { onclick: () => this.pick({ car: c.id }) }, h('b', null, c.name), h('span', null, c.drivetrain)), c.id === id))));
  }

  /** Track, laps and opponents. Shared by solo setup and the online lobby. */
  private configForm(c: RoomConfig, change: (p: Partial<RoomConfig>) => void, editable: boolean) {
    const def = getTrackDef(c.track);
    const pick = <T,>(label: string, options: [string, T][], value: T, set: (v: T) => void) => h('div', { className: 'field' }, h('span', null, label),
      h('div', { className: 'seg', role: 'group', aria: { label } }, ...options.map(([text, v]) => h('button', { disabled: !editable, aria: { pressed: String(v === value) }, onclick: () => set(v) }, text))));
    return h('div', { className: 'config' },
      h('div', { className: 'tracks', role: 'group', aria: { label: 'Track' } }, ...TRACKS.map((t) => h('button', { disabled: !editable, aria: { pressed: String(t.id === c.track) }, onclick: () => change({ track: t.id }) },
        new TrackMap(loadTrack(t.id)).el as unknown as HTMLElement, h('b', null, t.name), h('span', null, `${(loadTrack(t.id).length / 1000).toFixed(1)} km`)))),
      h('p', null, def.blurb),
      pick('Laps', [['1', 1], ['3', 3], ['5', 5], ['10', 10]], c.laps, (laps) => change({ laps })),
      pick('Computer drivers', [['None', 0], ['3', 3], ['5', 5], ['7', 7]], c.bots, (bots) => change({ bots })),
      c.bots > 0 && pick('Their pace', [['Relaxed', 0.15], ['Steady', 0.5], ['Quick', 1]], c.botSkill, (botSkill) => change({ botSkill })));
  }

  private soloSetup() {
    const change = (p: Partial<RoomConfig>) => { this.solo = { ...this.solo, ...p }; this.go('solo'); if (p.track) this.curtain(() => this.game.loadWorld(this.solo.track)); };
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, 'Race'),
      this.configForm(this.solo, change, true), h('button', { className: 'go', onclick: () => this.startSolo() }, 'Start race'));
  }

  private startSolo() {
    this.dismiss(this.pauseMenu);
    this.dismiss(this.view);
    this.view = null;
    this.curtain(() => {
      this.game.leave();
      const t = new SoloTransport(this.transportEvents(), this.settings.profile, this.solo);
      this.game.transport = t;
      t.send({ type: 'start' });
    });
  }

  private online() {
    const code = h('input', { placeholder: 'Code', maxLength: 4, autocomplete: 'off', spellcheck: false, className: 'code', aria: { label: 'Room code' } });
    const join = () => { const v = this.root.querySelector<HTMLInputElement>('.code')?.value.trim(); if (v) void this.connect((t) => t.send({ type: 'join', code: v })); };
    code.onkeydown = (e) => { if (e.key === 'Enter') join(); };
    return h('section', { className: 'panel wide' }, h('button', { className: 'plain', onclick: () => this.go('home') }, 'Back'), h('h2', null, 'Online'),
      this.nameField(),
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
      h('b', null, r.host || r.code), h('span', null, getTrackDef(r.track).name), h('span', null, `${r.laps} laps`), h('span', null, `${r.players} of ${r.capacity}`), h('span', null, r.phase === 'racing' ? 'Racing' : 'Waiting')))
      : [h('p', null, 'No rooms yet. Open one and share its code.')]));
  }

  private nameField() {
    return h('label', { className: 'field' }, h('span', null, 'Driver name'), h('input', { value: this.settings.profile.name, maxLength: 16, onchange: (e) => {
      const el = e.target as HTMLInputElement;
      this.setProfile({ ...this.settings.profile, name: el.value.trim().slice(0, 16) || 'Driver' });
      el.value = this.settings.profile.name;
    } }));
  }

  private lobby() {
    const room = this.game.room!, host = room.hostId === this.game.you, me = room.entrants.find((e) => e.id === this.game.you);
    const humans = room.entrants.filter((e) => !e.bot), send = this.game.transport!;
    const waiting = humans.filter((e) => e.id !== room.hostId && !e.ready).length;
    return h('section', { className: 'panel wide lobby' },
      h('button', { className: 'plain', onclick: () => this.exit('online') }, 'Leave room'),
      h('div', { className: 'row' }, h('h2', null, 'Room ', h('code', null, room.code)), h('button', { onclick: () => void this.copyInvite(room.code) }, 'Copy invite link')),
      h('ul', { className: 'drivers' }, ...humans.map((e) => h('li', null, h('i', { style: `background:${e.paint}` }), h('b', null, e.name), h('span', null, getCar(e.car).name), h('em', null, e.id === room.hostId ? 'Host' : room.phase === 'racing' ? 'Racing' : e.ready ? 'Ready' : 'Not ready')))),
      this.configForm(room.config, (config) => send.send({ type: 'config', config }), host && room.phase !== 'racing'),
      h('div', { className: 'row' },
        room.phase === 'racing' ? h('p', null, 'A race is running. You join the next one.')
          : host ? h('button', { className: 'go', onclick: () => send.send({ type: 'start' }) }, 'Start race')
            : h('button', { className: 'go', onclick: () => send.send({ type: 'ready', ready: !me?.ready }) }, me?.ready ? 'Not ready' : 'Ready'),
        h('button', { onclick: () => this.openGarage() }, 'Change car'),
        host && room.phase === 'lobby' && waiting > 0 && h('p', null, `Waiting on ${waiting}`),
        !host && room.phase === 'lobby' && h('p', null, 'The host starts the race.')));
  }

  private async copyInvite(code: string) {
    const url = new URL(location.href);
    url.search = `?room=${code}`;
    try { await navigator.clipboard.writeText(url.href); this.toast('Invite link copied'); } catch { this.toast(`Share the code ${code}`); }
  }

  private results() {
    const room = this.game.room, host = room?.hostId === this.game.you, solo = this.game.transport?.solo, win = this.rows[0]?.timeMs ?? 0;
    const place = this.rows.findIndex((r) => r.id === this.game.you) + 1;
    return h('section', { className: 'panel results' }, h('h2', null, place === 1 ? 'You won' : place ? `You finished ${place}${['th', 'st', 'nd', 'rd'][place] ?? 'th'}` : 'Race over'),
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
      this.nameField(),
      slider('Volume', 0, 1, () => s.volume, (v) => { s.volume = v; this.game.audio.setVolume(v); }, pct),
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
      h('button', { onclick: () => { s.grade = { ...DEFAULT_GRADE }; save(); this.go('settings'); } }, 'Reset colour grade'));
  }

  // --- Connection and race flow ------------------------------------------------

  private transportEvents(): TransportEvents {
    return {
      message: (m) => this.game.onMessage(m), snapshot: (s) => this.game.onSnapshot(s),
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
    const solo = this.game.transport?.solo;
    if (r.phase === 'racing' && this.game.inRace) {
      const mine = r.entrants.find((e) => e.id === this.game.you);
      // Someone who arrives mid-race waits in the lobby.
      if (!mine || mine.slot < 0) { if (this.screen !== 'garage') this.go('lobby'); }
      else if (this.screen !== 'race') this.go('race');
    } else if (r.phase === 'results') {
      if (this.screen === 'race') this.go('results');
      else if (this.screen !== 'results' && this.screen !== 'garage') this.go('lobby');
      this.game.input.enabled = false;
    } else if (!solo && this.screen !== 'garage') this.go('lobby');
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
    const solo = this.game.transport?.solo;
    const resume = h('button', { className: 'go', onclick: () => this.togglePause() }, 'Resume');
    this.pauseMenu = h('section', { className: 'panel pause enter' }, h('h2', null, solo ? 'Paused' : 'Menu'), !solo && h('p', null, 'The race carries on while this is open.'), resume,
      solo && h('button', { onclick: () => this.startSolo() }, 'Restart race'), h('button', { onclick: () => this.exit(solo ? 'solo' : 'online') }, solo ? 'Quit race' : 'Leave room'));
    this.root.append(this.pauseMenu);
    resume.focus();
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
