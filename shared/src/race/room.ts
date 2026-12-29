import { COUNTDOWN_MS, FINISH_GRACE_MS, MAX_PLAYERS, PHYSICS_DT, SNAPSHOT_HZ } from '../constants.ts';
import { clamp, mulberry32 } from '../math.ts';
import { FLAG, RIDE_TIMES, type ClientMessage, type Entrant, type NetCar, type Phase, type Profile, type ResultRow, type RoomConfig, type RoomListing, type RoomState, type ServerMessage, type Snapshot } from '../net/protocol.ts';
import { loadTrack, type Track, type TrackPoint } from '../track/track.ts';
import { getTrackDef, isTrackId, SEASONS, TRACKS } from '../track/tracks.ts';
import { cleanBuild, randomBuild } from '../vehicle/build.ts';
import { CARS, getCar, isCarId } from '../vehicle/cars.ts';
import { collideCar, createCarState, stepCar, type CarInput, type CarState, type Obstacle } from '../vehicle/physics.ts';
import { Driver, DRIVER_NAMES } from './driver.ts';
import { Progress } from './progress.ts';

/** Where a room sends its output. A WebSocket online, a direct call when playing solo. */
export interface RoomSink {
  control(msg: ServerMessage): void;
  snapshot(s: Snapshot): void;
}

interface Racer {
  entrant: Entrant;
  net: NetCar;
  progress: Progress;
  hint: number;
  bot: { state: CarState; driver: Driver; input: CarInput } | null;
}

const RACE_LIMIT_MS = 20 * 60_000;
/** Faster than any car here can go, so honest players never trip it. */
const MAX_SPEED = 125;
const MOVE_SLACK = 5;

export const defaultConfig = (): RoomConfig => ({ track: TRACKS[0]!.id, laps: 3, bots: 3, botSkill: 0.5, open: true, time: 'auto', season: 'auto' });

export function cleanProfile(p: unknown): Profile {
  const r = (p ?? {}) as Partial<Profile>;
  const name = typeof r.name === 'string' ? r.name.replace(/[\p{C}<>]/gu, '').trim().slice(0, 16) : '';
  const car = isCarId(r.car) ? r.car : CARS[0]!.id;
  return { name: name || 'Driver', car, build: cleanBuild(car, r.build) };
}

/**
 * The authority for one race: membership, lights, laps, results, computer
 * drivers and movement checks. It knows nothing about sockets, which is what
 * lets solo play run this exact class inside the browser.
 */
export class Room {
  phase: Phase = 'lobby';
  config = defaultConfig();
  startAt = 0;
  /** Told once at the end of every race, after the players have been. */
  onResults: ((rows: ResultRow[]) => void) | null = null;
  hostId = 0;
  private readonly members = new Map<number, { sink: RoomSink; entrant: Entrant }>();
  private racers = new Map<number, Racer>();
  private track: Track = loadTrack(this.config.track);
  private nextId = 1;
  private graceUntil = 0;
  private simClock = 0;
  private lastSnapshot = 0;
  private readonly tp: TrackPoint = { index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 1, grade: 0, curvature: 0 };
  private readonly random: () => number;

  constructor(readonly code: string, private readonly now: () => number, seed = Math.random() * 2 ** 32) {
    this.random = mulberry32(seed);
  }

  get size() { return this.members.size; }
  /** Driving for its own sake: nobody wins, it never ends, and friends can turn up at any time. */
  get free() { return !!getTrackDef(this.config.track).free; }
  get full() { return this.members.size >= MAX_PLAYERS; }

  listing(): RoomListing {
    return {
      code: this.code, track: this.config.track, laps: this.config.laps, players: this.size, capacity: MAX_PLAYERS,
      phase: this.phase, host: this.members.get(this.hostId)?.entrant.name ?? '',
    };
  }

  add(sink: RoomSink, profile: Profile, who?: Entrant['who']): number {
    while (this.members.has(this.nextId) || this.racers.has(this.nextId)) this.nextId = (this.nextId % 250) + 1;
    const id = this.nextId;
    this.nextId = (this.nextId % 250) + 1;
    this.members.set(id, { sink, entrant: { id, ...cleanProfile(profile), bot: false, ready: false, slot: -1, ...(who && { who }) } });
    if (!this.hostId) this.hostId = id;
    if (this.phase === 'racing' && this.free) this.pull(this.members.get(id)!.entrant);
    sink.control({ type: 'joined', you: id });
    this.sendRoom();
    return id;
  }

  remove(id: number) {
    if (!this.members.delete(id)) return;
    this.racers.delete(id);
    if (this.hostId === id) this.hostId = this.members.keys().next().value ?? 0;
    this.sendRoom();
  }

