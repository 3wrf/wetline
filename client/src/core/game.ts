import * as THREE from 'three';
import { CLIENT_SEND_HZ, PHYSICS_DT } from '@shared/constants.ts';
import { clamp, damp, lerp, wrapAngle } from '@shared/math.ts';
import { FLAG, type NetCar, type ResultRow, type RoomConfig, type RoomState, type ServerMessage, type Snapshot } from '@shared/net/protocol.ts';
import { Driver } from '@shared/race/driver.ts';
import { Progress, type LapEvent } from '@shared/race/progress.ts';
import { loadTrack, type Track, type TrackPoint } from '@shared/track/track.ts';
import { type Build, tunedSpec } from '@shared/vehicle/build.ts';
import { type CarSpec, getCar } from '@shared/vehicle/cars.ts';
import { collideCar, createCarState, NO_INPUT, stepCar, worldVelocity, type CarInput, type CarState } from '@shared/vehicle/physics.ts';
import { Audio } from '../audio/audio.ts';
import { RemoteCar } from '../net/remoteCar.ts';
import type { Transport } from '../net/transport.ts';
import { AutoQuality, startingQuality } from '../render/autoQuality.ts';
import { G, MAX_HEADLIGHTS } from '../render/globals.ts';
import { picture } from '../render/thumbnail.ts';
import { Pipeline } from '../render/pipeline.ts';
import { prebuildCars } from '../vehicle/carBody.ts';
import { CarView, type CarPose } from '../vehicle/carView.ts';
import { mirrorMat } from '../vehicle/carMaterials.ts';
import { shade } from '../vehicle/shade.ts';
import type { DashState } from '../vehicle/dash.ts';
import { Effects } from '../vehicle/effects.ts';
import { World } from '../world/world.ts';
import { Input, type Action } from './input.ts';
import { RaceCamera, type CameraSubject } from './raceCamera.ts';
import { DRIVING, saveSettings, type Settings } from './settings.ts';

export interface Standing { id: number; name: string; you: boolean; gapM: number; finished: boolean }
export interface HudState {
  speedKmh: number; gear: number; rpm: number; redline: number; boost: number; boosting: boolean;
  position: number; total: number; lap: number; laps: number; lapMs: number; bestMs: number; lastMs: number;
  countdown: number; wrongWay: boolean; finished: boolean; standings: Standing[];
  cars: { x: number; z: number; you: boolean }[]; rtt: number; ownSpeed: number;
  /** Red start lights showing, 0 to 5, and whether they have just gone out. */
  lights: number; go: boolean;
  /** Driving for pleasure: nothing is being counted. */
  free: boolean;
  /** Coming into a corner too fast: 1 for a left, -1 for a right, 0 when the speed is fine. */
  corner: number;
}
export interface GameEvents {
  room(room: RoomState, you: number): void;
  lap(e: LapEvent, best: boolean): void;
  results(rows: ResultRow[], you: number): void;
  hud(h: HudState): void;
  labels(list: { id: number; name: string; x: number; y: number; scale: number }[]): void;
  error(message: string): void;
  action(a: Action): void;
}
interface Remote { car: RemoteCar; view: CarView; name: string; bot: boolean; pose: CarPose }
const point = (): TrackPoint => ({ index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 1, grade: 0, curvature: 0 });

/** Owns the frame loop and joins simulation, network, rendering and sound. */
export class Game {
  readonly pipeline: Pipeline;
  readonly input: Input;
  readonly audio = new Audio();
  readonly camera = new RaceCamera();
  /** Showroom framing, set by menus. */
  shift = 0;
  back = 1;
  drag = 0;
  /** Which part of the car the garage is working on. */
  focus = 'car';
  /** Shown on the car's own screen. */
  nowPlaying = '';
  paused = false;
  /** A car to show instead of the driver's own: from someone's profile, or one so far seen only as a black shape edged in `neon`. */
  onStage: { car: string; build: Build; neon?: string } | null = null;
  private unshade: (() => void) | null = null;
  room: RoomState | null = null;
  you = 0;
  transport: Transport | null = null;

  private world!: World;
  private track!: Track;
  private effects = new Effects();
  private showCar: CarView | null = null;
  private view: CarView | null = null;
  private car: CarState = createCarState();
  private prev = { x: 0, z: 0, yaw: 0 };
  private progress: Progress | null = null;
  private coolDown: Driver | null = null;
  /** Safe corner speeds for this car on this track, for the braking help. */
  private pace: Float32Array | null = null;
  /** The driver's own car as they tuned it. */
  private tuned: CarSpec | null = null;
  /** The circuit as a few hundred points, for the map in the car. */
  private outline: { x: number; z: number }[] = [];
  private readonly controls: CarInput = { ...NO_INPUT };
  private readonly remotes = new Map<number, Remote>();
  private racing = false;
  private accumulator = 0;
  private sendAt = 0;
  private hudAt = 0;
  private lit = -1;
  private last = performance.now();
  private readonly tp = point();
  private readonly vec = new THREE.Vector3();
  private frames = 0;
  /** Detail dropped mid-race: the world itself is rebuilt to match once the race is over. */
  private stale = false;
  /** How far the menu car still has to roll before it stops on its mark, in metres. */
  private arrive = 0;
  private readonly auto = new AutoQuality();

