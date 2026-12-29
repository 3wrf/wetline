import { describe, expect, it } from 'vitest';
import { loadTrack, type TrackPoint } from '../shared/src/track/track.ts';
import { TRACKS } from '../shared/src/track/tracks.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';

const tp = (): TrackPoint => ({ index: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 0, grade: 0, curvature: 0 });

describe.each(TRACKS.map((d) => d.id))('track %s', (id) => {
  const t = loadTrack(id);
  it('is a sensible closed loop', () => {
    expect(t.length).toBeGreaterThan(1200);
    expect(t.length).toBeLessThan(t.def.free ? 12000 : 5000);
    const a = t.at(0), b = t.at(t.length - 0.01);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.1);
    // Total turning of a simple loop is one full revolution.
    const turn = t.curvature.reduce((x, k) => x + k * t.step, 0);
    expect(Math.abs(turn)).toBeCloseTo(Math.PI * 2, 0);
  });
  it('never folds the barrier inside a corner', () => {
    const k = Math.max(...t.curvature.map(Math.abs));
    expect(1 / k).toBeGreaterThan(t.barrier + 0.5);
  });
  it('keeps separate sections of road apart', () => {
    let min = Infinity;
    for (let i = 0; i < t.count; i += 2) for (let j = i + 40; j < t.count; j += 2) {
      if (t.count - (j - i) < 40) continue;
      min = Math.min(min, Math.hypot(t.px[i]! - t.px[j]!, t.pz[i]! - t.pz[j]!));
    }
    expect(min).toBeGreaterThan(t.barrier * 2 + 4);
  });
  it('round-trips world and track coordinates', () => {
    for (let s = 5; s < t.length; s += 37) for (const lat of [-6, 0, 5]) {
      const p = t.at(s, lat), q = t.locate(p.x, p.z, -1, tp());
      expect(Math.abs(q.lateral - lat)).toBeLessThan(0.15);
      expect(Math.min(Math.abs(q.s - s), t.length - Math.abs(q.s - s))).toBeLessThan(0.8);
    }
  });
  it('has climbable gradients and a racing line inside the road', () => {
    expect(Math.max(...t.grade.map(Math.abs))).toBeLessThan(0.14);
    expect(Math.max(...t.line.map(Math.abs))).toBeLessThan(t.halfWidth - 1);
    for (const c of CARS) expect(Math.min(...t.speedProfile(c))).toBeGreaterThan(8);
  });
});
