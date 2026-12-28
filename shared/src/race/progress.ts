import { loopDelta } from '../math.ts';
import type { Track } from '../track/track.ts';

export const SECTORS = 3;

export interface LapEvent {
  type: 'sector' | 'lap' | 'finish';
  lap: number;
  sector: number;
  timeMs: number;
}

/**
 * Lap and sector progression for one car. Progress is the unwrapped distance
 * driven around the loop, so reversing over the line un-counts itself and a lap
 * can only be earned by driving all of it.
 */
export class Progress {
  /** Metres past the start line. Negative on the grid. */
  distance = 0;
  laps = 0;
  sector = 0;
  finished = false;
  finishMs = 0;
  bestLapMs = 0;
  lastLapMs = 0;
  readonly lapTimes: number[] = [];
  private lastS = -1;
  private lapStartMs = 0;
  private lastUpdateMs = 0;

  constructor(private readonly track: Track, private readonly totalLaps: number) {}

  /** Place the car without crediting the jump (spawn or reset). */
  reset(s: number) {
    this.lastS = this.track.lapDistance(s);
    this.distance = loopDelta(this.lastS, 0, this.track.length);
  }

  /** `timeMs` is race time: zero at lights-out. Returns the milestone crossed, if any. */
  update(s: number, timeMs: number): LapEvent | null {
    const tickMs = Math.max(0, timeMs - this.lastUpdateMs);
    this.lastUpdateMs = timeMs;
    const d = this.track.lapDistance(s);
    if (this.lastS < 0) this.reset(s);
    const before = this.distance;
    const delta = loopDelta(d, this.lastS, this.track.length);
    this.lastS = d;
    this.distance += delta;
    if (this.finished || delta <= 0) return null;

    const L = this.track.length;
    const gate = (this.laps + (this.sector + 1) / SECTORS) * L;
    if (this.distance < gate) return null;
    // Interpolate within the tick so times are finer than the update rate.
    const t = timeMs - tickMs * (1 - (gate - before) / delta);
    this.sector++;
    if (this.sector < SECTORS) return { type: 'sector', lap: this.laps, sector: this.sector, timeMs: t - this.lapStartMs };

    this.sector = 0;
    this.laps++;
    this.lastLapMs = t - this.lapStartMs;
    this.lapStartMs = t;
    this.lapTimes.push(this.lastLapMs);
    if (!this.bestLapMs || this.lastLapMs < this.bestLapMs) this.bestLapMs = this.lastLapMs;
    if (this.laps >= this.totalLaps) {
      this.finished = true;
      this.finishMs = t;
      return { type: 'finish', lap: this.laps, sector: 0, timeMs: t };
    }
    return { type: 'lap', lap: this.laps, sector: 0, timeMs: this.lastLapMs };
  }

  currentLapMs(timeMs: number) {
    return Math.max(0, timeMs - this.lapStartMs);
  }
}