  constructor(canvas: HTMLCanvasElement, private readonly settings: Settings, private readonly events: GameEvents) {
    this.pipeline = new Pipeline(canvas, settings.quality);
    if (settings.autoQuality) { settings.quality = startingQuality(this.pipeline.gpu); this.pipeline.setQuality(settings.quality); }
    this.pipeline.grade.apply(settings.grade);
    this.audio.setVolume(settings.volume);
    this.camera.mode = settings.view;
    this.input = new Input((a) => {
      if (a === 'camera') { settings.view = this.camera.next(); saveSettings(settings); }
      else if (a === 'reset') this.recover();
      events.action(a);
    });
    this.camera.confine = (p) => {
      const at = this.track.locate(p.x, p.z, this.racing ? this.car.hint : -1, point()), max = this.track.limitAt(at.s) - (this.racing ? 0.35 : 0.9);
      const over = at.lateral - clamp(at.lateral, -max, max);
      p.x -= at.tz * over;
      p.z += at.tx * over;
      if (this.track.def.free) p.y = Math.max(p.y, this.track.ground(p.x, p.z, at, this.land).y + 0.5);
    };
    addEventListener('resize', () => this.pipeline.resize());
    this.loadWorld('harrow');
    this.refreshShowroom();
    prebuildCars(settings.profile.car);
    requestAnimationFrame(this.frame);
  }

  get inRace() { return this.racing; }

  loadWorld(id: string, force = false) {
    const track = loadTrack(id);
    if (this.world && this.track === track && !force) return;
    this.world?.dispose();
    this.track = track;
    this.outline = Array.from({ length: Math.floor(track.length / 12) }, (_, i) => track.at(i * 12, 0));
    this.world = new World(this.pipeline.renderer, track, this.pipeline.quality);
    this.world.scene.add(this.effects.group);
    this.audio.setSpace(track.def.urban);
    this.pipeline.grade.baseExposure = this.world.sky.exposure;
    for (const v of [this.showCar, this.view, ...[...this.remotes.values()].map((r) => r.view)]) if (v) this.world.scene.add(v.group);
    this.lit = -1;
  }

  applyQuality() {
    this.stale = false;
    this.pipeline.setQuality(this.settings.quality);
    this.auto.reset();
    this.loadWorld(this.track.def.id, true);
  }

  /** Put the chosen car and colour on the menu's turntable. */
  private showTrail = '';
  private flameFor = 0;
  refreshShowroom() {
    const { car, build, neon = '' }: { car: string; build: Build; neon?: string } = this.onStage ?? this.settings.profile, spec = getCar(car);
    this.unshade?.(); this.unshade = null;
    if (this.showCar?.spec.id !== spec.id) {
      if (this.showCar) { this.world.scene.remove(this.showCar.group); this.showCar.dispose(); this.arrive = 3.2; }
      this.showCar = new CarView(spec, build);
      this.world.scene.add(this.showCar.group);
    } else {
      // Picking a colour for the boost flame lights it, so it can be seen.
      if (this.showTrail && build.trail !== this.showTrail) { this.flameFor = 2.6; this.camera.turnTo(2.65); }
      this.showCar.setBuild(build);
    }
    this.showTrail = build.trail;
    if (neon) this.unshade = shade(this.showCar.group, neon);
    this.showCar.group.visible = !this.racing;
  }

  // --- Network events -------------------------------------------------------

  onMessage(m: ServerMessage) {
    switch (m.type) {
      case 'joined': this.you = m.you; break;
      case 'room': {
        const was = this.room;
        this.room = m.room;
        // A new lights-out time means a new race, including a restart straight from the results.
        if (m.room.phase === 'racing' && (was?.phase !== 'racing' || was.startAt !== m.room.startAt)) this.beginRace(m.room);
        if (m.room.phase === 'lobby') {
          if (this.racing) this.endRace();
          this.loadWorld(m.room.config.track);
        }
        for (const id of [...this.remotes.keys()]) if (!m.room.entrants.some((e) => e.id === id)) this.dropRemote(id);
        this.events.room(m.room, this.you);
        break;
      }
      case 'lap':
        if (m.id === this.you) {
          this.events.lap(m.event, m.event.type !== 'sector' && m.event.timeMs <= m.bestLapMs + 0.5);
          if (m.event.type === 'finish') this.coolDown = new Driver(this.track, this.tuned!, 0);
          if (m.event.type !== 'sector') this.audio.beep(1320, 0.18, 0.12);
        }
        break;
      case 'results': this.events.results(m.rows, this.you); break;
      case 'correct':
        Object.assign(this.car, { x: m.x, z: m.z, yaw: m.yaw, vf: 0, vl: 0, yawRate: 0 });
        this.prev = { x: m.x, z: m.z, yaw: m.yaw };
        break;
      case 'error': this.events.error(m.message); break;
    }
  }

