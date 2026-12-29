import { CARS } from '@shared/vehicle/cars.ts';
import { STYLES } from './carStyle.ts';
import { carGeometry, pack } from './carBody.ts';

/** Builds every car's bodywork off the main thread, so the garage and the grid never stall. */
onmessage = (e: MessageEvent<string>) => {
  const first = e.data, order = CARS.filter((c) => STYLES[c.id]).sort((a, b) => Number(b.id === first) - Number(a.id === first));
  for (const spec of order) for (const level of [0, 1, 2] as const) {
    const data = pack(carGeometry(spec, level));
    postMessage({ id: spec.id, level, data }, { transfer: Object.values(data.geometry).flatMap((g) => Object.values(g).map((a) => a.array.buffer as ArrayBuffer)) });
  }
};