  handle(id: number, msg: ClientMessage) {
    const m = this.members.get(id);
    if (!m) return;
    const host = id === this.hostId;
    switch (msg.type) {
      case 'profile':
        // A car cannot change under a race that is already running.
        if (this.phase === 'racing') return;
        Object.assign(m.entrant, cleanProfile(msg.profile));
        return this.sendRoom();
      case 'ready':
        m.entrant.ready = !!msg.ready;
        return this.sendRoom();
      case 'config':
        if (!host) return;
        // The hour and the season may change during a ride; nothing else may.
        if (this.phase === 'racing') { if (!this.free) return; this.applyConfig({ time: msg.config?.time, season: msg.config?.season }); return this.sendRoom(); }
        this.applyConfig(msg.config);
        return this.sendRoom();
      case 'start':
        if (host && this.phase !== 'racing') this.start();
        return;
      case 'lobby':
        if (host && (this.phase === 'results' || (this.phase === 'racing' && this.free))) this.toLobby();
        return;
    }
  }

  applyConfig(c: Partial<RoomConfig> | undefined) {
    if (!c || typeof c !== 'object') return;
    const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : d);
    this.config = {
      track: isTrackId(c.track) ? c.track : this.config.track,
      laps: int(c.laps, 1, 20, this.config.laps),
      bots: int(c.bots, 0, MAX_PLAYERS - 1, this.config.bots),
      botSkill: typeof c.botSkill === 'number' && Number.isFinite(c.botSkill) ? clamp(c.botSkill, 0, 1) : this.config.botSkill,
      open: typeof c.open === 'boolean' ? c.open : this.config.open,
      time: RIDE_TIMES.find((t) => t === c.time) ?? this.config.time,
      season: c.season === 'auto' ? 'auto' : SEASONS.find((x) => x === c.season) ?? this.config.season,
    };
  }

  private start() {
    this.track = loadTrack(this.config.track);
    this.racers = new Map();
    const humans = [...this.members.values()].map((m) => m.entrant);
    for (let i = humans.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [humans[i], humans[j]] = [humans[j]!, humans[i]!];
    }
    const botCount = this.free ? 0 : Math.min(this.config.bots, MAX_PLAYERS - humans.length);
    const nameOffset = Math.floor(this.random() * DRIVER_NAMES.length);
    // Computer drivers take the front of the grid, so players start with someone to chase.
    for (let i = 0; i < botCount; i++) {
      while (this.members.has(this.nextId) || this.racers.has(this.nextId)) this.nextId = (this.nextId % 250) + 1;
      const spec = CARS[Math.floor(this.random() * CARS.length)]!;
      this.enter({
        id: this.nextId, name: DRIVER_NAMES[(nameOffset + i) % DRIVER_NAMES.length]!, car: spec.id,
        build: randomBuild(spec.id, this.random), bot: true, ready: true, slot: i,
      });
    }
    humans.forEach((e, i) => { e.slot = botCount + i; e.ready = false; this.enter(e); });
    this.phase = 'racing';
    this.graceUntil = 0;
    this.startAt = this.now() + (this.free ? 1200 : COUNTDOWN_MS);
    this.simClock = this.now();
    this.sendRoom();
  }

  /** Join a ride that is already under way, on the first free place at its start. */
  private pull(e: Entrant) {
    const taken = new Set([...this.racers.values()].map((r) => r.entrant.slot));
    for (e.slot = 0; taken.has(e.slot);) e.slot++;
    this.enter(e);
  }

  private enter(entrant: Entrant) {
    const g = this.track.gridSlot(entrant.slot);
    const progress = new Progress(this.track, this.free ? Infinity : this.config.laps);
    progress.reset(this.track.locate(g.x, g.z, g.index, this.tp).s);
    const net: NetCar = { id: entrant.id, t: this.now(), x: g.x, z: g.z, yaw: g.yaw, vf: 0, vl: 0, yawRate: 0, steer: 0, slip: 0, flags: 0, distance: progress.distance };
    let bot: Racer['bot'] = null;
    if (entrant.bot) {
      const state = createCarState(g.x, g.y, g.z, g.yaw);
      state.hint = g.index;
      const skill = clamp(this.config.botSkill + (this.random() - 0.5) * 0.25, 0, 1);
      bot = { state, driver: new Driver(this.track, getCar(entrant.car), skill), input: { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false } };
    }
    this.racers.set(entrant.id, { entrant, net, progress, hint: g.index, bot });
  }

  /** A driver's level or picture has changed. */
  setWho(id: number, who: NonNullable<Entrant['who']>) { const m = this.members.get(id); if (m) m.entrant.who = who; }

  private toLobby() {
    this.phase = 'lobby';
    this.racers.clear();
    for (const m of this.members.values()) { m.entrant.slot = -1; m.entrant.ready = false; }
    this.sendRoom();
  }

  /** A player's report of their own car. Checked, never trusted outright. */
  receiveState(id: number, s: NetCar) {
    const r = this.racers.get(id);
    if (!r || r.bot || this.phase === 'lobby') return;
    const now = this.now();
    if (![s.t, s.x, s.z, s.yaw, s.vf, s.vl, s.yawRate].every(Number.isFinite)) return;
    const t = clamp(s.t, now - 1000, now + 30);
    if (t <= r.net.t) return;
    const moved = Math.hypot(s.x - r.net.x, s.z - r.net.z);
    const allowed = t < this.startAt ? 1.5 : (MAX_SPEED * (t - Math.max(r.net.t, this.startAt))) / 1000 + MOVE_SLACK;
    this.track.locate(s.x, s.z, r.hint, this.tp);
    if (moved > allowed || Math.abs(this.tp.lateral) > this.track.limitAt(this.tp.s) + 2) {
      this.members.get(id)?.sink.control({ type: 'correct', x: r.net.x, z: r.net.z, yaw: r.net.yaw });
      return;
    }
    r.hint = this.tp.index;
    r.net = { ...s, id, t, distance: r.net.distance, flags: s.flags & ~FLAG.finished };
    this.advance(r, this.tp.s, t);
  }

  private advance(r: Racer, s: number, t: number) {
    const ev = r.progress.update(s, t - this.startAt);
    r.net.distance = r.progress.distance;
    if (r.progress.finished) r.net.flags |= FLAG.finished;
    if (!ev || this.phase !== 'racing' || this.free) return;
    this.broadcast({ type: 'lap', id: r.entrant.id, event: ev, bestLapMs: r.progress.bestLapMs });
    if (ev.type === 'finish' && !r.bot && !this.graceUntil) this.graceUntil = this.now() + FINISH_GRACE_MS;
  }

  /** Call often. Runs however many fixed physics steps are due. */
  tick() {
    if (this.phase === 'lobby') return;
    const now = this.now();
    // After a stall, skip ahead rather than spiral trying to catch up.
    if (now - this.simClock > 250) this.simClock = now - 250;
    const stepMs = PHYSICS_DT * 1000;
    while (this.simClock + stepMs <= now) {
      this.simClock += stepMs;
      this.stepBots(this.simClock);
    }
    if (now - this.lastSnapshot >= 1000 / SNAPSHOT_HZ - 1) {
      this.lastSnapshot = now;
      const snap: Snapshot = { now, cars: [...this.racers.values()].map((r) => r.net) };
      for (const m of this.members.values()) m.sink.snapshot(snap);
    }
    if (this.phase === 'racing' && !this.free) {
      const humans = [...this.racers.values()].filter((r) => !r.bot);
      const done = humans.every((r) => r.progress.finished);
      if (done || (this.graceUntil && now > this.graceUntil) || now - this.startAt > RACE_LIMIT_MS) this.finish();
    }
  }

  private stepBots(t: number) {
    if (t < this.startAt) {
      for (const r of this.racers.values()) if (r.bot) r.net.t = t;
      return;
    }
    const all = [...this.racers.values()];
    for (const r of all) {
      if (!r.bot) continue;
      const { state, driver, input } = r.bot;
      const others: Obstacle[] = [];
      for (const o of all) if (o !== r) others.push(o.net);
      driver.drive(state, others, PHYSICS_DT, input);
      if (r.progress.finished) { input.throttle *= 0.5; input.boost = false; }
      stepCar(state, getCar(r.entrant.car), input, this.track, PHYSICS_DT);
      for (const o of others) collideCar(state, o);
      r.net = {
        id: r.entrant.id, t, x: state.x, z: state.z, yaw: state.yaw, vf: state.vf, vl: state.vl, yawRate: state.yawRate,
        steer: state.steer, slip: Math.max(state.slipR, state.slipF * 0.6), distance: r.net.distance,
        flags: (state.braking ? FLAG.brake : 0) | (state.boosting ? FLAG.boost : 0) | (state.offRoad ? FLAG.offRoad : 0),
      };
      this.advance(r, this.track.locate(state.x, state.z, state.hint, this.tp).s, t);
    }
  }

  private finish() {
    this.phase = 'results';
    const rows: ResultRow[] = [...this.racers.values()]
      .sort((a, b) => (a.progress.finished && b.progress.finished ? a.progress.finishMs - b.progress.finishMs : a.progress.finished ? -1 : b.progress.finished ? 1 : b.progress.distance - a.progress.distance))
      .map((r) => ({
        id: r.entrant.id, name: r.entrant.name, car: r.entrant.car, bot: r.entrant.bot,
        timeMs: r.progress.finished ? r.progress.finishMs : 0, bestLapMs: r.progress.bestLapMs, laps: r.progress.laps,
      }));
    this.broadcast({ type: 'results', rows });
    this.onResults?.(rows);
    this.sendRoom();
  }

  state(): RoomState {
    const humans = [...this.members.values()].map((m) => m.entrant);
    const bots = [...this.racers.values()].filter((r) => r.bot).map((r) => r.entrant);
    return { code: this.code, hostId: this.hostId, phase: this.phase, config: this.config, entrants: [...humans, ...bots].map((e) => ({ ...e })), startAt: this.startAt };
  }
  private sendRoom() { this.broadcast({ type: 'room', room: this.state() }); }
  private broadcast(msg: ServerMessage) { for (const m of this.members.values()) m.sink.control(msg); }
}