  onSnapshot(s: Snapshot) {
    if (!this.room || !this.transport) return;
    const now = this.transport.now();
    for (const c of s.cars) {
      if (c.id === this.you && this.racing && this.view) continue;
      let r = this.remotes.get(c.id);
      if (!r) {
        const e = this.room.entrants.find((x) => x.id === c.id);
        if (!e || !this.racing) continue;
        r = { car: new RemoteCar(c), view: new CarView(getCar(e.car), e.build), name: e.name, bot: e.bot, pose: { x: 0, y: 0, z: 0, yaw: 0, grade: 0, vf: 0, vl: 0, yawRate: 0, steer: 0, braking: false, boosting: false } };
        this.world.scene.add(r.view.group);
        this.remotes.set(c.id, r);
      }
      r.car.receive(c, now);
    }
  }

  private dropRemote(id: number) {
    const r = this.remotes.get(id);
    if (!r) return;
    r.view.group.removeFromParent();
    r.view.dispose();
    this.remotes.delete(id);
  }

  private beginRace(room: RoomState) {
    this.endRace();
    this.loadWorld(room.config.track);
    this.racing = true;
    this.paused = false;
    this.refreshShowroom();
    const me = room.entrants.find((e) => e.id === this.you);
    if (me && me.slot >= 0) {
      const g = this.track.gridSlot(me.slot), spec = (this.tuned = tunedSpec(getCar(me.car), me.build));
      this.car = createCarState(g.x, g.y, g.z, g.yaw);
      this.car.hint = g.index;
      this.prev = { x: g.x, z: g.z, yaw: g.yaw };
      this.view = new CarView(getCar(me.car), me.build);
      this.world.scene.add(this.view.group);
      this.progress = new Progress(this.track, this.track.def.free ? Infinity : room.config.laps);
      this.progress.reset(this.track.locate(g.x, g.z, g.index, this.tp).s);
      this.pace = this.track.speedProfile(spec, 0.86);
      this.audio.setCar(spec);
      this.camera.snap(this.subject());
      this.input.clear();
      this.input.enabled = true;
    }
    this.accumulator = 0;
    this.lit = -1;
  }

  private endRace() {
    this.sitIn(null);
    this.racing = false;
    for (const id of [...this.remotes.keys()]) this.dropRemote(id);
    if (this.view) { this.view.group.removeFromParent(); this.view.dispose(); }
    this.view = null;
    this.progress = null;
    this.coolDown = null;
    this.input.enabled = false;
    this.refreshShowroom();
    this.world.setStartLights(0, false);
    if (this.stale) this.applyQuality();
  }

  /** Drop the room and return to the showroom. */
  leave() {
    this.transport?.close();
    this.transport = null;
    this.room = null;
    this.endRace();
  }

  /** Put a stranded car back on the road where it is, stationary. */
  private recover() {
    if (!this.view || !this.transport || !this.room || this.coolDown || this.transport.now() < this.room.startAt) return;
    this.track.locate(this.car.x, this.car.z, this.car.hint, this.tp);
    const lat = clamp(this.tp.lateral, 2 - this.track.halfWidth, this.track.halfWidth - 2), p = this.track.at(this.tp.s, lat);
    Object.assign(this.car, { x: p.x, z: p.z, yaw: p.yaw, vf: 0, vl: 0, yawRate: 0, gear: 0, steer: 0, wheel: 0 });
    this.prev = { x: p.x, z: p.z, yaw: p.yaw };
  }

  // --- Frame ----------------------------------------------------------------

  private readonly frame = (t: number) => {
    requestAnimationFrame(this.frame);
    const ms = t - this.last, dt = Math.min(0.1, Math.max(0, ms / 1000));
    this.last = t;
    this.step(dt);
    // A hidden tab is throttled by the browser; those gaps say nothing about the GPU.
    if (!this.settings.autoQuality || document.hidden || ms > 2500) return;
    const step = this.auto.frame(ms, this.pipeline.scale, this.settings.quality, !this.racing);
    if (step && 'scale' in step) this.pipeline.setScale(step.scale);
    else if (step) {
      this.settings.quality = step.quality;
      // Rebuilding the world mid-race would hitch, so there only the picture passes change.
      if (this.racing) { this.pipeline.setQuality(step.quality); this.auto.reset(); this.stale = true; } else this.applyQuality();
    }
  };

