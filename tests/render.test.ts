import { describe, expect, it } from 'vitest';
import { AutoQuality, type Step } from '../client/src/render/autoQuality.ts';
import { buildLut, DEFAULT_GRADE, LUT_PRESETS } from '../client/src/render/grade.ts';
import type { QualityId } from '../client/src/render/quality.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { carGeometry } from '../client/src/vehicle/carBody.ts';

describe('automatic quality', () => {
  const play = (ms: (scale: number, q: QualityId) => number, menu: boolean) => {
    const a = new AutoQuality();
    let scale = 1, q: QualityId = 'high';
    for (let i = 0; i < 3000; i++) {
      const s: Step = a.frame(ms(scale, q), scale, q, menu);
      if (s && 'scale' in s) scale = s.scale; else if (s) { q = s.quality; scale = 1; }
    }
    return { scale, q };
  };
  it('leaves a fast machine alone', () => expect(play(() => 8, true)).toEqual({ scale: 1, q: 'high' }));
  it('drops detail in menus for a slow one', () => expect(play((s, q) => ({ high: 57, medium: 34, low: 18 })[q] * s * s, true).q).not.toBe('high'));
  it('only touches resolution mid-race', () => {
    const r = play((s) => 30 * s * s, false);
    expect(r.q).toBe('high');
    expect(r.scale).toBeLessThan(1);
    expect(r.scale).toBeGreaterThanOrEqual(0.55);
  });
});

describe('colour grading LUT', () => {
  const at = (d: Uint8Array, r: number, g: number, b: number) => [...d.slice((b * 1024 + g * 32 + r) * 4, (b * 1024 + g * 32 + r) * 4 + 3)];
  it('is close to neutral by default and stays monotonic', () => {
    const d = buildLut(DEFAULT_GRADE);
    for (let v = 0; v < 32; v++) for (const c of at(d, v, v, v)) expect(Math.abs(c - (v / 31) * 255)).toBeLessThan(8);
  });
  it('applies saturation, temperature and every look', () => {
    const [r, g, b] = at(buildLut({ ...DEFAULT_GRADE, saturation: 0, preset: 'Monochrome' }), 28, 6, 6) as [number, number, number];
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(6);
    const warm = at(buildLut({ ...DEFAULT_GRADE, temperature: 1 }), 16, 16, 16) as [number, number, number];
    expect(warm[0]).toBeGreaterThan(warm[2] + 15);
    const looks = LUT_PRESETS.map((preset) => at(buildLut({ ...DEFAULT_GRADE, preset }), 24, 12, 8).join());
    expect(new Set(looks).size).toBe(LUT_PRESETS.length);
  });
});

it.each(CARS)('$name has sound geometry', (spec) => {
  const g = carGeometry(spec);
  for (const part of [g.paint, g.glass, g.trim, g.liner, g.head, g.tail, g.tyre, g.rim, g.caliper]) {
    for (const v of part.getAttribute('position').array) if (!Number.isFinite(v)) throw new Error('NaN vertex');
  }
  g.paint.computeBoundingBox();
  const b = g.paint.boundingBox!;
  expect(b.max.x - b.min.x).toBeCloseTo(spec.body.width, 0);
  expect(b.max.z - b.min.z).toBeGreaterThan(spec.body.length * 0.93);
  expect(b.min.y).toBeGreaterThan(0.04);
});
