import { expect, it } from 'vitest';
import { decode, encodeSnapshot, encodeState } from '../shared/src/net/codec.ts';
import type { NetCar } from '../shared/src/net/protocol.ts';

const car: NetCar = { id: 7, t: 1_798_000_123_456, x: -321.5, z: 88.25, yaw: -2.5, vf: 71.3, vl: -3.2, yawRate: 0.85, steer: -0.4, slip: 0.6, flags: 5, distance: 5321.75 };

it('round-trips a car state', () => {
  const m = decode(encodeState(car));
  expect(m && 'state' in m).toBe(true);
  const s = (m as { state: NetCar }).state;
  for (const [k, v] of Object.entries(car) as [keyof NetCar, number][]) expect(s[k], k).toBeCloseTo(v, k === 'yaw' ? 3 : 1);
});
it('round-trips a snapshot and keeps each car its own timestamp', () => {
  const cars = [car, { ...car, id: 8, t: car.t - 45 }], m = decode(encodeSnapshot({ now: car.t + 20, cars }));
  const s = (m as { snapshot: { now: number; cars: NetCar[] } }).snapshot;
  expect(s.cars.map((c) => c.id)).toEqual([7, 8]);
  expect(s.cars[0]!.t).toBe(car.t);
  expect(s.cars[1]!.t).toBe(car.t - 45);
});
it('rejects malformed bytes', () => {
  expect(decode(new ArrayBuffer(0))).toBeNull();
  expect(decode(new ArrayBuffer(12))).toBeNull();
  expect(decode(encodeState(car).slice(0, 30))).toBeNull();
  const liar = new Uint8Array(encodeSnapshot({ now: 1, cars: [car] }));
  liar[9] = 200; // claims 200 cars
  expect(decode(liar.buffer)).toBeNull();
});
