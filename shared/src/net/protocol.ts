import type { Card, Me } from '../career/career.ts';
import type { LapEvent } from '../race/progress.ts';
import type { Season } from '../track/tracks.ts';
import type { Build } from '../vehicle/build.ts';

export interface Profile { name: string; car: string; build: Build }

export interface RoomConfig {
  track: string;
  laps: number;
  /** Computer drivers to add, limited by free grid places. */
  bots: number;
  /** 0 relaxed .. 1 quick */
  botSkill: number;
  /** Listed in the public room browser. */
  open: boolean;
  /** On the open road: one hour of the day and one season, or `auto` to let them pass. */
  time: RideTime;
  season: Season | 'auto';
}
export const RIDE_TIMES = ['auto', 'morning', 'noon', 'sunset', 'moon'] as const;
export type RideTime = (typeof RIDE_TIMES)[number];
/** Length of a day on the open road. */
export const DAY_MS = 8 * 60_000;

export type Phase = 'lobby' | 'racing' | 'results';

export interface Entrant extends Profile {
  /** The account behind this driver. Only the server sets it. */
  who?: Card;
  id: number;
  bot: boolean;
  ready: boolean;
  /** Grid position for the current race, or -1 when watching. */
  slot: number;
}

export interface RoomState {
  code: string;
  hostId: number;
  phase: Phase;
  config: RoomConfig;
  entrants: Entrant[];
  /** Server time of lights-out. */
  startAt: number;
}

export interface ResultRow { id: number; name: string; car: string; bot: boolean; timeMs: number; bestLapMs: number; laps: number }

export interface RoomListing { code: string; track: string; laps: number; players: number; capacity: number; phase: Phase; host: string }

/** One car on the wire. `t` is server time at which the state was true. */
export interface NetCar {
  id: number;
  t: number;
  x: number; z: number; yaw: number;
  vf: number; vl: number; yawRate: number;
  steer: number;
  slip: number;
  flags: number;
  distance: number;
}
export const FLAG = { brake: 1, boost: 2, handbrake: 4, offRoad: 8, finished: 16 } as const;

export interface Snapshot { now: number; cars: NetCar[] }

export type ClientMessage =
  | { type: 'hello'; version: number; profile: Profile }
  | { type: 'create'; config: Partial<RoomConfig> }
  | { type: 'join'; code: string }
  | { type: 'leave' }
  | { type: 'profile'; profile: Profile }
  | { type: 'config'; config: Partial<RoomConfig> }
  | { type: 'ready'; ready: boolean }
  | { type: 'start' }
  | { type: 'lobby' }
  | { type: 'ping'; t: number };

export type ServerMessage =
  | { type: 'welcome' }
  | { type: 'joined'; you: number }
  | { type: 'room'; room: RoomState }
  | { type: 'lap'; id: number; event: LapEvent; bestLapMs: number }
  | { type: 'results'; rows: ResultRow[] }
  /** What the race just finished has earned you. */
  | { type: 'reward'; xp: number; money: number; before: number; me: Me }
  /** The server refused a move; the car must return to this state. */
  | { type: 'correct'; x: number; z: number; yaw: number }
  | { type: 'left' }
  | { type: 'error'; message: string }
  | { type: 'pong'; t: number; now: number };