  /** Hour and season shown in the menu before a ride has begun. */
  ride: Pick<RoomConfig, 'time' | 'season'> = { time: 'auto', season: 'auto' };
  private get rideTime() { return this.racing && this.transport && this.room ? this.transport.now() - this.room.startAt : 0; }
  private readonly land = { y: 0, dx: 0, dz: 0 };
  /** Eyes opening up in the dark of the tunnel, then dazzled for a moment on the way out. */
  private adapted = 0;

  /** Advance and draw one frame. Split from the callback so tests can drive it. */
  step(dt: number) {
    const live = !(this.paused && this.transport?.solo);
    G.uTime.value += live ? dt : 0;
    if (live) this.transport?.pump(dt * 1000);
    if (this.track.def.free) this.world.pass(this.rideTime, this.room?.config ?? this.ride);
    this.pipeline.grade.baseExposure = this.world.sky.exposure * (1 + 0.9 * this.adapted);
    if (this.racing) this.raceFrame(live ? dt : 0);
    else this.showroomFrame(dt);
    if (live) this.effects.update(dt);
    const hero = this.racing ? this.view : this.showCar;
    this.world.update(this.camera.camera, hero?.group.position ?? this.camera.camera.position, dt);
    const under = this.world.underground(this.camera.camera.position);
    this.adapted = damp(this.adapted, under * (1 - this.world.sky.dark), under > this.adapted ? 1.6 : 2.6, dt);
    this.audio.setTunnel(under);
    const ground = this.track.locate(this.camera.camera.position.x, this.camera.camera.position.z, -1, this.tp).y;
    this.lightRoom();
    this.pipeline.render({ scene: this.world.scene, camera: this.camera.camera, sun: this.world.sun, atmosphere: this.world.sky.atmosphere, ground, simple: this.simple, dt, inside: !!this.inCar, focus: this.racing || this.inCar ? 0 : 1, hero: hero ? { at: hero.group, half: hero.half, centre: hero.centre } : null, mirror: this.inCar ? { at: this.inCar.rearView, car: this.inCar.group, glass: mirrorMat } : null });
    this.frames++;
  }

  /** The car being driven from inside, if any. */
  private inCar: CarView | null = null;
  private sitIn(v: CarView | null) {
    if (v === this.inCar) return;
    this.inCar?.drive(false);
    v?.drive(true);
    this.inCar = v;
  }
  /** The cabin keeps the same gentle light by day and by night. */
  private lightRoom() { if (this.inCar) this.inCar.room = 0.95 / this.pipeline.grade.baseExposure; }

  private readonly simple = (on: boolean) => {
    if (!this.racing) this.showCar?.simple(on);
    this.view?.simple(on);
    for (const r of this.remotes.values()) r.view.simple(on);
  };

  private showroomFrame(dt: number) {
    const inside = this.focus === 'cabin', v = this.showCar!, g = this.track.gridSlot(0), at = this.track.locate(g.x, g.z, g.index, this.tp);
    // A newly picked car rolls the last few metres onto its mark and settles on its springs.
    this.arrive = this.arrive < 0.004 ? 0 : damp(this.arrive, 0, 4.2, dt);
    const pose: CarPose = { x: g.x - Math.sin(g.yaw) * this.arrive, y: at.y, z: g.z - Math.cos(g.yaw) * this.arrive, yaw: g.yaw, grade: at.grade, vf: this.arrive * 4.2, vl: 0, yawRate: 0, steer: inside ? 0.12 : 0.32, braking: false, boosting: this.flameFor > 0 };
    this.flameFor = Math.max(0, this.flameFor - dt);
    v.update(pose, dt);
    this.sitIn(inside ? v : null);
    if (inside) { this.camera.sit(v.seat, this.drag, dt, this.pipeline.aspect); v.instruments(this.dashState(v.spec, v.spec.idle, 0, 0, 1), dt); }
    else this.camera.showroom({ ...pose, x: g.x, z: g.z, burn: 0, height: v.spec.body.roof }, dt, this.pipeline.aspect, this.shift, this.drag, this.back, this.focus);
    this.drag = 0;
    this.mirror(g.x, at.y, g.z, at, 1);
    this.lights([{ view: v, pose }]);
    this.pipeline.grade.speed = 0;
    this.audio.update({ ...this.ears(0, 0), rpm: 0, throttle: 0, shifting: false, speed: 0, slip: 0, braking: false, offRoad: false, boost: 0, active: false, rivals: [] }, dt);
  }

