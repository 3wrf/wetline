import { expect, it } from 'vitest';
import { mulberry32 } from '../shared/src/math.ts';
import { type Build, cleanBuild, FIELDS, KEYS, randomBuild, stockBuild, tunedSpec } from '../shared/src/vehicle/build.ts';
import { CARS } from '../shared/src/vehicle/cars.ts';

it('leaves a valid build exactly as it was', () => {
  const r = mulberry32(5);
  for (const c of CARS) for (let i = 0; i < 20; i++) { const b = randomBuild(c.id, r); expect(cleanBuild(c.id, JSON.parse(JSON.stringify(b)))).toEqual(b); }
});
it('repairs anything a stranger might send', () => {
  const stock = stockBuild('vanta-gt'), junk = [null, 7, 'x', [], {}, '__proto__', -1e9, NaN, '<script>', 'constructor'];
  for (const j of junk) {
    const b = cleanBuild('vanta-gt', Object.fromEntries(KEYS.map((k) => [k, j])));
    expect(Object.keys(b)).toEqual(Object.keys(stock));
    for (const k of KEYS) {
      const f = FIELDS[k], v = b[k];
      expect(typeof v).toBe(typeof stock[k]);
      if (f.kind === 'choice') expect(Object.keys(f.options)).toContain(v);
      if (f.kind === 'range') expect(Math.abs(v as number)).toBeLessThanOrEqual(1);
      if (f.kind === 'color') expect(v).toMatch(/^#[0-9a-f]{6}$/);
      if (f.kind === 'text') { expect((v as string).length).toBeLessThanOrEqual(f.max); expect(v).not.toMatch(/[<>]/); }
    }
  }
  expect(cleanBuild('vanta-gt', 'nonsense')).toEqual(stock);
});
it('fits in one network message', () => { for (const c of CARS) expect(JSON.stringify({ type: 'profile', profile: { name: 'x'.repeat(16), car: c.id, build: stockBuild(c.id) } }).length).toBeLessThan(3500); });
it('only the handling options change how a car drives, and none is free speed', () => {
  for (const c of CARS) {
    const stock = stockBuild(c.id);
    expect(tunedSpec(c, stock)).toEqual(c);
    const looks = Object.fromEntries(KEYS.filter((k) => FIELDS[k].group !== 'drive').map((k) => [k, randomBuild(c.id, mulberry32(9))[k]])) as Partial<Build>;
    expect(tunedSpec(c, { ...stock, ...looks })).toEqual(c);
    const slick = tunedSpec(c, { ...stock, aero: -1 }), planted = tunedSpec(c, { ...stock, aero: 1 });
    expect(slick.drag).toBeLessThan(planted.drag); expect(slick.downforce).toBeLessThan(planted.downforce);
  }
});
