import { readFileSync } from 'node:fs';
import { BufferGeometry } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { AutoQuality, type Step } from '../client/src/render/autoQuality.ts';
import { buildLut, DEFAULT_GRADE, LUT_PRESETS } from '../client/src/render/grade.ts';
import type { QualityId } from '../client/src/render/quality.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';
import { type Build, FIELDS, KEYS, stockBuild } from '../shared/src/vehicle/build.ts';
import { cabinGeometry } from '../client/src/vehicle/cabin.ts';
import { carFit, carGeometry } from '../client/src/vehicle/carBody.ts';
import { kitGeometry } from '../client/src/vehicle/carKit.ts';
import { wheelGeometry } from '../client/src/vehicle/carWheel.ts';
import { provide } from '../client/src/vehicle/meridian.ts';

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
    expect(r.scale).toBeGreaterThanOrEqual(0.7);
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

const file = (f: string) => readFileSync(new URL(`../client/public/cars/${f}`, import.meta.url));
beforeAll(() => {
  const bin = file('meridian.bin');
  provide(JSON.parse(file('meridian.json').toString()), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
});
const finite = (o: object) => { for (const [name, g] of Object.entries(o)) if (g instanceof BufferGeometry) for (const [k, a] of Object.entries((g as BufferGeometry).attributes)) for (const v of a.array as Float32Array) if (!Number.isFinite(v)) throw new Error(`${name}.${k} has a broken value`); };

it.each(CARS)('$name has sound geometry', (spec) => {
  const g = carGeometry(spec), stock = stockBuild(spec.id);
  finite(g); finite(kitGeometry(carFit(spec), stock, 0)); finite(wheelGeometry(spec, stock, 0)); finite(cabinGeometry(carFit(spec), true, 0));
  g.paint.computeBoundingBox();
  const b = g.paint.boundingBox!;
  expect(b.max.x - b.min.x).toBeCloseTo(spec.body.width, 0);
  expect(b.max.z - b.min.z).toBeGreaterThan(spec.body.length * 0.93);
  expect(b.min.y).toBeGreaterThan(0.04);
});

it.each(CARS)('every part fits $name', (spec) => {
  const fit = carFit(spec), stock = stockBuild(spec.id);
  for (const key of KEYS) {
    const f = FIELDS[key];
    if (f.kind !== 'choice' || f.group !== 'body') continue;
    for (const v of Object.keys(f.options)) {
      const k = kitGeometry(fit, { ...stock, [key]: v } as Build, 1);
      finite(k);
      // Nothing may float away from the car or sink through the road.
      for (const g of [k.aero, k.fittings, k.pipes]) { if (!g.getAttribute('position').count) continue; g.computeBoundingBox(); const b = g.boundingBox!; expect(b.min.y, `${key} ${v}`).toBeGreaterThan(-0.01); expect(b.max.y, `${key} ${v}`).toBeLessThan(spec.body.roof + 0.45); expect(Math.max(b.max.x, -b.min.x), `${key} ${v}`).toBeLessThan(spec.body.width / 2 + 0.16); }
    }
  }
  for (const v of Object.keys(FIELDS.rim.options)) finite(wheelGeometry(spec, { ...stock, rim: v } as Build, 1));
});

it.each(CARS)('$name seats its driver clear of the wheel and roof', (spec) => {
  const f = carFit(spec), { layout: L } = cabinGeometry(f, false, 0);
  expect(L.hub.z - L.eye.z).toBeGreaterThan(0.45);
  expect(L.hub.z - L.eye.z).toBeLessThan(0.75);
  expect(L.eye.y - L.hub.y).toBeGreaterThan(0.2);
  expect(f.roof(L.eye.x, Math.max(L.eye.z, f.zRr + 0.02)).p[1] - L.eye.y).toBeGreaterThan(0.09);
});