  private raceFrame(dt: number) {
    const t = this.transport!, room = this.room!, now = t.now(), toStart = room.startAt - now, started = toStart <= 0;
    for (const r of this.remotes.values()) r.car.update(now, dt);
    if (this.view) this.simulate(dt, now, started);

    // Five reds come on one at a time, then all go out together.
    const lit = started || this.track.def.free ? 0 : clamp(Math.ceil((4000 - toStart) / 700), 0, 5);
    if (lit !== this.lit) {
      if (lit > this.lit && lit > 0) this.audio.beep(520, 0.16);
      if (started && this.lit > 0) this.audio.beep(1040, 0.5);
      this.lit = lit;
      this.world.setStartLights(lit, started);
    }

    const active: { view: CarView; pose: CarPose }[] = [];
    if (this.view) {
      const pose = this.ownPose();
      this.view.update(pose, dt);
      this.emit(this.you, this.view, pose, Math.max(this.car.slipR, this.car.slipF * 0.7), this.car.offRoad, dt);
      active.push({ view: this.view, pose });
    }
    for (const [id, r] of this.remotes) {
      const n = r.car.net, q = r.car.pose;
      const at = this.track.locate(q.x, q.z, r.car.hint, this.tp), g = this.track.ground(q.x, q.z, at, this.land), sn = Math.sin(q.yaw), cs = Math.cos(q.yaw);
      r.car.hint = at.index;
      Object.assign(r.pose, { x: q.x, y: g.y, z: q.z, yaw: q.yaw, grade: g.dx * sn + g.dz * cs, bank: g.dx * cs - g.dz * sn, vf: n.vf, vl: n.vl, yawRate: n.yawRate, steer: n.steer, braking: !!(n.flags & FLAG.brake), boosting: !!(n.flags & FLAG.boost) });
      r.view.update(r.pose, dt);
      this.emit(id, r.view, r.pose, n.slip, !!(n.flags & FLAG.offRoad), dt);
      active.push({ view: r.view, pose: r.pose });
    }

    // Watching without a car: follow the leader.
    const subject = this.view ? this.subject() : this.leaderSubject();
    if (subject) {
      // On the grid the camera sweeps round the car and settles behind it before the lights.
      const intro = this.view && !this.track.def.free ? clamp((toStart - 2600) / 3200, 0, 1) : 0, inside = !!this.view && this.camera.mode === 'driver' && !intro;
      this.sitIn(inside ? this.view : null);
      if (inside) {
        const c = this.car, p = this.ownPose();
        this.camera.ride(this.view!.seat, { ...p, burn: this.view!.burn, height: 0 }, c.braking ? 1 : 0, this.input.glance, dt, this.pipeline.aspect);
        this.view!.instruments(this.dashState(this.tuned!, c.rpm, Math.abs(c.vf) * 3.6, c.gear, c.boost), dt);
      } else this.camera.follow(subject, dt, this.pipeline.aspect, intro);
      const at = this.track.locate(subject.x, subject.z, -1, this.tp);
      this.mirror(subject.x, at.y, subject.z, at, 0.2);
      this.pipeline.grade.speed = clamp((Math.abs(subject.vf) - 28) / 55, 0, 1) + subject.burn * 0.35;
    }
    this.lights(active);
    this.labels();
    if (performance.now() > this.hudAt) { this.hudAt = performance.now() + 50; this.events.hud(this.hud(now)); }
    const c = this.car;
    const sub = subject ?? { yaw: 0, vf: 0, vl: 0 }, sn = Math.sin(sub.yaw), cs = Math.cos(sub.yaw);
    this.audio.update({
      ...this.ears(sub.vf * sn + sub.vl * cs, sub.vf * cs - sub.vl * sn), rpm: this.view ? c.rpm : 0, throttle: c.gear === -1 ? this.controls.brake : this.controls.throttle, shifting: c.shift > 0,
      speed: Math.abs(c.vf), slip: Math.max(c.slipF * 0.7, c.slipR), braking: c.braking, offRoad: c.offRoad, boost: this.view?.burn ?? 0, active: !!this.view && !this.paused,
      rivals: this.paused ? [] : [...this.remotes].map(([id, r]) => {
        const p = r.pose, a = Math.sin(p.yaw), b = Math.cos(p.yaw);
        return { id, car: r.view.spec.id, x: p.x, z: p.z, vx: p.vf * a + p.vl * b, vz: p.vf * b - p.vl * a, speed: Math.abs(p.vf), braking: p.braking, slip: r.car.net.slip };
      }),
    }, dt);
  }

  private dashState(spec: CarSpec, rpm: number, kmh: number, gear: number, boost: number): DashState {
    const d = this.track.def, c = this.car;
    return { rpm, redline: spec.redline, kmh, gear, boost, topKmh: Math.cbrt(spec.power / spec.drag) * 3.6, line1: d.name, line2: this.nowPlaying, map: d.free ? [] : this.outline, at: this.racing ? { x: c.x, z: c.z, yaw: c.yaw } : null, electric: !spec.cylinders };
  }

  /** Where the player listens from. */
  private ears(vx: number, vz: number) {
    const cam = this.camera.camera, m = cam.matrixWorld.elements;
    return { scene: this.world.scenery(cam.position), ear: { x: cam.position.x, z: cam.position.z, rightX: m[0]!, rightZ: m[2]!, vx, vz }, wet: G.uWetness.value, rain: G.uRain.value };
  }

  private simulate(dt: number, now: number, started: boolean) {
    const c = this.car, spec = this.tuned!, input = this.controls, others = [...this.remotes.values()].map((r) => ({ ...r.car.pose, vf: r.car.net.vf, vl: r.car.net.vl }));
    this.input.read(input);
    const mode = DRIVING[this.settings.driving];
    input.assist = mode.help;
    input.pace = mode.brake ? this.pace : null;
    // Slow down and hold; the brake pedal would become reverse once the car has stopped.
    if (this.paused) Object.assign(input, NO_INPUT, c.vf > 1.5 ? { brake: 0.4 } : { handbrake: true });
    if (!started) {
      // Held on the grid; the engine still answers the throttle.
      c.rpm = lerp(c.rpm, spec.idle + input.throttle * spec.redline * 0.55, 1 - Math.exp(-6 * dt));
      this.accumulator = 0;
    } else {
      this.accumulator += dt;
      while (this.accumulator >= PHYSICS_DT) {
        this.accumulator -= PHYSICS_DT;
        this.prev.x = c.x; this.prev.z = c.z; this.prev.yaw = c.yaw;
        if (this.coolDown) { input.assist = 0; this.coolDown.drive(c, others, PHYSICS_DT, input); input.throttle *= 0.55; input.boost = false; }
        stepCar(c, spec, input, this.track, PHYSICS_DT);
        for (const o of others) collideCar(c, o);
        if (this.track.def.free) this.bump(c);
        if (c.hit > 1.5) {
          this.camera.kick(c.hit * 0.05);
          this.input.rumble(clamp(c.hit / 14, 0.2, 1), 180);
          this.audio.hit(c.hit);
          this.effects.impact(this.vec.set(c.x, c.y + 0.5, c.z), c.hit, this.ownPose().vf * Math.sin(c.yaw), c.vf * Math.cos(c.yaw));
        }
      }
    }
    if (started && !this.paused) {
      const slip = Math.max(c.slipR, c.slipF * 0.6), buzz = c.offRoad && c.vf > 6 ? 0.28 : slip > 0.25 ? slip * 0.22 : 0;
      if (buzz) this.input.rumble(buzz, 60);
    }
    this.track.locate(c.x, c.z, c.hint, this.tp);
    this.progress!.update(this.tp.s, now - this.room!.startAt);
    if (now >= this.sendAt) {
      this.sendAt = now + 1000 / CLIENT_SEND_HZ - 2;
      const n: NetCar = {
        id: this.you, t: now, x: c.x, z: c.z, yaw: c.yaw, vf: c.vf, vl: c.vl, yawRate: c.yawRate, steer: c.steer, slip: Math.max(c.slipR, c.slipF * 0.6), distance: 0,
        flags: (c.braking ? FLAG.brake : 0) | (c.boosting ? FLAG.boost : 0) | (input.handbrake ? FLAG.handbrake : 0) | (c.offRoad ? FLAG.offRoad : 0),
      };
      this.transport!.sendState(n);
    }
  }

  /** Trees, rocks and houses on the open road are solid. */
  private bump(c: CarState) {
    if (Math.abs(this.track.locate(c.x, c.z, c.hint, this.tp).lateral) < this.track.barrier) return;
    for (const t of this.world.trunksNear(c.x, c.z)) for (const end of [1.25, 0, -1.25]) {
      const px = c.x + Math.sin(c.yaw) * end, pz = c.z + Math.cos(c.yaw) * end, dx = px - t.x, dz = pz - t.z, d = Math.hypot(dx, dz), over = t.r + 0.95 - d;
      if (over <= 0 || d < 1e-3) continue;
      const nx = dx / d, nz = dz / d, v = worldVelocity(c), vn = v.x * nx + v.z * nz;
      c.x += nx * over; c.z += nz * over;
      if (vn < 0) { const s = Math.sin(c.yaw), k = Math.cos(c.yaw), j = -vn * 1.25; c.vf += j * (nx * s + nz * k); c.vl += j * (nx * k - nz * s); c.yawRate = clamp(c.yawRate * 0.5 + end * (nx * k - nz * s) * -vn * 0.06, -2, 2); c.hit = Math.max(c.hit, -vn); }
    }
  }

  /** Own car, interpolated between physics steps so motion is smooth at any refresh rate. */
  private ownPose(): CarPose {
    const c = this.car, a = clamp(this.accumulator / PHYSICS_DT, 0, 1);
    const x = lerp(this.prev.x, c.x, a), z = lerp(this.prev.z, c.z, a), yaw = this.prev.yaw + wrapAngle(c.yaw - this.prev.yaw) * a;
    const g = this.track.ground(x, z, this.track.locate(x, z, c.hint, this.tp), this.land), sn = Math.sin(yaw), cs = Math.cos(yaw);
    return { x, y: g.y, z, yaw, grade: g.dx * sn + g.dz * cs, bank: g.dx * cs - g.dz * sn, vf: c.vf, vl: c.vl, yawRate: c.yawRate, steer: c.steer, braking: c.braking, boosting: c.boosting };
  }
  private subject(): CameraSubject { return { ...this.ownPose(), burn: this.view!.burn, height: this.view!.spec.body.roof }; }
  private leaderSubject(): CameraSubject | null {
    const lead = [...this.remotes.values()].sort((a, b) => b.car.net.distance - a.car.net.distance)[0];
    return lead ? { ...lead.pose, burn: lead.view.burn, height: lead.view.spec.body.roof } : null;
  }

  /** Lay the reflection plane on the road under a point. */
  private mirror(x: number, y: number, z: number, at: TrackPoint, blend: number) {
    this.pipeline.reflection.setPlane(this.vec.set(x, y, z), new THREE.Vector3(-at.grade * at.tx, 1, -at.grade * at.tz).normalize(), blend);
  }

  /** Give the nearest cars real headlights, plus visible beams, then hand spare beam slots to the world. */
  private lights(cars: { view: CarView; pose: CarPose }[]) {
    const eye = this.camera.camera.position, near = cars.map((c) => ({ ...c, d: (c.pose.x - eye.x) ** 2 + (c.pose.z - eye.z) ** 2 })).sort((a, b) => a.d - b.d);
    for (const c of near) c.view.setDistance(Math.sqrt(c.d));
    let cone = 0;
    const night = Math.max(0.06, this.world.sky.dark, this.world.underground(eye));
    // Away from street lamps the headlights are all there is. Thick mist would turn their beams into a wall, so they thin out in it.
    const country = this.track.def.urban === 0 ? 2.4 : 1, beam = 7 * night * Math.min(1, 0.0035 / this.world.sky.atmosphere.density) * (1 - 0.8 * this.world.underground(eye));
    for (let i = 0; i < MAX_HEADLIGHTS; i++) {
      const c = near[i], P = G.uHeadPos.value[i]!, D = G.uHeadDir.value[i]!;
      if (!c || c.d > 150 ** 2) { P.set(0, 0, 0, 0); continue; }
      const p = c.pose, dir = this.vec.set(Math.sin(p.yaw), p.grade - 0.055, Math.cos(p.yaw)).normalize().clone();
      const [l, r] = c.view.geo.headPos, a = c.view.toWorld(l!), b = c.view.toWorld(r!);
      P.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.1, (a.z + b.z) / 2, 11 * country * (0.15 + 0.85 * night));
      D.set(dir.x, dir.y, dir.z, 0);
      if (i < 3) for (const h of [a, b]) {
        G.uConePos.value[cone]!.set(h.x, h.y, h.z, 30);
        G.uConeDir.value[cone]!.set(dir.x, dir.y, dir.z, Math.cos(0.17));
        G.uConeColor.value[cone]!.set(1, 0.95, 0.86, 0).multiplyScalar(beam).setW(c.view === this.inCar ? 0.88 : 0);
        cone++;
      }
    }
    this.world.fillBeams(eye, cone);
  }

  private emit(id: number, view: CarView, p: CarPose, slip: number, offRoad: boolean, dt: number) {
    if (dt <= 0) return;
    const s = Math.sin(p.yaw), k = Math.cos(p.yaw);
    this.effects.car({
      id, pipes: view.spec.cylinders ? view.exhausts.map((e) => view.toWorld(e)) : [], rear: view.hubs.slice(2).map((h) => view.toWorld(new THREE.Vector3(h.x, 0.12, h.z - 0.3))),
      vx: p.vf * s + p.vl * k, vz: p.vf * k - p.vl * s, speed: Math.hypot(p.vf, p.vl), slip, burn: view.burn, offRoad,
    }, dt);
  }

  private labels() {
    const out: { id: number; name: string; x: number; y: number; scale: number }[] = [], cam = this.camera.camera;
    for (const [id, r] of this.remotes) {
      this.vec.set(r.pose.x, r.pose.y + r.view.spec.body.roof + 0.55, r.pose.z);
      const d = this.vec.distanceTo(cam.position);
      this.vec.project(cam);
      if (d > 90 || this.vec.z > 1 || Math.abs(this.vec.x) > 1 || Math.abs(this.vec.y) > 1) continue;
      out.push({ id, name: r.name, x: this.vec.x * 0.5 + 0.5, y: 0.5 - this.vec.y * 0.5, scale: clamp(1.15 - d / 110, 0.35, 1) });
    }
    this.events.labels(out);
  }

  private warned = 0;
  /** The pace holds the braking point for every corner, so passing it by a margin is the moment to say so. */
  private tooFast() {
    const c = this.car, t = this.track, i = c.hint + Math.round((c.vf * 0.4) / t.step), over = c.vf / this.pace![i % t.count]!;
    if (c.vf < 18 || over < (this.warned ? 1.08 : 1.17)) return (this.warned = 0);
    if (this.warned) return this.warned;
    let most = 0;
    for (let k = 0; k * t.step < 20 + c.vf * 2.6; k++) { const b = t.lineCurvature[(c.hint + k) % t.count]!; if (Math.abs(b) > Math.abs(most)) most = b; }
    return (this.warned = Math.sign(most));
  }

  private hud(now: number): HudState {
    const mode = DRIVING[this.settings.driving];
    const c = this.car, p = this.progress, room = this.room!, spec = this.tuned;
    const list = [...this.remotes].map(([id, r]) => ({ id, name: r.name, you: false, d: r.car.net.distance, finished: !!(r.car.net.flags & FLAG.finished) }));
    if (this.view) list.push({ id: this.you, name: this.settings.profile.name, you: true, d: p!.distance, finished: p!.finished });
    list.sort((a, b) => b.d - a.d);
    const mine = p?.distance ?? list[0]?.d ?? 0, raceMs = now - room.startAt;
    const at = this.track.locate(c.x, c.z, c.hint, this.tp);
    return {
      speedKmh: Math.abs(c.vf) * 3.6, gear: c.gear, rpm: c.rpm, redline: spec?.redline ?? 1, boost: c.boost, boosting: c.boosting,
      position: list.findIndex((x) => x.you) + 1, total: list.length, lap: Math.min((p?.laps ?? 0) + 1, room.config.laps), laps: room.config.laps,
      lapMs: raceMs > 0 ? (p?.currentLapMs(raceMs) ?? 0) : 0, bestMs: p?.bestLapMs ?? 0, lastMs: p?.lastLapMs ?? 0,
      countdown: raceMs < 0 && !this.track.def.free ? Math.ceil(-raceMs / 1000) : 0,
      wrongWay: !!this.view && !this.track.def.free && Math.sin(c.yaw) * at.tx + Math.cos(c.yaw) * at.tz < -0.35 && c.vf > 4,
      corner: this.view && !p?.finished && raceMs > 0 && !this.track.def.free && mode.help > 0 && !mode.brake ? this.tooFast() : 0,
      finished: !!p?.finished, free: !!this.track.def.free,
      standings: list.map((x) => ({ id: x.id, name: x.name, you: x.you, gapM: x.d - mine, finished: x.finished })),
      cars: [...[...this.remotes.values()].map((r) => ({ x: r.pose.x, z: r.pose.z, you: false })), ...(this.view ? [{ x: c.x, z: c.z, you: true }] : [])],
      rtt: this.transport?.rtt ?? 0, ownSpeed: Math.max(12, Math.abs(c.vf)),
      lights: Math.max(0, this.lit), go: raceMs >= 0 && raceMs < 1100 && !this.track.def.free,
    };
  }

  private readonly pictures = new Map<string, string>();
  /** A small cut-out picture of a car as someone built it. */
  picture(car: string, build: Build) {
    const key = car + JSON.stringify(build);
    let p = this.pictures.get(key);
    if (!p) this.pictures.set(key, (p = picture(this.pipeline.renderer, this.world.scene.environment, car, build).toDataURL('image/webp', 0.88)));
    return p;
  }
  get trackShape() { return this.track; }
  /** For automated checks and the performance readout. */
  get stats() {
    const i = this.pipeline.renderer.info;
    return { frames: this.frames, calls: i.render.calls, triangles: i.render.triangles, programs: i.programs?.length ?? 0, car: this.car, progress: this.progress?.distance ?? 0, remotes: this.remotes.size };
  }
}
